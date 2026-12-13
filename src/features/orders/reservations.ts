import type { D1Database } from '@cloudflare/workers-types';
import {
  visibleStockChanged,
  type StockTransitionPurger,
} from '../products/stock.ts';
import type { OrderItemInput, ShippingAddress } from './db';
import { generatePublicId, isPublicIdConflict } from '../ids/publicId.ts';
import type { TermsConsent } from '../legal/terms';
import type { VatTerms } from '../legal/vat.ts';
import type { RelayPoint } from '../shipping/relay.ts';
import { customizationColumn, withCustomization } from '../products/customization.ts';
import type { AppliedDiscount } from '../discounts/code.ts';
import { USES_SQL as DISCOUNT_USES_SQL } from '../discounts/db.ts';
import { SLOT_TAKEN_SQL, slotTakenBindings, type HeldSlot } from '../shipping/slotStore.ts';
import type { HeldGiftCard } from '../giftCards/card.ts';
import { GIFT_CARD_BALANCE_SQL } from '../giftCards/db.ts';
import {
  DIGITAL_DELIVERY_RELEASE,
  lifecycleActive,
  type DigitalDeliveryRelease,
} from '../digitalDelivery/rollout.ts';

export interface ReservationItem extends OrderItemInput {
  productId: number;
  publicId?: string;
  fileKey?: string | null;
  fileName?: string | null;
  fileMime?: string | null;
  fileSizeBytes?: number | null;
  /** A gift card the line sells (ADR 0040): snapshotted, so a product
   *  unticked meanwhile still issues the card its buyer paid for. */
  giftCard?: true;
}

export type ReservationStatus =
  | 'active'
  | 'payment_pending'
  | 'settled'
  | 'released'
  | 'expired'
  | 'failed';

interface ReservationRow {
  public_id: string;
  items: string;
  status: ReservationStatus;
  expires_at: string;
  terminal_at: string | null;
  /** One entry per line of `items`: what the buyer typed (migration 0049). */
  customization: string | null;
}

interface StockTarget {
  productId: number;
  variantId: number | null;
  quantity: number;
}

interface StockUpdateRow {
  stock: number;
}

interface ProductPublicIdRow {
  id: number;
  public_id: string | null;
}

/** Combine lines that share the same finite stock target (for example extras). */
export function aggregateStockTargets(items: ReservationItem[]): StockTarget[] {
  const targets = new Map<string, StockTarget>();
  for (const item of items) {
    const variantId = item.variantId ?? null;
    const key = variantId == null ? `p:${item.productId}` : `v:${variantId}`;
    const current = targets.get(key);
    if (current) current.quantity += item.quantity;
    else targets.set(key, { productId: item.productId, variantId, quantity: item.quantity });
  }
  return [...targets.values()];
}

function parseItems(value: string): ReservationItem[] | null {
  try {
    const items = JSON.parse(value) as ReservationItem[];
    if (
      !Array.isArray(items) ||
      items.length === 0 ||
      items.some(
        (item) =>
          !Number.isInteger(item.productId) ||
          item.productId < 1 ||
          !Number.isInteger(item.quantity) ||
          item.quantity < 1 ||
          !Number.isInteger(item.priceCents) ||
          item.priceCents < 0 ||
          (item.variantId != null && (!Number.isInteger(item.variantId) || item.variantId < 1)) ||
          (item.publicId != null && (typeof item.publicId !== 'string' || !item.publicId.startsWith('itm_'))) ||
          (item.fileKey != null && typeof item.fileKey !== 'string') ||
          (item.fileName != null && typeof item.fileName !== 'string') ||
          (item.fileMime != null && typeof item.fileMime !== 'string') ||
          (item.fileSizeBytes != null && (!Number.isInteger(item.fileSizeBytes) || item.fileSizeBytes < 0)) ||
          typeof item.name !== 'string',
      )
    ) {
      return null;
    }
    return items;
  } catch {
    return null;
  }
}

