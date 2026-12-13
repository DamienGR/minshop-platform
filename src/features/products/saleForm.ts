import { t } from '../i18n/index.ts';
import { SALE_PERCENT_MAX, shiftDay, type ProductSaleColumns } from './sale.ts';

/**
 * The « Réduction » section of a product's edit form (ticket #316): parsing,
 * the rule a start date follows, and the state the section reports. Pure: the
 * route passes the form, the row as stored and the shop's day.
 */

/** Sent by the section, so a form without it (the create page, a page opened
 *  before migration 0075) leaves the stored reduction as it is. */
export const SALE_FORM_MARKER = 'sale_form';

/** A reduction as the three columns store it; all null for none. */
export interface StoredSale {
  sale_percent: number | null;
  sale_starts_on: string | null;
  sale_ends_on: string | null;
}

export const NO_SALE: StoredSale = { sale_percent: null, sale_starts_on: null, sale_ends_on: null };

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** A real day of the calendar, 'YYYY-MM-DD' (no 31 February). */
function isDay(value: string): boolean {
  return DAY.test(value) && shiftDay(value, 0) === value;
}

/** Where a declared reduction stands on `today`. */
export type SaleStatus = 'none' | 'upcoming' | 'active' | 'ended';

export function saleStatus(product: ProductSaleColumns, today: string): SaleStatus {
  if (product.sale_percent == null || !product.sale_starts_on) return 'none';
  if (product.sale_starts_on > today) return 'upcoming';
  if (product.sale_ends_on && product.sale_ends_on < today) return 'ended';
  return 'active';
}

/**
 * The section's fields → the reduction to store, null when the form carries
 * no section, or an error to show. An empty percentage removes the reduction.
 *
 * A first day is today or later, except the one a reduction still in force or
 * to come already has: its percentage or last day may change without moving
 * it. Otherwise a reduction dated back would read its reference in an older
 * month, when the price was higher, and announce more than it gives.
 */
export function parseSaleForm(
  form: { get(name: string): unknown },
  stored: ProductSaleColumns,
  today: string,
): { sale: StoredSale } | { error: string } | null {
  if (form.get(SALE_FORM_MARKER) == null) return null;
  const field = (name: string) => String(form.get(name) ?? '').trim();
  const rawPercent = field('sale_percent');
  if (rawPercent === '') return { sale: NO_SALE };

  const percent = /^\d+$/.test(rawPercent) ? Number(rawPercent) : Number.NaN;
  if (!Number.isInteger(percent) || percent < 1 || percent > SALE_PERCENT_MAX) {
    return { error: t('admin.products.sale.error.percent', { max: String(SALE_PERCENT_MAX) }) };
  }
  const startsOn = field('sale_starts_on');
  if (!isDay(startsOn)) return { error: t('admin.products.sale.error.start') };
  const endsOn = field('sale_ends_on');
  if (endsOn !== '' && !isDay(endsOn)) return { error: t('admin.products.sale.error.end') };
  if (endsOn !== '' && endsOn < startsOn) return { error: t('admin.products.sale.error.order') };

  const status = saleStatus(stored, today);
  const keepsItsStart = startsOn === stored.sale_starts_on && (status === 'active' || status === 'upcoming');
  if (startsOn < today && !keepsItsStart) return { error: t('admin.products.sale.error.past') };

  return { sale: { sale_percent: percent, sale_starts_on: startsOn, sale_ends_on: endsOn === '' ? null : endsOn } };
}
