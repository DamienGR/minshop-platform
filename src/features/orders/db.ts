import type { D1Database } from '@cloudflare/workers-types';
import { orderSlotSentence } from '../shipping/slots.ts';
import {
  visibleStockChanged,
  type StockTransitionPurger,
} from '../products/stock.ts';
import { generatePublicId } from '../ids/publicId.ts';
import { orderVat } from '../legal/vat.ts';
import { calendarDate } from '../i18n/format.ts';
import { giftCardEndsOn, vatBaseCents } from '../giftCards/card.ts';
import {
  giftCardSettlementStatements,
  mintCardsToIssue,
  soldGiftCards,
  soldGiftCardsCents,
} from '../giftCards/settlement.ts';
import type { DeliveryMethod } from '../shipping/calculator.ts';
import { serializeCustomization, withCustomization, type CustomizationEntry } from '../products/customization.ts';
import { publicIdToken } from '../ids/publicId.ts';
import {
  buildInvoiceDocument,
  documentDigest,
  serializeDocument,
  vatIsKnown,
} from '../invoices/document.ts';
import { issueInvoiceStatement, type InvoicingContext } from '../invoices/issue.ts';

export interface ShippingAddress {
  name: string | null;
  line1: string | null;
  line2: string | null;
  city: string | null;
  state: string | null;
  postal: string | null;
  country: string | null;
  /** The recipient's phone, for the carrier. Present only when checkout asked
   *  for it (features/shipping/recipient.ts); older snapshots have none. */
  phone?: string | null;
}

export interface Order {
  id: number;
  public_id: string | null;
  provider_session_id: string | null;
  email: string | null;
  amount_total_cents: number;
  shipping_cents: number;
  shipping_label: string | null;
  /** The chosen rate's instructions for the buyer (ticket #237), Markdown, as
   *  the rate said them when the order was paid; null when it said none. */
  shipping_instructions: string | null;
  shipping_weight_grams: number | null;
  discount_cents: number;
  /** The code that took it off (ADR 0033), as the buyer had it applied; null
   *  for none and for an order older than migration 0065. */
  discount_code: string | null;
  /** What a gift card paid (migration 0078, ADR 0040), and which card; 0 and
   *  null for none. `amount_total_cents` is what the payment method charged. */
  gift_card_cents: number;
  gift_card_id: number | null;
  tax_cents: number;
  currency: string;
  status: string; // payment status (e.g. 'paid' | 'refunded')
  payment_method: string | null; // 'stripe' | 'lightning' | 'opennode' (NULL = legacy/default)
  provider_payment_id: string | null; // Stripe PaymentIntent (NULL = pre-0025 order)
  provider_refunded_cents: number; // absolute total confirmed by the provider
  external_refunded_cents: number; // additive total recorded by hand
  refund_review_reason: string | null; // active review = reason set, reviewed_at NULL
  refund_reviewed_at: string | null;
  refund_reviewed_by: string | null;
  refunded_cents: number; // total refunded (0 = none; = amount_total_cents when fully refunded)
  fulfillment_status: string; // 'unfulfilled' | 'fulfilled'
  tracking_carrier: string | null;
  tracking_number: string | null;
  /** The carrier's page for the parcel, as the label provider returned it
   *  (Boxtal); null for a number typed by hand, which trackingUrl() links. */
  tracking_url: string | null;
  fulfilled_at: string | null;
  /** Purchased label PDF (Shippo), or null: a Boxtal label is re-read on demand. */
  label_url: string | null;
  /** 'pickup' | 'shipping' | 'relay' | NULL (pre-0035 or no shipping). Unknown = shipping. */
  delivery_method: string | null;
  ship_address: string | null; // JSON snapshot (ShippingAddress) or null
  /** The billing address, JSON like ship_address, when the buyer gave one apart
   *  (migration 0068); null otherwise, and the invoice took the delivery one. */
  bill_address: string | null;
  /** The relay point picked at checkout, JSON (features/shipping/relay.ts), or null. */
  relay_point: string | null;
  /** Terms version the buyer accepted, or null when the gate was open. */
  terms_version: string | null;
  /** When they accepted, UTC "YYYY-MM-DD HH:MM:SS". Null with terms_version. */
  terms_accepted_at: string | null;
  /** VAT rate in force at purchase, basis points. Null = no split recorded. */
  vat_rate_bps: number | null;
  /** VAT contained in amount_total_cents (prices are TTC), not added to it. */
  vat_amount_cents: number | null;
  /** Why the order carries no VAT — 'franchise' (art. 293 B du CGI, ADR 0024)
   *  — or null. An exempt order records a rate and an amount of 0. */
  vat_exemption: string | null;
  /** What the buyer wrote before paying (ADR 0028), line breaks kept, or null.
   *  Their text: shown escaped, never logged, emptied by the erasure. */
  buyer_comment: string | null;
  /** When the buyer certified being of age, UTC "YYYY-MM-DD HH:MM:SS", on a
   *  shop that sells alcohol (ADR 0039); null when nothing was asked. */
  age_confirmed_at: string | null;
  /** The day and slot the buyer picked (ADR 0042, migration 0076):
   *  'YYYY-MM-DD' and 'HH:MM-HH:MM' in the shop's time zone, and the label of
   *  the rate whose calendar they are. Null for an order without. */
  fulfillment_date: string | null;
  fulfillment_slot: string | null;
  fulfillment_rate: string | null;
  created_at: string;
}