async function getReservation(db: D1Database, publicId: string): Promise<ReservationRow | null> {
  return db
    .prepare(
      'SELECT public_id, items, status, expires_at, terminal_at, customization FROM checkout_reservations WHERE public_id = ?',
    )
    .bind(publicId)
    .first<ReservationRow>();
}

const ITEM_ID_LOOKUP_CHUNK = 40;

async function hasClaimedItemId(db: D1Database, publicIds: string[]): Promise<boolean> {
  for (let offset = 0; offset < publicIds.length; offset += ITEM_ID_LOOKUP_CHUNK) {
    const chunk = publicIds.slice(offset, offset + ITEM_ID_LOOKUP_CHUNK);
    const placeholders = chunk.map(() => '?').join(',');
    const existing = await db
      .prepare(
        `SELECT public_id FROM order_items WHERE public_id IN (${placeholders})
         UNION ALL SELECT public_id FROM order_item_ids WHERE public_id IN (${placeholders}) LIMIT 1`,
      )
      .bind(...chunk, ...chunk)
      .first<{ public_id: string }>();
    if (existing) return true;
  }
  return false;
}

async function publicIdsForProducts(
  db: D1Database,
  productIds: Iterable<number>,
): Promise<string[]> {
  const ids = [...new Set(productIds)];
  if (ids.length === 0) return [];
  const placeholders = ids.map(() => '?').join(',');
  const { results } = await db
    .prepare(`SELECT id, public_id FROM products WHERE id IN (${placeholders})`)
    .bind(...ids)
    .all<ProductPublicIdRow>();
  return (results ?? [])
    .map((row) => row.public_id)
    .filter((publicId): publicId is string => typeof publicId === 'string');
}

async function purgeTransitions(
  db: D1Database,
  productIds: Iterable<number>,
  purger?: StockTransitionPurger,
): Promise<void> {
  if (!purger) return;
  const publicIds = await publicIdsForProducts(db, productIds);
  if (publicIds.length > 0) await purger(publicIds);
}

async function releaseReservation(
  db: D1Database,
  publicId: string,
  terminalStatus: 'released' | 'expired' | 'failed' = 'released',
): Promise<{ released: boolean; changedProductIds: number[] }> {
  const row = await getReservation(db, publicId);
  if (!row || (row.status !== 'active' && row.status !== 'payment_pending')) {
    return { released: false, changedProductIds: [] };
  }
  const items = parseItems(row.items);
  if (!items) throw new Error(`Reservation ${publicId} has an invalid item snapshot.`);

  const targets = aggregateStockTargets(items);
  const releasableGuard =
    "EXISTS (SELECT 1 FROM checkout_reservations WHERE public_id = ? AND status IN ('active', 'payment_pending'))";
  const statements = targets.map((target) =>
    target.variantId == null
      ? db
          .prepare(
            `UPDATE products SET stock = stock + ? WHERE id = ? AND ${releasableGuard} RETURNING stock`,
          )
          .bind(target.quantity, target.productId, publicId)
      : db
          .prepare(
            `UPDATE product_variants SET stock = stock + ? WHERE id = ? AND ${releasableGuard} RETURNING stock`,
          )
          .bind(target.quantity, target.variantId, publicId),
  );
  statements.push(
    db
      .prepare(
        // A released reservation never settles, so its address, the buyer's
        // personalisation text and their comment go with the hold. An expired
        // or failed one still can — a paid webhook Stripe retried past the
        // hold — and keeps them until the three-day sweep
        // (sweepAbandonedGuestAccess) clears them.
        `UPDATE checkout_reservations
            SET status = ?1, terminal_at = CASE WHEN ?1 = 'released' THEN terminal_at ELSE datetime('now') END,
                ship_address = CASE WHEN ?1 = 'released' THEN NULL ELSE ship_address END,
                bill_address = CASE WHEN ?1 = 'released' THEN NULL ELSE bill_address END,
                customization = CASE WHEN ?1 = 'released' THEN NULL ELSE customization END,
                buyer_comment = CASE WHEN ?1 = 'released' THEN NULL ELSE buyer_comment END
          WHERE public_id = ?2 AND status IN ('active', 'payment_pending')
          RETURNING public_id`,
      )
      .bind(terminalStatus, publicId),
  );
  const results = await db.batch<StockUpdateRow & { public_id?: string }>(statements);
  const released = Boolean(results.at(-1)?.results[0]);
  if (!released) return { released: false, changedProductIds: [] };

  const changedProductIds = targets.flatMap((target, index) => {
    const after = results[index]?.results[0]?.stock;
    return typeof after === 'number' &&
      visibleStockChanged(target.variantId != null, after - target.quantity, after)
      ? [target.productId]
      : [];
  });
  return { released: true, changedProductIds };
}

