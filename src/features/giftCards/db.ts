import type { D1Database } from '@cloudflare/workers-types';
import { calendarDate } from '../i18n/format.ts';
import { normalizeDiscountCode } from '../discounts/code.ts';
import {
  canonicalGiftCardCode,
  judgeGiftCard,
  type GiftCard,
  type GiftCardJudgement,
  type HeldGiftCard,
} from './card.ts';

/**
 * Gift cards in D1 (migration 0078, ADR 0040). The rule is `./card.ts`; this
 * file reads the rows, sums the ledger and writes what the admin changes.
 *
 * A balance is the card's ledger less what the checkouts still waiting for
 * their payment hold, summed from those rows: the ledger is indexed on the
 * card (its UNIQUE key starts with it), the reservations on the card and
 * their status, so a balance reads the card's own movements, never the
 * order history.
 */

/** The reservation statuses whose spend is still held: those of a discount code. */
const HOLDING_STATUSES = "('active', 'payment_pending')";

/** One card's balance, for `?` bound twice to its id. */
export const GIFT_CARD_BALANCE_SQL = `((SELECT COALESCE(SUM(amount_cents), 0) FROM gift_card_ledger WHERE gift_card_id = ?)
  - (SELECT COALESCE(SUM(gift_card_cents), 0) FROM checkout_reservations WHERE gift_card_id = ? AND status IN ${HOLDING_STATUSES}))`;

/** The card a typed code names (`canonicalGiftCardCode()`), or null. */
export async function findGiftCard(db: D1Database, code: string): Promise<GiftCard | null> {
  return db.prepare('SELECT * FROM gift_cards WHERE code = ?').bind(canonicalGiftCardCode(code)).first<GiftCard>();
}

export async function getGiftCard(db: D1Database, id: number): Promise<GiftCard | null> {
  return db.prepare('SELECT * FROM gift_cards WHERE id = ?').bind(id).first<GiftCard>();
}

export async function getGiftCardByPublicId(db: D1Database, publicId: string): Promise<GiftCard | null> {
  return db.prepare('SELECT * FROM gift_cards WHERE public_id = ?').bind(publicId).first<GiftCard>();
}

export async function giftCardBalance(db: D1Database, id: number): Promise<number> {
  const row = await db.prepare(`SELECT ${GIFT_CARD_BALANCE_SQL} AS n`).bind(id, id).first<{ n: number }>();
  return row?.n ?? 0;
}

/** Whether any card is switched on: with a discount code, what draws the field. */
export async function hasActiveGiftCard(db: D1Database): Promise<boolean> {
  return (await db.prepare('SELECT 1 AS ok FROM gift_cards WHERE active = 1 LIMIT 1').first<{ ok: number }>()) != null;
}

/**
 * Judge a card by what the buyer typed. Null when the text is no card's
 * code: the field then holds a discount code, or nothing the shop knows.
 */
export async function checkGiftCard(
  db: D1Database,
  raw: unknown,
  input: { timeZone: string; now?: Date },
): Promise<GiftCardJudgement | null> {
  const typed = normalizeDiscountCode(raw);
  if (!typed) return null;
  const card = await findGiftCard(db, typed);
  if (!card) return null;
  return judgeGiftCard(card, {
    today: calendarDate(input.now ?? new Date(), input.timeZone),
    balanceCents: await giftCardBalance(db, card.id),
  });
}

/**
 * Whether a card a checkout was refused with can still pay what it was asked
 * to: after `reserveInventory()` returns false with a card, this tells a
 * balance spent meanwhile from stock that ran out.
 */
export async function giftCardStillHolds(db: D1Database, held: HeldGiftCard): Promise<boolean> {
  const row = await db
    .prepare(
      `SELECT 1 AS ok FROM gift_cards g
        WHERE g.id = ? AND g.active = 1 AND (g.ends_on IS NULL OR g.ends_on >= ?)
          AND ${GIFT_CARD_BALANCE_SQL} >= ?`,
    )
    .bind(held.id, held.today, held.id, held.id, held.cents)
    .first<{ ok: number }>();
  return row != null;
}

/** A card the buyer's order sold, as its page and its e-mail print it. */
export interface IssuedGiftCard {
  public_id: string;
  code: string;
  initial_cents: number;
  currency: string;
  ends_on: string | null;
  active: number;
}

export async function giftCardsSoldBy(db: D1Database, orderId: number): Promise<IssuedGiftCard[]> {
  const { results } = await db
    .prepare('SELECT public_id, code, initial_cents, currency, ends_on, active FROM gift_cards WHERE order_id = ? ORDER BY id')
    .bind(orderId)
    .all<IssuedGiftCard>();
  return results ?? [];
}