export interface OrderItemInput {
  productId: number | null;
  variantId?: number | null; // which variant sold (stock target); null = no variant
  name: string;
  priceCents: number;
  quantity: number;
  publicId?: string;
  fileKey?: string | null;
  fileName?: string | null;
  fileMime?: string | null;
  fileSizeBytes?: number | null;
  /** What the buyer typed in the product's personalisation fields (ticket #125). */
  customization?: CustomizationEntry[] | null;
}

/** A persisted order_items row. */
export interface OrderItem {
  id: number;
  order_id: number;
  product_id: number | null;
  variant_id: number | null;
  name: string;
  price_cents: number;
  quantity: number;
  public_id: string | null;
  file_key: string | null;
  file_name: string | null;
  file_mime: string | null;
  file_size_bytes: number | null;
  downloads: number;
  /** JSON [{ label, value }] — read it with parseCustomization(); NULL once erased. */
  customization: string | null;
}

export interface InventoryException {
  public_id: string;
  order_id: number;
  order_public_id: string;
  product_id: number;
  variant_id: number | null;
  requested_qty: number;
  consumed_qty: number;
  shortfall_qty: number;
  created_at: string;
  resolved_at: string | null;
}

export async function countUnresolvedInventoryExceptions(db: D1Database): Promise<number> {
  const row = await db
    .prepare('SELECT COUNT(*) AS n FROM order_inventory_exceptions WHERE resolved_at IS NULL')
    .first<{ n: number }>();
  return row?.n ?? 0;
}

export async function listOrderInventoryExceptions(
  db: D1Database,
  orderId: number,
): Promise<InventoryException[]> {
  const { results } = await db
    .prepare(
      `SELECT e.*, o.public_id AS order_public_id
       FROM order_inventory_exceptions e
       JOIN orders o ON o.id = e.order_id
       WHERE e.order_id = ?
       ORDER BY e.created_at DESC`,
    )
    .bind(orderId)
    .all<InventoryException>();
  return results ?? [];
}

export async function listUnresolvedInventoryExceptions(
  db: D1Database,
  limit = 50,
): Promise<InventoryException[]> {
  const { results } = await db
    .prepare(
      `SELECT e.*, o.public_id AS order_public_id
       FROM order_inventory_exceptions e
       JOIN orders o ON o.id = e.order_id
       WHERE e.resolved_at IS NULL
       ORDER BY e.created_at DESC LIMIT ?`,
    )
    .bind(limit)
    .all<InventoryException>();
  return results ?? [];
}

export async function resolveInventoryException(
  db: D1Database,
  orderId: number,
  publicId: string,
): Promise<boolean> {
  const result = await db
    .prepare(
      `UPDATE order_inventory_exceptions
       SET resolved_at = datetime('now')
       WHERE order_id = ? AND public_id = ? AND resolved_at IS NULL`,
    )
    .bind(orderId, publicId)
    .run();
  return (result.meta.changes ?? 0) > 0;
}

/** A stored JSON address snapshot, or null when there is none or it is not one. */
export function parseAddress(raw: string | null | undefined): ShippingAddress | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as ShippingAddress | null;
    return value && typeof value === 'object' ? value : null;
  } catch {
    return null;
  }
}

/** A paid order to persist, in provider-agnostic terms. */
export interface PaidOrderInput {
  providerSessionId: string;
  /** Unguessable public token for the customer-facing order URL. */
  publicId?: string;
  /** Inventory reservation already holding this order's stock. */
  reservationId?: string;
  reservationStatus?: 'active' | 'payment_pending' | 'expired' | 'failed';
  email: string | null;
  amountTotalCents: number;
  shippingCents?: number;
  /** The service the shopper actually chose, and the weight it was priced at.
   *  Snapshotted so later catalog or rate edits cannot rewrite history. */
  shippingLabel?: string | null;
  /** The chosen rate's instructions (ticket #237), copied like its label. */
  shippingInstructions?: string | null;
  shippingWeightGrams?: number | null;
  deliveryMethod?: DeliveryMethod | 'unknown' | null;
  discountCents?: number;
  taxCents?: number;
  shippingAddress?: ShippingAddress | null;
  /** The billing address the provider's page collected (Stripe), when it
   *  collected one. /checkout's travels on the reservation instead. */
  billingAddress?: ShippingAddress | null;
  currency: string;
  /** Which rail settled it ('stripe' | 'lightning' | 'opennode'). */
  paymentMethod?: string;
  /**
   * Provider payment id (Stripe PaymentIntent). Stored at settlement because
   * refund events identify the charge and its payment, not the checkout
   * session — so without this a charge.refunded can't find its order.
   */
  providerPaymentId?: string | null;
  items?: OrderItemInput[];
  /**
   * pending_payments row to mark settled in the same batch as the order insert
   * (saves the separate markPendingSettled round trip — meaningful when the D1
   * primary is far away). Guarded on this invocation's settlement-token claim,
   * so a payment is never marked settled unless ITS order row actually landed.
   */
  settlePaymentHash?: string | null;
  /**
   * Issue the order's invoice in the same batch (ADR 0036), with these terms;
   * absent or null, none. The caller resolves it (features/invoices/context.ts):
   * the module switched on for this shop, the seller complete, a real rail.
   */
  invoicing?: InvoicingContext | null;
  /**
   * The shop's terms for a gift card the order sells (ADR 0040): its calendar
   * and the months a card lasts. Absent, a card sold has no last day: every
   * settling caller passes them (`giftCardTerms()`, features/giftCards/terms.ts).
   * Passed in, never read here: this module loads without the build's config.
   */
  giftCardTerms?: { timeZone: string; validityMonths: number };
}