/** Release one still-active reservation and put its inventory back exactly once. */
export async function releaseInventoryReservation(
  db: D1Database,
  publicId: string,
  purger?: StockTransitionPurger,
): Promise<boolean> {
  const result = await releaseReservation(db, publicId);
  await purgeTransitions(db, result.changedProductIds, purger);
  return result.released;
}

/** Release stock for a provider-confirmed terminal result while retaining its snapshot. */
export async function markInventoryReservationTerminal(
  db: D1Database,
  publicId: string,
  status: 'expired' | 'failed',
  purger?: StockTransitionPurger,
): Promise<boolean> {
  const result = await releaseReservation(db, publicId, lifecycleActive() ? status : 'released');
  await purgeTransitions(db, result.changedProductIds, purger);
  return result.released;
}

/**
 * The rails whose hold this Worker ends by its own clock. Lightning and Demo
 * render their own page and know when it lapsed; a bank transfer has no
 * provider at all, so its deadline (ADR 0023) is the only one there is. Hosted
 * methods release only from verified provider expiry/failure webhooks: a
 * payment may have completed before local expiry while its webhook is delayed.
 */
const SELF_EXPIRING = "('lightning', 'demo', 'bank_transfer')";

/** Reclaim expired self-rendered holds before a new one, and on the cron. */
export async function releaseExpiredReservations(
  db: D1Database,
  limit = 50,
  purger?: StockTransitionPurger,
): Promise<void> {
  const { results } = await db
    .prepare(
      `SELECT public_id FROM checkout_reservations WHERE payment_method IN ${SELF_EXPIRING} AND status = 'active' AND expires_at <= datetime('now') ORDER BY expires_at LIMIT ?`,
    )
    .bind(limit)
    .all<{ public_id: string }>();
  const changedProductIds: number[] = [];
  for (const row of results ?? []) {
    const released = await releaseReservation(
      db,
      row.public_id,
      lifecycleActive() ? 'expired' : 'released',
    );
    changedProductIds.push(...released.changedProductIds);
  }
  await purgeTransitions(db, changedProductIds, purger);
}

/** Expire one locally authoritative self-rendered hold during a status read. */
export async function expireSelfRenderedReservation(
  db: D1Database,
  publicId: string,
  purger?: StockTransitionPurger,
): Promise<boolean> {
  const eligible = await db
    .prepare(
      `SELECT public_id FROM checkout_reservations
       WHERE public_id = ? AND payment_method IN ${SELF_EXPIRING}
         AND status = 'active' AND expires_at <= datetime('now')`,
    )
    .bind(publicId)
    .first<{ public_id: string }>();
  if (!eligible) return false;
  const released = await releaseReservation(
    db,
    publicId,
    lifecycleActive() ? 'expired' : 'released',
  );
  await purgeTransitions(db, released.changedProductIds, purger);
  return released.released;
}

/**
 * Atomically claim all requested stock. The reservation row is inserted only if
 * every aggregated stock target is available; decrements are conditional on that
 * row, so a failed multi-line reservation cannot partially consume inventory.
 */
