import { calendarDate } from '../i18n/format.ts';

/**
 * A reduction the merchant declares, and the price it may announce (ticket
 * #316).
 *
 * The reduction is a percentage off every price of a product, its own and its
 * variants', from a first day to an optional last day of the shop's calendar
 * (migration 0075), as a discount code's days are. It applies wherever the
 * product is shown or sold: the card, the page, the cart, the checkout, the
 * order. It is read at each request, so it starts and ends with its dates.
 *
 * What it may ANNOUNCE is another matter. A price shown as reduced is compared
 * with the lowest price practised in the 30 days before the reduction began
 * (code de la consommation, L112-1-1; DGCCRF, « annonces de réduction de
 * prix »). The merchant never types that reference: it is read from the price
 * history the triggers keep, the regular prices and the reductions already
 * practised. Every doubt is resolved toward a LOWER reference, which can only
 * shrink an announcement: a reduction that is no reduction against it is
 * sold, and announced as nothing.
 *
 * Pure: the row, its history and today's date in the shop's calendar arrive
 * as arguments.
 */

export const SALE_PERCENT_MAX = 90;
export const REFERENCE_WINDOW_DAYS = 30;

/** The reduction columns of a product row. */
export interface ProductSaleColumns {
  sale_percent: number | null;
  sale_starts_on: string | null;
  sale_ends_on: string | null;
}

/** Today in the shop's calendar, and its time zone for the history's dates. */
export interface SaleContext {
  today: string;
  timeZone: string;
}

/** The prices practised before a reduction, as the storefront reads them. */
export interface PriceHistory {
  /** Each regular price from the moment it was set (UTC `datetime('now')`). */
  prices: { variantId: number | null; cents: number; since: string }[];
  /** Each reduction already practised, its first and last day. */
  sales: { percent: number; startsOn: string; endsOn: string }[];
}

/** What a reduced price may say beside it. */
export interface PriceAnnouncement {
  /** The reference: the lowest price of the 30 days before the reduction. */
  compareAtCents: number;
  /** Off the reference, rounded down: an announcement never overstates. */
  discountPercent: number;
}

/** One price as sold today, and what it may announce. */
export interface SoldPrice {
  cents: number;
  announcement: PriceAnnouncement | null;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The percentage in force on `today`, or null. A row the form would refuse
 *  counts as no reduction, never as a strange one. */
export function activeSalePercent(product: ProductSaleColumns, today: string): number | null {
  const percent = product.sale_percent;
  if (percent == null || !Number.isInteger(percent) || percent < 1 || percent > SALE_PERCENT_MAX) return null;
  if (!product.sale_starts_on || !DAY.test(product.sale_starts_on)) return null;
  if (today < product.sale_starts_on) return null;
  if (product.sale_ends_on && today > product.sale_ends_on) return null;
  return percent;
}

/** A price with the reduction taken off, to the cent. */
export function salePriceCents(cents: number, percent: number | null): number {
  if (!percent) return cents;
  return Math.round((cents * (100 - percent)) / 100);
}

/** `day` moved by `days`, in the calendar: 'YYYY-MM-DD' in and out. */
export function shiftDay(day: string, days: number): string {
  const [year, month, date] = day.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, date + days)).toISOString().slice(0, 10);
}

/** The shop's day a history row was written on. */
function dayOf(since: string, timeZone: string): string {
  return calendarDate(new Date(`${since.replace(' ', 'T')}Z`), timeZone);
}

/**
 * The lowest price practised in the 30 days before `startsOn`, for the
 * product's own price (`variantId` null) or one variant's; null when nothing
 * was sold before, which announces nothing.
 *
 * The prices practised are the regular price in force when the window opened,
 * each one set inside it, and each of those with any reduction that overlapped
 * the window taken off. A reduction that began on the same day as this one is
 * this one, edited: it does not count, so changing the percentage of a running
 * reduction keeps its reference (the rule for successive reductions). Counting
 * a reduction against every price of the window, rather than only those it
 * met, can only lower the reference.
 */
export function referencePriceCents(
  history: PriceHistory,
  variantId: number | null,
  startsOn: string,
  timeZone: string,
): number | null {
  const windowStart = shiftDay(startsOn, -REFERENCE_WINDOW_DAYS);
  const rows = history.prices
    .filter((row) => row.variantId === variantId)
    .sort((a, b) => (a.since < b.since ? -1 : a.since > b.since ? 1 : 0))
    .map((row) => ({ cents: row.cents, day: dayOf(row.since, timeZone) }));
  const opening = rows.filter((row) => row.day < windowStart).at(-1);
  const inside = rows.filter((row) => row.day >= windowStart && row.day < startsOn);
  const regular = [...(opening ? [opening] : []), ...inside].map((row) => row.cents);
  if (regular.length === 0) return null;

  const earlier = history.sales.filter((sale) => sale.startsOn < startsOn && sale.endsOn >= windowStart);
  const practised = regular.flatMap((cents) => [cents, ...earlier.map((sale) => salePriceCents(cents, sale.percent))]);
  return Math.min(...practised);
}

/** What a price may announce against its reference: nothing unless lower by
 *  a whole percent at least. */