/**
 * A prebuilt WHERE clause and its bound values, from features/orders/filter.ts.
 * Pass the SAME value to listOrders and countOrders — filtering the list but
 * not the count makes the pager offer pages that don't exist.
 */
export interface OrderFilter {
  where: string;
  params: string[];
}
const EMPTY_FILTER: OrderFilter = { where: '', params: [] };

/** Recent orders for the admin view, newest first. */
export async function listOrders(
  db: D1Database,
  limit = 50,
  orderBy = 'created_at DESC',
  offset = 0,
  filter: OrderFilter = EMPTY_FILTER,
): Promise<Order[]> {
  const { results } = await db
    .prepare(`SELECT * FROM orders ${filter.where} ORDER BY ${orderBy} LIMIT ? OFFSET ?`)
    .bind(...filter.params, limit, offset)
    .all<Order>();
  return results ?? [];
}

/** Total settled orders, for admin/MCP pagination. */
export async function countOrders(
  db: D1Database,
  filter: OrderFilter = EMPTY_FILTER,
): Promise<number> {
  const row = await db
    .prepare(`SELECT COUNT(*) AS n FROM orders ${filter.where}`)
    .bind(...filter.params)
    .first<{ n: number }>();
  return row?.n ?? 0;
}

/** A customer's own orders (for the /account page), newest first. */
export async function listOrdersByEmail(
  db: D1Database,
  email: string,
  limit = 20,
  offset = 0,
): Promise<Order[]> {
  const { results } = await db
    .prepare('SELECT * FROM orders WHERE email = ? ORDER BY created_at DESC LIMIT ? OFFSET ?')
    .bind(email, limit, offset)
    .all<Order>();
  return results ?? [];
}

/** Total orders belonging to one normalized customer email. */
export async function countOrdersByEmail(db: D1Database, email: string): Promise<number> {
  const row = await db
    .prepare('SELECT COUNT(*) AS n FROM orders WHERE email = ?')
    .bind(email)
    .first<{ n: number }>();
  return row?.n ?? 0;
}

export interface DailyTotal {
  day: string; // YYYY-MM-DD (UTC)
  orders: number;
  total_cents: number;
}

/**
 * Order count + NET revenue per day for the last `days` days (UTC), with
 * zero-filled gaps so the series is continuous for charting. Net = total minus
 * any refunds, so a refunded order stops inflating the day it was placed.
 */
export async function dailyOrderTotals(db: D1Database, days: number): Promise<DailyTotal[]> {
  const { results } = await db
    .prepare(
      `SELECT date(created_at) AS day,
              COUNT(*)                AS orders,
              COALESCE(SUM(amount_total_cents - refunded_cents), 0) AS total_cents
         FROM orders
        WHERE created_at >= date('now', ?)
        GROUP BY day`,
    )
    .bind(`-${days - 1} days`)
    .all<DailyTotal>();
  const byDay = new Map((results ?? []).map((r) => [r.day, r]));

  const out: DailyTotal[] = [];
  const now = Date.now();
  for (let i = days - 1; i >= 0; i--) {
    const day = new Date(now - i * 86_400_000).toISOString().slice(0, 10);
    const row = byDay.get(day);
    out.push({ day, orders: row?.orders ?? 0, total_cents: row?.total_cents ?? 0 });
  }
  return out;
}

/**
 * Totals for the dashboard: order count + NET revenue (gross minus refunds) +
 * the amount refunded to date. Net = SUM(amount_total_cents - refunded_cents).
 */
export async function orderStats(
  db: D1Database,
): Promise<{ count: number; revenue_cents: number; refunded_cents: number }> {
  const row = await db
    .prepare(
      `SELECT COUNT(*) AS count,
              COALESCE(SUM(amount_total_cents - refunded_cents), 0) AS revenue_cents,
              COALESCE(SUM(refunded_cents), 0)                      AS refunded_cents
         FROM orders`,
    )
    .first<{ count: number; revenue_cents: number; refunded_cents: number }>();
  return {
    count: row?.count ?? 0,
    revenue_cents: row?.revenue_cents ?? 0,
    refunded_cents: row?.refunded_cents ?? 0,
  };
}

/** Single order by id, or null if missing. */
export async function getOrder(db: D1Database, id: number): Promise<Order | null> {
  return db.prepare('SELECT * FROM orders WHERE id = ?').bind(id).first<Order>();
}

// Refund writes live in features/refunds/db.ts. They cannot happen here any
// more: refunded_cents is a GENERATED column as of migration 0025, so an UPDATE
// against it fails outright — the aggregate is only ever moved by writing its
// provider_refunded_cents / external_refunded_cents components.