/** A card as Admin → Codes promo lists it: its row, its balance, the order that sold it. */
export interface GiftCardRow extends GiftCard {
  balance_cents: number;
  held_cents: number;
  order_public_id: string | null;
}

/** `balance_cents` is the ledger's sum; `held_cents`, the part of it checkouts hold. */
const GIFT_CARD_ROW_SQL = `SELECT g.*,
        (SELECT COALESCE(SUM(l.amount_cents), 0) FROM gift_card_ledger l WHERE l.gift_card_id = g.id) AS balance_cents,
        (SELECT COALESCE(SUM(r.gift_card_cents), 0) FROM checkout_reservations r
          WHERE r.gift_card_id = g.id AND r.status IN ${HOLDING_STATUSES}) AS held_cents,
        o.public_id AS order_public_id
   FROM gift_cards g
   LEFT JOIN orders o ON o.id = g.order_id`;
export async function listGiftCards(db: D1Database): Promise<GiftCardRow[]> {
  const { results } = await db
    .prepare(`${GIFT_CARD_ROW_SQL} ORDER BY g.active DESC, g.created_at DESC, g.id DESC`)
    .all<GiftCardRow>();
  return results ?? [];
}
/** One card as its admin page shows it, by its gft_ public id. */
export async function getGiftCardRow(db: D1Database, publicId: string): Promise<GiftCardRow | null> {
  return db.prepare(`${GIFT_CARD_ROW_SQL} WHERE g.public_id = ?`).bind(publicId).first<GiftCardRow>();
}

export type GiftCardMovementKind = 'issue' | 'spend' | 'recredit';

/** One line of a card's ledger, with the order it belongs to. */
export interface GiftCardMovement {
  gift_card_id: number;
  kind: GiftCardMovementKind;
  amount_cents: number;
  created_at: string;
  order_public_id: string | null;
}

/** One card's ledger, oldest first, as its admin page lists it. */
export async function listGiftCardMovements(db: D1Database, cardId: number): Promise<GiftCardMovement[]> {
  const { results } = await db
    .prepare(
      `SELECT l.gift_card_id, l.kind, l.amount_cents, l.created_at, o.public_id AS order_public_id
         FROM gift_card_ledger l
         LEFT JOIN orders o ON o.id = l.order_id
        WHERE l.gift_card_id = ?
        ORDER BY l.created_at, l.id`,
    )
    .bind(cardId)
    .all<GiftCardMovement>();
  return results ?? [];
}

/** Switch a card on or off; its ledger is untouched, and so is its balance. */
export async function setGiftCardActive(db: D1Database, id: number, active: boolean): Promise<void> {
  await db.prepare('UPDATE gift_cards SET active = ? WHERE id = ?').bind(active ? 1 : 0, id).run();
}

/** Move a card's last day (ADR 0040, point 9); null takes the end away. */
export async function setGiftCardEndsOn(db: D1Database, id: number, endsOn: string | null): Promise<void> {
  await db.prepare('UPDATE gift_cards SET ends_on = ? WHERE id = ?').bind(endsOn, id).run();
}

/**
 * Give an order's card back what it paid (ADR 0040, point 8): one movement,
 * once per order, whatever the clicks. False when the order paid nothing by
 * card, or its card has it back already.
 */
export async function recreditGiftCard(db: D1Database, orderId: number): Promise<boolean> {
  const result = await db
    .prepare(
      `INSERT INTO gift_card_ledger (gift_card_id, kind, amount_cents, order_id)
       SELECT gift_card_id, 'recredit', gift_card_cents, id FROM orders
        WHERE id = ? AND gift_card_id IS NOT NULL AND gift_card_cents > 0
       ON CONFLICT (gift_card_id, kind, order_id) DO NOTHING`,
    )
    .bind(orderId)
    .run();
  return (result.meta?.changes ?? 0) > 0;
}

/** Whether an order's card has had its part back. */
export async function giftCardRecredited(db: D1Database, orderId: number): Promise<boolean> {
  const row = await db
    .prepare(
      `SELECT 1 AS ok FROM gift_card_ledger l JOIN orders o ON o.id = l.order_id
        WHERE l.order_id = ? AND l.kind = 'recredit' AND l.gift_card_id = o.gift_card_id`,
    )
    .bind(orderId)
    .first<{ ok: number }>();
  return row != null;
}
