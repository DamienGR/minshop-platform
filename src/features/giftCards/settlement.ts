import type { D1Database, D1PreparedStatement } from '@cloudflare/workers-types';
import { generateDiscountCode } from '../discounts/code.ts';
import { generatePublicId } from '../ids/publicId.ts';

/**
 * What a paid order writes about gift cards (ADR 0040), in the batch that
 * records it (`recordPaidOrder()`): the spend of the card that paid, and the
 * cards the order sold. Every statement is guarded on the order's settlement
 * token like the rest of that batch, so a replayed webhook writes nothing
 * twice, and a failed batch writes nothing at all.
 */

/** A line of the reservation's snapshot, as much of it as a card needs. */
export interface SnapshotLine {
  productId: number;
  priceCents: number;
  quantity: number;
  giftCard?: boolean;
}

/** The cards a reservation's snapshot sells, and whether it sells nothing else. */
export function soldGiftCards(itemsJson: string | null | undefined): { lines: SnapshotLine[]; only: boolean } {
  let parsed: unknown;
  try {
    parsed = itemsJson ? JSON.parse(itemsJson) : [];
  } catch {
    parsed = [];
  }
  const all = Array.isArray(parsed) ? (parsed as SnapshotLine[]) : [];
  const lines = all.filter((line) => line?.giftCard === true);
  return { lines, only: lines.length > 0 && lines.length === all.length };
}

/** What the cards of an order cost: kept out of its VAT (`vatBaseCents()`). */
export function soldGiftCardsCents(lines: SnapshotLine[]): number {
  return lines.reduce((sum, line) => sum + line.priceCents * line.quantity, 0);
}

/** A card about to be issued: one per unit of a card line. */
export interface CardToIssue {
  publicId: string;
  code: string;
  cents: number;
}

/**
 * Codes and public ids for the cards an order sold, none of them already
 * taken by a card or a discount code: the field reads both, and a code that
 * names two things would pay with the wrong one. Sixty bits make a collision
 * a curiosity; the check makes it harmless, as for an order line's id.
 */
export async function mintCardsToIssue(db: D1Database, lines: SnapshotLine[]): Promise<CardToIssue[]> {
  const cards: CardToIssue[] = [];
  const minted = new Set<string>();
  for (const line of lines) {
    for (let unit = 0; unit < line.quantity; unit++) {
      let card: CardToIssue | null = null;
      for (let attempt = 0; attempt < 3 && !card; attempt++) {
        const code = generateDiscountCode();
        const publicId = generatePublicId('giftCard');
        if (minted.has(code) || minted.has(publicId)) continue;
        const taken = await db
          .prepare(
            `SELECT 1 AS ok FROM gift_cards WHERE code = ? OR public_id = ?
             UNION ALL SELECT 1 FROM discount_codes WHERE code = ? LIMIT 1`,
          )
          .bind(code, publicId, code)
          .first<{ ok: number }>();
        if (!taken) card = { publicId, code, cents: line.priceCents };
      }
      if (!card) throw new Error('gift card code collision retry exhausted');
      minted.add(card.code);
      minted.add(card.publicId);
      cards.push(card);
    }
  }
  return cards;
}

/**
 * The batch's statements: the card's spend (a negative movement), then each
 * card sold and its issue movement. The order row they hang on is found by
 * the settlement token this invocation claimed.
 */
export function giftCardSettlementStatements(
  db: D1Database,
  input: {
    providerSessionId: string;
    settlementToken: string;
    spend: { giftCardId: number; cents: number } | null;
    issue: CardToIssue[];
    currency: string;
    endsOn: string | null;
  },
): D1PreparedStatement[] {
  // A WHERE in each SELECT: SQLite reads `INSERT … SELECT … ON CONFLICT`
  // without one as a join's ON clause.
  const statements: D1PreparedStatement[] = [];
  if (input.spend && input.spend.cents > 0) {
    statements.push(
      db
        .prepare(
          `INSERT INTO gift_card_ledger (gift_card_id, kind, amount_cents, order_id)
           SELECT ?, 'spend', ?, id FROM orders WHERE provider_session_id = ? AND settlement_token = ?
           ON CONFLICT (gift_card_id, kind, order_id) DO NOTHING`,
        )
        .bind(input.spend.giftCardId, -input.spend.cents, input.providerSessionId, input.settlementToken),
    );
  }
  for (const card of input.issue) {
    statements.push(
      db
        .prepare(
          `INSERT INTO gift_cards (public_id, code, order_id, initial_cents, currency, ends_on)
           SELECT ?, ?, id, ?, ?, ? FROM orders WHERE provider_session_id = ? AND settlement_token = ?`,
        )
        .bind(card.publicId, card.code, card.cents, input.currency, input.endsOn, input.providerSessionId, input.settlementToken),
      db
        .prepare(
          `INSERT INTO gift_card_ledger (gift_card_id, kind, amount_cents, order_id)
           SELECT id, 'issue', initial_cents, order_id FROM gift_cards WHERE public_id = ?
           ON CONFLICT (gift_card_id, kind, order_id) DO NOTHING`,
        )
        .bind(card.publicId),
    );
  }
  return statements;
}