/** Single order by its public token, or null if missing (customer-facing). */
export async function getOrderByPublicId(db: D1Database, publicId: string): Promise<Order | null> {
  return db.prepare('SELECT * FROM orders WHERE public_id = ?').bind(publicId).first<Order>();
}

/**
 * Resolve a legacy calculated order number to its order public ID through
 * order_reference_aliases (admin/support lookup; see the public-ID plan).
 */
export async function findOrderPublicIdByReference(
  db: D1Database,
  reference: string,
): Promise<string | null> {
  const row = await db
    .prepare('SELECT order_public_id FROM order_reference_aliases WHERE reference = ?')
    .bind(reference)
    .first<{ order_public_id: string }>();
  return row?.order_public_id ?? null;
}

/** Find an already-settled order by the provider's idempotency/session id. */
export async function getOrderByProviderSessionId(
  db: D1Database,
  providerSessionId: string,
): Promise<Order | null> {
  return db
    .prepare('SELECT * FROM orders WHERE provider_session_id = ?')
    .bind(providerSessionId)
    .first<Order>();
}

/** Mark an order fulfilled (shipped) with tracking details. */
export async function fulfillOrder(
  db: D1Database,
  id: number,
  carrier: string | null,
  trackingNumber: string | null,
): Promise<boolean> {
  // Refuses while a label purchase is in flight ('purchasing') or unresolved
  // ('uncertain'): the purchase path requires an unfulfilled order to claim, so
  // D1's serialization lets exactly one of the two fulfillment routes win —
  // without this, a manual fulfil could land mid-purchase and the paid label's
  // tracking would silently lose to the hand-typed one.
  const result = await db
    .prepare(
      `UPDATE orders
         SET fulfillment_status = 'fulfilled', tracking_carrier = ?, tracking_number = ?,
             tracking_url = NULL, fulfilled_at = datetime('now')
       WHERE id = ?
         AND NOT EXISTS (
           SELECT 1 FROM shipping_labels
            WHERE order_id = orders.id AND status IN ('purchasing', 'uncertain')
         )`,
    )
    .bind(carrier, trackingNumber, id)
    .run();
  return (result.meta?.changes ?? 0) > 0;
}

/** Revert an order to unfulfilled, clearing tracking. */
/** Attach a purchased label's document URL (fulfillOrder records the tracking). */
export async function setOrderLabelUrl(db: D1Database, id: number, url: string): Promise<void> {
  await db.prepare('UPDATE orders SET label_url = ? WHERE id = ?').bind(url, id).run();
}

export async function unfulfillOrder(db: D1Database, id: number): Promise<void> {
  await db
    .prepare(
      `UPDATE orders
         SET fulfillment_status = 'unfulfilled', tracking_carrier = NULL,
             tracking_number = NULL, tracking_url = NULL, fulfilled_at = NULL
       WHERE id = ?`,
    )
    .bind(id)
    .run();
}

/** Line items for an order, in insertion order. */
export async function listOrderItems(db: D1Database, orderId: number): Promise<OrderItem[]> {
  const { results } = await db
    .prepare('SELECT * FROM order_items WHERE order_id = ? ORDER BY id')
    .bind(orderId)
    .all<OrderItem>();
  return results ?? [];
}

export interface OrderItemWithImage extends OrderItem {
  /** The line's photo: its variant's when the variant has one, else the product's. */
  image_key: string | null;
  /** The product's prefixed public ID; null when the product row is gone. */
  product_public_id: string | null;
}

/**
 * Line items joined to their current photo + the product's public ID (emails,
 * admin). A line that sold a variant with its own photo shows that photo, the
 * one the storefront showed when the buyer chose it (ticket #299); any other
 * line, or a variant or photo since removed, falls back to the product's
 * primary. The variant and its photo must still belong to the line's product,
 * as the storefront's card reads them (`cardVariants.ts`). Both joins are on a
 * primary key: one row each per line, whatever the catalogue holds.
 */
export async function listOrderItemsWithImages(
  db: D1Database,
  orderId: number,
): Promise<OrderItemWithImage[]> {
  const { results } = await db
    .prepare(
      `SELECT oi.*, COALESCE(vi.image_key, p.image_key) AS image_key, p.public_id AS product_public_id
         FROM order_items oi
         LEFT JOIN products p ON p.id = oi.product_id
         LEFT JOIN product_variants v ON v.id = oi.variant_id AND v.product_id = oi.product_id
         LEFT JOIN product_images vi ON vi.id = v.image_id AND vi.product_id = v.product_id
        WHERE oi.order_id = ? ORDER BY oi.id`,
    )
    .bind(orderId)
    .all<OrderItemWithImage>();
  return results ?? [];
}

/**
 * Record a paid order and write its line items. New real checkouts atomically
 * reserve stock before leaving the store, so settlement consumes that reservation
 * without decrementing twice. Legacy/unreserved orders retain the old settlement
 * decrement path for rolling-deploy compatibility.
 *
 * Idempotent on the provider session id (column is `provider_session_id` for
 * historical reasons; holds whichever provider's session id). A unique settlement
 * token claims the order inside the SAME D1 batch that inserts the header + items
 * and decrements stock. Parallel/re-delivered webhooks therefore cannot both apply
 * inventory, and any batch failure rolls the entire order back for a clean retry.
 * The return value is the claimed order id, or null when another delivery already
 * completed it; callers use that to send confirmation email once after commit.
 *
 * Demo follows the same reservation lifecycle as other new checkouts. This keeps
 * its end-to-end exercise realistic while the reservation guard prevents a
 * settlement from decrementing inventory twice.
 */