export async function reserveInventory(
  db: D1Database,
  publicId: string,
  items: ReservationItem[],
  ttlSeconds: number,
  /** 'gift_card' for an order a gift card pays in full (ADR 0040): no rail. */
  paymentMethod: 'stripe' | 'opennode' | 'lightning' | 'bank_transfer' | 'demo' | 'gift_card',
  purger?: StockTransitionPurger,
  release: DigitalDeliveryRelease = DIGITAL_DELIVERY_RELEASE,
  /**
   * The terms acceptance given at checkout, if the gate asked for one.
   *
   * It rides on the reservation because the reservation is the only row that
   * spans both halves of a purchase: the consent is given in the checkout
   * request, and the order is written minutes later from the settlement
   * request, which never sees the shopper. `recordPaidOrder` copies it across
   * in the same statement that checks the reservation exists.
   */
  consent: TermsConsent | null = null,
  /**
   * The VAT terms in force when the buyer agreed to the price: the rate in
   * basis points, or the exemption the seller sells under (ADR 0024).
   *
   * Captured here, not re-derived at settlement: a rate change between the
   * checkout and the webhook would otherwise rewrite the split of an order
   * placed under the old rate, and a seller leaving the franchise en base would
   * print VAT on an order sold without it. A rate of 0 or null with no
   * exemption records no split at all, which is the honest answer for a shop
   * that has not configured one.
   */
  vat: VatTerms | null = null,
  /**
   * The relay point picked at checkout (features/shipping/relay.ts), copied
   * onto the order at settlement like the consent above. Null for every other
   * delivery.
   */
  relayPoint: RelayPoint | null = null,
  /**
   * The address /checkout took for a rail whose provider returns none: Stripe,
   * once /checkout has asked it (the session then collects no address). Held
   * only while the payment is open — settlement and release both clear it.
   */
  shipAddress: ShippingAddress | null = null,
  /**
   * The comment the buyer left before paying (ADR 0028), already judged by
   * `checkOrderComment()`, copied onto the order at settlement like the
   * personalisation text, and let go with it.
   */
  buyerComment: string | null = null,
  /**
   * The discount code the buyer applied (ADR 0033), already judged against
   * this basket by `checkDiscountCode()`. Its limit is judged AGAIN here, in
   * the statement that takes the stock: two buyers of a single-use gift card
   * may both pass the first judgement, only one hold gets the code. A false
   * return then means the code, not the stock — `discountStillHolds()` tells
   * the caller which.
   */
  discount: AppliedDiscount | null = null,
  /**
   * The billing address /checkout took (ADR 0036): the one the buyer gave
   * apart from the delivery's, or the only one a basket that ships nothing
   * asks for, while the shop issues invoices. Copied onto the order at
   * settlement, which the invoice reads; let go with the delivery's.
   */
  billAddress: ShippingAddress | null = null,
  /**
   * When the buyer certified being of age, on a shop that sells alcohol
   * (ADR 0039, `ageConfirmedAt()` in features/legal/alcohol.ts); copied onto
   * the order at settlement like the terms acceptance. Null when nothing was
   * asked.
   */
  ageConfirmedAt: string | null = null,
  /**
   * The day and slot the buyer picked for a rate with a calendar (ADR 0042),
   * already judged by `judgeSlot()`. Its places are judged AGAIN here, in the
   * statement that takes the stock, like a code's limit: two buyers of the
   * last place may both pass the first judgement, only one hold gets it. A
   * false return then means the slot, the code or the stock —
   * `slotStillFree()` tells the caller about the slot. Copied onto the order
   * at settlement.
   */
  slot: HeldSlot | null = null,
  /**
   * What a gift card pays of this order (ADR 0040), already judged by
   * `checkGiftCard()` and computed by `giftCardSpend()`. Its balance is judged
   * AGAIN here, in the statement that takes the stock, like a code's limit:
   * two checkouts spending the same euros may both pass the first judgement,
   * only one hold gets them. A false return then means the card, the slot,
   * the code or the stock — `giftCardStillHolds()` tells the caller about the
   * card. The reservation holds the amount until the order writes it to the
   * card's ledger; released, it gives it back.
   */
  giftCard: HeldGiftCard | null = null,
): Promise<boolean> {
  if (items.length === 0 || !Number.isInteger(ttlSeconds) || ttlSeconds < 60) return false;
  await releaseExpiredReservations(db, 50, purger);

  const targets = aggregateStockTargets(items);
  const checks: string[] = [];
  const checkValues: number[] = [];
  for (const target of targets) {
    if (target.variantId == null) {
      checks.push('COALESCE((SELECT stock FROM products WHERE id = ? AND active = 1), -1) >= ?');
      checkValues.push(target.productId, target.quantity);
    } else {
      checks.push('COALESCE((SELECT stock FROM product_variants WHERE id = ? AND active = 1), -1) >= ?');
      checkValues.push(target.variantId, target.quantity);
    }
  }

  let results: D1Result<(StockUpdateRow & { public_id?: string })>[] | null = null;
  let claimedItems: ReservationItem[] = [];
  let claimStatementCount = 0;
  for (let attempt = 0; attempt < 3; attempt++) {
    claimedItems = items.map((item) => ({
      ...item,
      publicId: item.publicId ?? (lifecycleActive(release) ? generatePublicId('orderItem') : undefined),
    }));
    // The buyer's text rides in its own column, never in `items`.
    const storedItems = claimedItems.map(({ customization: _text, ...item }) => item);

    // Transitional guard while historical order-item IDs are being registered.
    if (
      lifecycleActive(release) &&
      (await hasClaimedItemId(db, claimedItems.map((item) => item.publicId!)))
    ) {
      items = items.map((item) => ({ ...item, publicId: undefined }));
      continue;
    }

    // The code's limit, counted where its uses are (features/discounts/db.ts):
    // a code switched off since the cart judged it is refused here too.
    const discountGuard = discount
      ? [
          `EXISTS (SELECT 1 FROM discount_codes d WHERE d.id = ? AND d.active = 1
             AND (d.max_uses IS NULL OR ${DISCOUNT_USES_SQL} < d.max_uses))`,
        ]
      : [];
    // The slot's places, counted where they are (features/shipping/slotStore.ts).
    const slotGuard = slot?.perSlot != null ? [`${SLOT_TAKEN_SQL} < ?`] : [];
    // The card's balance, summed where it is (features/giftCards/db.ts), and
    // its switch and last day: a card spent, switched off or past its day
    // since the page judged it is refused here too.
    const giftCardGuard =
      giftCard && giftCard.cents > 0
        ? [
            `EXISTS (SELECT 1 FROM gift_cards g WHERE g.id = ? AND g.active = 1
               AND (g.ends_on IS NULL OR g.ends_on >= ?) AND ${GIFT_CARD_BALANCE_SQL} >= ?)`,
          ]
        : [];
    const heldCard = giftCard && giftCard.cents > 0 ? giftCard : null;
    const insert = db
      .prepare(
        `INSERT INTO checkout_reservations (public_id, items, payment_method, expires_at, terms_version, terms_accepted_at, vat_rate_bps, vat_exemption, relay_point, ship_address, customization, buyer_comment, discount_code_id, discount_code, bill_address, age_confirmed_at, fulfillment_rate, fulfillment_date, fulfillment_slot, gift_card_id, gift_card_cents)
         SELECT ?, ?, ?, datetime('now', ?), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
          WHERE ${[...checks, ...discountGuard, ...slotGuard, ...giftCardGuard].join(' AND ')}
         ON CONFLICT(public_id) DO NOTHING
         RETURNING public_id`,
      )
      .bind(
        publicId,
        JSON.stringify(storedItems),
        paymentMethod,
        `+${ttlSeconds} seconds`,
        consent?.version ?? null,
        consent?.acceptedAt ?? null,
        vat?.exemption ? 0 : vat?.rateBps && vat.rateBps > 0 ? vat.rateBps : null,
        vat?.exemption ?? null,
        relayPoint ? JSON.stringify(relayPoint) : null,
        shipAddress ? JSON.stringify(shipAddress) : null,
        customizationColumn(claimedItems),
        buyerComment,
        discount?.id ?? null,
        discount?.code ?? null,
        billAddress ? JSON.stringify(billAddress) : null,
        ageConfirmedAt,
        slot?.rate ?? null,
        slot?.day ?? null,
        slot?.range ?? null,
        heldCard?.id ?? null,
        heldCard?.cents ?? 0,
        ...checkValues,
        ...(discount ? [discount.id, discount.id, discount.id] : []),
        ...(slot?.perSlot != null ? [...slotTakenBindings(slot), slot.perSlot] : []),
        ...(heldCard ? [heldCard.id, heldCard.today, heldCard.id, heldCard.id, heldCard.cents] : []),
      );
    // Release 1 writes no claims, so the decrement results sit at a different
    // offset there. Index off the statements actually batched, never off the
    // item count — getting this wrong silently skips every stock purge.
    const claims = lifecycleActive(release) ? claimedItems.map((item) =>
      db
        .prepare(
          `INSERT INTO order_item_ids (public_id, order_public_id)
           SELECT ?, ? WHERE EXISTS (
             SELECT 1 FROM checkout_reservations WHERE public_id = ? AND status = 'active'
           )`,
        )
        .bind(item.publicId, publicId, publicId),
    ) : [];
    claimStatementCount = claims.length;
    const activeGuard =
      "EXISTS (SELECT 1 FROM checkout_reservations WHERE public_id = ? AND status = 'active')";
    const decrements = targets.map((target) =>
      target.variantId == null
        ? db
            .prepare(
              `UPDATE products SET stock = stock - ? WHERE id = ? AND ${activeGuard} RETURNING stock`,
            )
            .bind(target.quantity, target.productId, publicId)
        : db
            .prepare(
              `UPDATE product_variants SET stock = stock - ? WHERE id = ? AND ${activeGuard} RETURNING stock`,
            )
            .bind(target.quantity, target.variantId, publicId),
    );
    try {
      results = await db.batch<StockUpdateRow & { public_id?: string }>([insert, ...claims, ...decrements]);
      break;
    } catch (err) {
      if (!isPublicIdConflict(err)) throw err;
      items = items.map((item) => ({ ...item, publicId: undefined }));
    }
  }
  if (!results) throw new Error('order item identity collision retry exhausted');
  const reserved = Boolean(results[0]?.results[0]);
  if (!reserved) return false;

  const changedProductIds = targets.flatMap((target, index) => {
    const after = results[index + 1 + claimStatementCount]?.results[0]?.stock;
    return typeof after === 'number' &&
      visibleStockChanged(target.variantId != null, after + target.quantity, after)
      ? [target.productId]
      : [];
  });
  await purgeTransitions(db, changedProductIds, purger);
  return true;
}