export function priceAnnouncement(cents: number, referenceCents: number | null): PriceAnnouncement | null {
  if (referenceCents == null || referenceCents <= cents) return null;
  const discountPercent = Math.floor(((referenceCents - cents) * 100) / referenceCents);
  return discountPercent >= 1 ? { compareAtCents: referenceCents, discountPercent } : null;
}

/**
 * One price of a product as sold today: the product's own (`variantId` null)
 * or a variant's. Without its history (a surface that only charges), the
 * reduced price and no announcement: what is charged never waits on what is
 * shown.
 */
export function soldPrice(
  product: ProductSaleColumns,
  regularCents: number,
  variantId: number | null,
  history: PriceHistory | null,
  context: SaleContext,
): SoldPrice {
  const percent = activeSalePercent(product, context.today);
  if (percent == null) return { cents: regularCents, announcement: null };
  const cents = salePriceCents(regularCents, percent);
  const reference =
    history && product.sale_starts_on
      ? referencePriceCents(history, variantId, product.sale_starts_on, context.timeZone)
      : null;
  return { cents, announcement: priceAnnouncement(cents, reference) };
}

/**
 * A product and its variants as sold today: the same rows with `price_cents`
 * reduced, and the announcement of the price the product shows, the lowest
 * (`displayPrice()`): the first variant at that price that may announce, else
 * the product's own when it has no variants; and each variant's, in order.
 */
export function soldProduct<P extends ProductSaleColumns & { price_cents: number }, V extends { id: number; price_cents: number }>(
  product: P,
  variants: readonly V[],
  history: PriceHistory | null,
  context: SaleContext,
): { product: P; variants: V[]; announcement: PriceAnnouncement | null; variantAnnouncements: (PriceAnnouncement | null)[] } {
  const own = soldPrice(product, product.price_cents, null, history, context);
  const sold = variants.map((variant) => ({
    variant,
    price: soldPrice(product, variant.price_cents, variant.id, history, context),
  }));
  let announcement = own.announcement;
  if (sold.length > 0) {
    const lowest = Math.min(...sold.map((entry) => entry.price.cents));
    announcement = sold.find((entry) => entry.price.cents === lowest && entry.price.announcement)?.price.announcement ?? null;
  }
  return {
    product: { ...product, price_cents: own.cents },
    variants: sold.map((entry) => ({ ...entry.variant, price_cents: entry.price.cents })),
    announcement,
    variantAnnouncements: sold.map((entry) => entry.price.announcement),
  };
}

/** Whether a product's price changes at the shop's next midnight: a reduction
 *  that starts tomorrow or ends today. A page that shows it is cached no
 *  longer than that (features/cache/public.ts). */
export function saleChangesTonight(product: ProductSaleColumns, today: string): boolean {
  if (product.sale_percent == null || !product.sale_starts_on) return false;
  return product.sale_starts_on === shiftDay(today, 1) || product.sale_ends_on === today;
}

/** The history column a listing or a page reads (`card_price_history`), or
 *  null when the query did not ask or the row is not on sale. */
export function parsePriceHistory(raw: string | null | undefined): PriceHistory | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as { p?: unknown; s?: unknown };
    const prices = Array.isArray(parsed.p) ? parsed.p : [];
    const sales = Array.isArray(parsed.s) ? parsed.s : [];
    return {
      prices: prices.flatMap((row) =>
        Array.isArray(row) && Number.isInteger(row[1]) && typeof row[2] === 'string'
          ? [{ variantId: Number.isInteger(row[0]) ? (row[0] as number) : null, cents: row[1] as number, since: row[2] as string }]
          : [],
      ),
      sales: sales.flatMap((row) =>
        Array.isArray(row) && Number.isInteger(row[0]) && typeof row[1] === 'string' && typeof row[2] === 'string'
          ? [{ percent: row[0] as number, startsOn: row[1] as string, endsOn: row[2] as string }]
          : [],
      ),
    };
  } catch {
    return null;
  }
}

/**
 * The SQL of that column for the row aliased `alias`: the product's regular
 * prices and its past reductions, for a row whose reduction may be in force.
 * The UTC date is widened by a day each side, the shop's calendar being
 * decided in JS. Only the prices the window can need: those set in the 32 days
 * before the reduction and the last one before them, per item.
 */
export function priceHistoryColumn(alias: string): string {
  const start = `${alias}.sale_starts_on`;
  return `CASE WHEN ${alias}.sale_percent IS NOT NULL
      AND ${start} <= date('now', '+1 day')
      AND (${alias}.sale_ends_on IS NULL OR ${alias}.sale_ends_on >= date('now', '-1 day'))
    THEN json_object(
      'p', json((SELECT json_group_array(json_array(ph.variant_id, ph.price_cents, ph.since))
                   FROM price_history ph
                  WHERE ph.product_id = ${alias}.id
                    AND ph.since < date(${start}, '+1 day')
                    AND (ph.since >= date(${start}, '-32 days')
                         OR ph.id IN (SELECT MAX(old.id) FROM price_history old
                                       WHERE old.product_id = ${alias}.id AND old.since < date(${start}, '-32 days')
                                       GROUP BY old.variant_id)))),
      's', json((SELECT json_group_array(json_array(sh.percent, sh.starts_on, sh.ends_on))
                   FROM sale_history sh
                  WHERE sh.product_id = ${alias}.id
                    AND sh.starts_on < ${start}
                    AND sh.ends_on >= date(${start}, '-31 days'))))
    END`;
}