export async function recordPaidOrder(
  db: D1Database,
  o: PaidOrderInput,
  stockPurger?: StockTransitionPurger,
): Promise<number | null> {
  // Post-cutover checkouts ALWAYS pass the ord_ id claimed with the guest
  // registry row. The fallback exists only for legacy webhooks whose session
  // metadata predates the cutover — those get a legacy-shaped UUID, which the
  // guest routes and email builders accept AS the credential. A bare ord_ id
  // here would mint an order no guest URL can ever reach (ord_ never grants
  // access and no registry row exists to tokenize).
  const publicId = o.publicId ?? crypto.randomUUID();
  const settlementToken = crypto.randomUUID();
  const pendingExceptionIds = new Set<string>();
  const mintInventoryExceptionId = async (): Promise<string> => {
    for (let attempt = 0; attempt < 3; attempt++) {
      const candidate = generatePublicId('inventoryException');
      if (pendingExceptionIds.has(candidate)) continue;
      const exists = await db
        .prepare('SELECT public_id FROM order_inventory_exceptions WHERE public_id = ?')
        .bind(candidate)
        .first<{ public_id: string }>();
      if (!exists) {
        pendingExceptionIds.add(candidate);
        return candidate;
      }
    }
    throw new Error('inventory exception identity collision retry exhausted');
  };
  // The terms acceptance and the VAT rate are READ OFF the reservation rather
  // than passed in. Settlement runs in a webhook that never saw the shopper, so
  // every rail would otherwise have to carry both through its own provider
  // metadata — four chances to drop the fields a dispute and an audit turn on.
  //
  // Read here rather than joined in the INSERT so the rounding rule stays in
  // ONE place: `vatIncludedCents` is what the tests exercise, and a SQL copy of
  // the same arithmetic would eventually disagree with it. The insert's
  // reservation guard still decides whether the row is written at all.
  //
  // The relay point travels the same way, and for the same reason. So does
  // the address, when /checkout took it for a rail that returns none (a card
  // payment that went through it: Stripe then collects no address). And so
  // does what the buyer typed on a personalised product: the Lightning page
  // settles from the pending row's own item list, which never carries it. And
  // so does the comment they left on the order (ADR 0028), for every rail,
  // and the discount code they applied (ADR 0033), whose uses the order then
  // counts in place of the reservation, and the day and slot they picked
  // (ADR 0042), whose place the order counts the same way.
  const carried = o.reservationId
    ? await db
        .prepare(
          'SELECT terms_version, terms_accepted_at, vat_rate_bps, vat_exemption, relay_point, ship_address, bill_address, customization, buyer_comment, discount_code_id, discount_code, age_confirmed_at, fulfillment_rate, fulfillment_date, fulfillment_slot, items, gift_card_id, gift_card_cents FROM checkout_reservations WHERE public_id = ?',
        )
        .bind(o.reservationId)
        .first<{
          terms_version: string | null;
          terms_accepted_at: string | null;
          age_confirmed_at: string | null;
          vat_rate_bps: number | null;
          vat_exemption: string | null;
          relay_point: string | null;
          ship_address: string | null;
          bill_address: string | null;
          customization: string | null;
          buyer_comment: string | null;
          discount_code_id: number | null;
          discount_code: string | null;
          fulfillment_rate: string | null;
          fulfillment_date: string | null;
          fulfillment_slot: string | null;
          items: string | null;
          gift_card_id: number | null;
          gift_card_cents: number | null;
        }>()
    : null;
  // A gift card (ADR 0040) is a means of payment the reservation carries: the
  // rails received its amount folded into the discount (they charge the rest),
  // so it comes back out of the discount here, and the order records the two
  // apart. The cards the order sells come from the reservation's snapshot,
  // which every rail's settlement shares.
  const giftCents = carried?.gift_card_id != null ? Math.max(0, carried.gift_card_cents ?? 0) : 0;
  const discountCents = Math.max(0, (o.discountCents ?? 0) - giftCents);
  const sold = soldGiftCards(carried?.items);
  const soldCardProducts = new Set(sold.lines.map((line) => line.productId));
  const cardsToIssue = sold.lines.length > 0 ? await mintCardsToIssue(db, sold.lines) : [];
  const orderValues = [
    o.providerSessionId,
    publicId,
    o.email,
    o.amountTotalCents,
    o.shippingCents ?? 0,
    o.shippingLabel ?? null,
    o.shippingInstructions ?? null,
    o.shippingWeightGrams ?? null,
    o.deliveryMethod ?? null,
    discountCents,
    o.taxCents ?? 0,
    o.currency,
    o.shippingAddress ? JSON.stringify(o.shippingAddress) : (carried?.ship_address ?? null),
    o.paymentMethod ?? null,
    // Stripe PaymentIntent. Refund webhooks identify the charge and its payment
    // but not the session, so this is what charge.refunded resolves an order by.
    o.providerPaymentId ?? null,
  ] as const;
  const settlementStatuses = "('active', 'payment_pending', 'expired', 'failed')";
  // Taken on the total, not summed per line; an exempt reservation records 0
  // and its exemption (ADR 0024). The total is the full price of the articles
  // (ADR 0040): what the buyer paid, plus what a card paid, less the cards the
  // order sells, which carry no VAT. An order of cards alone records no split.
  const carriedVat = carried ? { rateBps: carried.vat_rate_bps, exemption: carried.vat_exemption } : null;
  const vat = !carried
    ? null
    : sold.only && !carried.vat_exemption
      ? { rateBps: null, amountCents: null, exemption: null }
      : orderVat(
          vatBaseCents({
            paidCents: o.amountTotalCents,
            giftCardCents: giftCents,
            cardLinesCents: soldGiftCardsCents(sold.lines),
          }),
          carriedVat,
        );
  const carriedValues = [
    carried?.terms_version ?? null,
    carried?.terms_accepted_at ?? null,
    vat?.rateBps ?? null,
    vat?.amountCents ?? null,
    vat?.exemption ?? null,
    carried?.relay_point ?? null,
    carried?.buyer_comment ?? null,
    carried?.discount_code_id ?? null,
    carried?.discount_code ?? null,
    // The buyer certified being of age (ADR 0039), on a shop that sells alcohol.
    carried?.age_confirmed_at ?? null,
    carried?.fulfillment_rate ?? null,
    carried?.fulfillment_date ?? null,
    carried?.fulfillment_slot ?? null,
  ] as const;
  const giftValues = [giftCents > 0 ? carried!.gift_card_id : null, giftCents] as const;
  // The billing address: the one the buyer typed at /checkout, carried by the
  // reservation, or the one Stripe's page collected. Neither, and the invoice
  // takes the delivery address.
  const billAddress = carried?.bill_address ?? (o.billingAddress ? JSON.stringify(o.billingAddress) : null);
  const orderColumns =
    'provider_session_id, public_id, email, amount_total_cents, shipping_cents, shipping_label, shipping_instructions, shipping_weight_grams, delivery_method, discount_cents, tax_cents, currency, ship_address, status, payment_method, settlement_token, provider_payment_id, terms_version, terms_accepted_at, vat_rate_bps, vat_amount_cents, vat_exemption, relay_point, buyer_comment, discount_code_id, discount_code, age_confirmed_at, fulfillment_rate, fulfillment_date, fulfillment_slot, bill_address, gift_card_id, gift_card_cents';
  const insertOrder = o.reservationId
    ? db
        .prepare(
          `INSERT INTO orders (${orderColumns})
           SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'paid', ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
            WHERE EXISTS (
              SELECT 1 FROM checkout_reservations
               WHERE public_id = ? AND status IN ${settlementStatuses}
            )
           ON CONFLICT(provider_session_id) DO NOTHING
           RETURNING id`,
        )
        .bind(...orderValues, ...carriedValues, billAddress, ...giftValues, o.reservationId)
    : db
        .prepare(
          `INSERT INTO orders (${orderColumns})
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'paid', ?, NULL, ?, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, ?, NULL, 0)
           ON CONFLICT(provider_session_id) DO NOTHING
           RETURNING id`,
        )
        .bind(...orderValues, billAddress);
  const stmts = [
    insertOrder,
    // Only one delivery can change NULL to its unique token. Every following
    // statement is conditional on that token, so a concurrent loser is a no-op.
    db
      .prepare(
        `UPDATE orders SET settlement_token = ?
          WHERE provider_session_id = ? AND settlement_token IS NULL
          RETURNING id`,
      )
      .bind(settlementToken, o.providerSessionId),
  ];
  const stockUpdates: Array<{
    statementIndex: number;
    productId: number;
    hasVariant: boolean;
    quantity: number;
  }> = [];

  // Items that already carry the text (the reservation's own snapshot) keep it;
  // a list built elsewhere takes it from the reservation, line for line.
  const given = o.items ?? [];
  const withText = given.some((item) => item.customization?.length)
    ? given
    : withCustomization(given, carried?.customization);
  const items = withText.map((item) => ({ ...item, needsClaim: !item.publicId }));
  for (const item of items) {
    if (item.publicId) {
      const claim = await db
        .prepare('SELECT order_public_id FROM order_item_ids WHERE public_id = ?')
        .bind(item.publicId)
        .first<{ order_public_id: string }>();
      if (!claim || claim.order_public_id !== publicId) {
        throw new Error(`Order item identity ${item.publicId} is not claimed by ${publicId}.`);
      }
      continue;
    }
    for (let attempt = 0; attempt < 3; attempt++) {
      const candidate = generatePublicId('orderItem');
      const exists = await db
        .prepare(
          `SELECT public_id FROM order_item_ids WHERE public_id = ?
           UNION ALL SELECT public_id FROM order_items WHERE public_id = ? LIMIT 1`,
        )
        .bind(candidate, candidate)
        .first<{ public_id: string }>();
      if (!exists) {
        item.publicId = candidate;
        break;
      }
    }
    if (!item.publicId) throw new Error('order item identity collision retry exhausted');
  }
  const lateReservation = o.reservationStatus === 'expired' || o.reservationStatus === 'failed';
  const skipStock = Boolean(o.reservationId) && !lateReservation;
  for (const it of items) {
    const variantId = it.variantId ?? null;
    if (!it.publicId) {
      throw new Error('A settled order item must have a public identity.');
    }
    if (it.needsClaim) {
      stmts.push(
        db
          .prepare(
            `INSERT INTO order_item_ids (public_id, order_public_id)
             SELECT ?, ? WHERE EXISTS (
               SELECT 1 FROM orders WHERE provider_session_id = ? AND settlement_token = ?
             )`,
          )
          .bind(it.publicId, publicId, o.providerSessionId, settlementToken),
      );
    }
    stmts.push(
      db
        .prepare(
          `INSERT INTO order_items
             (order_id, product_id, variant_id, name, price_cents, quantity,
              public_id, file_key, file_name, file_mime, file_size_bytes, customization, gift_card)
           SELECT id, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? FROM orders
            WHERE provider_session_id = ? AND settlement_token = ?`,
        )
        .bind(
          it.productId,
          variantId,
          it.name,
          it.priceCents,
          it.quantity,
          it.publicId,
          it.fileKey ?? null,
          it.fileName ?? null,
          it.fileMime ?? null,
          it.fileSizeBytes ?? null,
          serializeCustomization(it.customization),
          it.productId != null && soldCardProducts.has(it.productId) ? 1 : 0,
          o.providerSessionId,
          settlementToken,
        ),
    );
    // A reservation already consumed this inventory before provider handoff.
    if (skipStock) continue;
    const exceptionPublicId = await mintInventoryExceptionId();
    if (variantId != null) {
      stmts.push(
        db
          .prepare(
            `INSERT INTO order_inventory_exceptions
               (public_id, order_id, product_id, variant_id, requested_qty, consumed_qty, shortfall_qty)
             SELECT ?, o.id, ?, ?, ?,
                    MIN(COALESCE((SELECT stock FROM product_variants WHERE id = ?), 0), ?),
                    ? - MIN(COALESCE((SELECT stock FROM product_variants WHERE id = ?), 0), ?)
               FROM orders o
              WHERE o.provider_session_id = ? AND o.settlement_token = ?
                AND COALESCE((SELECT stock FROM product_variants WHERE id = ?), 0) < ?`,
          )
          .bind(
            exceptionPublicId,
            it.productId,
            variantId,
            it.quantity,
            variantId,
            it.quantity,
            it.quantity,
            variantId,
            it.quantity,
            o.providerSessionId,
            settlementToken,
            variantId,
            it.quantity,
          ),
      );
      stmts.push(
        db
          .prepare(
            `UPDATE product_variants SET stock = MAX(0, stock - ?)
              WHERE id = ? AND EXISTS (
                SELECT 1 FROM orders
                 WHERE provider_session_id = ? AND settlement_token = ?
              ) AND stock > 0
              RETURNING stock`,
          )
          .bind(it.quantity, variantId, o.providerSessionId, settlementToken),
      );
      if (it.productId != null) {
        stockUpdates.push({
          statementIndex: stmts.length - 1,
          productId: it.productId,
          hasVariant: true,
          quantity: it.quantity,
        });
      }
    } else if (it.productId != null) {
      stmts.push(
        db
          .prepare(
            `INSERT INTO order_inventory_exceptions
               (public_id, order_id, product_id, variant_id, requested_qty, consumed_qty, shortfall_qty)
             SELECT ?, o.id, ?, NULL, ?,
                    MIN(COALESCE((SELECT stock FROM products WHERE id = ?), 0), ?),
                    ? - MIN(COALESCE((SELECT stock FROM products WHERE id = ?), 0), ?)
               FROM orders o
              WHERE o.provider_session_id = ? AND o.settlement_token = ?
                AND COALESCE((SELECT stock FROM products WHERE id = ?), 0) < ?`,
          )
          .bind(
            exceptionPublicId,
            it.productId,
            it.quantity,
            it.productId,
            it.quantity,
            it.quantity,
            it.productId,
            it.quantity,
            o.providerSessionId,
            settlementToken,
            it.productId,
            it.quantity,
          ),
      );
      stmts.push(
        db
          .prepare(
            `UPDATE products SET stock = MAX(0, stock - ?)
              WHERE id = ? AND EXISTS (
                SELECT 1 FROM orders
                 WHERE provider_session_id = ? AND settlement_token = ?
              ) AND stock > 0
              RETURNING stock`,
          )
          .bind(it.quantity, it.productId, o.providerSessionId, settlementToken),
      );
      stockUpdates.push({
        statementIndex: stmts.length - 1,
        productId: it.productId,
        hasVariant: false,
        quantity: it.quantity,
      });
    }
  }

  // The card that paid, and the cards sold (ADR 0040), with the order or not
  // at all. A late settlement writes its spend all the same: the order is
  // paid, and a balance taken twice meanwhile shows as a negative one.
  stmts.push(
    ...giftCardSettlementStatements(db, {
      providerSessionId: o.providerSessionId,
      settlementToken,
      spend: giftCents > 0 ? { giftCardId: carried!.gift_card_id!, cents: giftCents } : null,
      issue: cardsToIssue,
      currency: o.currency,
      endsOn: o.giftCardTerms
        ? giftCardEndsOn(calendarDate(new Date(), o.giftCardTerms.timeZone), o.giftCardTerms.validityMonths)
        : null,
    }),
  );

  // The invoice (ADR 0036), written with the order or not at all. Only for an
  // order whose reservation carried its VAT: the legacy path, which predates
  // reservations, records no split for an invoice to print. An order of gift
  // cards alone takes none: a voucher sold is no supply (ADR 0040).
  if (o.invoicing && carried && vat && vatIsKnown(vat) && !sold.only) {
    const document = buildInvoiceDocument({
      specimen: o.invoicing.specimen,
      issuedAt: new Date(),
      timeZone: o.invoicing.timeZone,
      currency: o.currency,
      seller: o.invoicing.seller,
      tradeName: o.invoicing.tradeName,
      email: o.email,
      billingAddress: parseAddress(billAddress),
      shippingAddress: o.shippingAddress ?? parseAddress(carried.ship_address),
      orderReference: publicIdToken(publicId, 'order') ?? '',
      paymentMethod: o.paymentMethod ?? null,
      items: items.map((item) => ({
        name: item.name,
        priceCents: item.priceCents,
        quantity: item.quantity,
        digital: !!item.fileKey,
        giftCard: item.productId != null && soldCardProducts.has(item.productId),
      })),
      shippingLabel: o.shippingLabel ?? null,
      shippingCents: o.shippingCents ?? 0,
      discountCode: carried.discount_code ?? null,
      discountCents,
      // The full price: a card paid part of it (ADR 0040), printed under it.
      totalCents: o.amountTotalCents + giftCents,
      giftCardCents: giftCents,
      vat,
      exemptionMention: o.invoicing.exemptionMention,
      slotSentence: orderSlotSentence({
        delivery_method: o.deliveryMethod ?? null,
        fulfillment_date: carried.fulfillment_date,
        fulfillment_slot: carried.fulfillment_slot,
      }),
    });
    const text = serializeDocument(document);
    stmts.push(
      issueInvoiceStatement(
        db,
        { document, text, digest: await documentDigest(text), prefix: o.invoicing.prefix },
        { providerSessionId: o.providerSessionId, settlementToken },
      ),
    );
  }

  if (o.reservationId) {
    stmts.push(
      db
        .prepare(
          // The order now holds the address, the buyer's personalisation text
          // and their comment; the reservation lets all three go.
          `UPDATE checkout_reservations SET status = 'settled', ship_address = NULL, bill_address = NULL, customization = NULL, buyer_comment = NULL
            WHERE public_id = ? AND status IN ${settlementStatuses} AND EXISTS (
              SELECT 1 FROM orders
               WHERE provider_session_id = ? AND settlement_token = ?
            )`,
        )
        .bind(o.reservationId, o.providerSessionId, settlementToken),
    );
  }

  // Notification outbox rows, atomic with the order: an order can never exist
  // without its email intent recorded. Both kinds are always inserted — whether
  // a kind actually applies (customer email present, notify-to configured,
  // email enabled at all) is a RUNTIME question answered at send time, where a
  // non-applicable row resolves to 'skipped'. Guarded on this invocation's
  // settlement-token claim like everything else in the batch; ON CONFLICT is
  // belt-and-braces for a re-run against an already-claimed order.
  for (const kind of ['customer-receipt', 'owner-notification'] as const) {
    stmts.push(
      db
        .prepare(
          `INSERT INTO order_notifications (order_id, kind)
           SELECT id, ? FROM orders
            WHERE provider_session_id = ? AND settlement_token = ?
           ON CONFLICT(order_id, kind) DO NOTHING`,
        )
        .bind(kind, o.providerSessionId, settlementToken),
    );
  }

  if (o.settlePaymentHash) {
    stmts.push(
      db
        .prepare(
          // Correlated on the pending row's own hash (not the caller's
          // providerSessionId) so a malformed caller can never settle payment A
          // while inserting order B — the order must BE this payment's order.
          `UPDATE pending_payments SET status = 'settled'
            WHERE payment_hash = ? AND EXISTS (
              SELECT 1 FROM orders
               WHERE provider_session_id = pending_payments.payment_hash
                 AND settlement_token = ?
            )`,
        )
        .bind(o.settlePaymentHash, settlementToken),
    );
  }

  const results = await db.batch<{ id?: number; stock?: number }>(stmts);
  const claimed = results[1]?.results[0];
  if (!claimed?.id) return null;

  const changedProductIds = stockUpdates.flatMap((update) => {
    const after = results[update.statementIndex]?.results[0]?.stock;
    if (typeof after !== 'number') return [];
    // A clamped legacy decrement returning zero started above zero because the
    // update guard excludes an already-empty row. Any positive result can
    // reconstruct the exact prior quantity.
    const before = after === 0 ? 1 : after + update.quantity;
    return visibleStockChanged(update.hasVariant, before, after)
      ? [update.productId]
      : [];
  });
  if (stockPurger && changedProductIds.length > 0) {
    const unique = [...new Set(changedProductIds)];
    const placeholders = unique.map(() => '?').join(',');
    const { results: products } = await db
      .prepare(`SELECT public_id FROM products WHERE id IN (${placeholders})`)
      .bind(...unique)
      .all<{ public_id: string | null }>();
    const publicIds = (products ?? [])
      .map((product) => product.public_id)
      .filter((publicId): publicId is string => typeof publicId === 'string');
    if (publicIds.length > 0) await stockPurger(publicIds);
  }
  return claimed.id;
}