/** Load the server-side item snapshot for settlement; null means not reservable. */
export async function getActiveReservationItems(
  db: D1Database,
  publicId: string,
): Promise<ReservationItem[] | null> {
  const row = await getReservation(db, publicId);
  return row && (row.status === 'active' || row.status === 'payment_pending')
    ? parseItems(row.items)
    : null;
}

export interface SettlementReservation {
  items: ReservationItem[];
  status: ReservationStatus;
}

/** Load an authoritative snapshot for ordinary or late settlement. */
export async function getSettlementReservation(
  db: D1Database,
  publicId: string,
): Promise<SettlementReservation | null> {
  const row = await getReservation(db, publicId);
  if (!row || !['active', 'payment_pending', 'expired', 'failed'].includes(row.status)) return null;
  const items = parseItems(row.items);
  return items ? { items: withCustomization(items, row.customization), status: row.status } : null;
}

/** Snapshot used by the unadvertised machine-readable status route. */
export async function getReservationStatusSnapshot(
  db: D1Database,
  publicId: string,
): Promise<SettlementReservation | null> {
  const row = await getReservation(db, publicId);
  if (!row) return null;
  const items = parseItems(row.items);
  return items ? { items, status: row.status } : null;
}

/** Protect a delayed payment from ordinary hosted-session expiry reclamation. */
export async function markInventoryReservationPaymentPending(
  db: D1Database,
  publicId: string,
): Promise<void> {
  await db
    .prepare(
      "UPDATE checkout_reservations SET status = 'payment_pending' WHERE public_id = ? AND status = 'active'",
    )
    .bind(publicId)
    .run();
}
