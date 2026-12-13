/**
 * A product's net quantity and the price per kilo or per litre it implies
 * (ticket #310).
 *
 * A prepacked product shows both, whatever the way it is sold: a 190 g jar at
 * 8,50 € also says « 44,74 €/kg ». The net quantity is what the merchant
 * typed, number and unit, shown as typed (« 75 cl », never « 0,75 l »); the
 * unit price is never typed: it is computed here, rounded once, so a card, a
 * page and a variant cannot disagree on it.
 *
 * The packed weight (migration 0030) is a different number: it prices
 * shipping, packaging included, and nothing shows it.
 *
 * Pure, and its twin in shopctl/src/catalog/contract.mjs (`parseNetQuantity`)
 * reads the catalogue's two columns by the same rule, pinned by a shared
 * corpus in test/scripts/catalog.test.mjs.
 */

import { formatMoney } from '../../money.ts';
import { formatNumber } from '../i18n/format.ts';
import { t } from '../i18n/index.ts';

/** The units a net quantity is given in: mass or volume, nothing else. */
export const NET_UNITS = ['g', 'kg', 'ml', 'cl', 'l'] as const;
export type NetUnit = (typeof NET_UNITS)[number];

/** What a unit price is given per. */
export type UnitPriceBase = 'kg' | 'l';

/** The largest net quantity accepted, in whatever unit: a typo, past that. */
export const NET_QUANTITY_MAX = 100_000;

/** Decimals a net quantity keeps: 0,125 kg, 0,75 l. */
const NET_QUANTITY_DECIMALS = 3;
const MILLI = 10 ** NET_QUANTITY_DECIMALS;

/** How many of a unit make the base its price is given per. */
const PER_BASE: Record<NetUnit, { base: UnitPriceBase; factor: number }> = {
  g: { base: 'kg', factor: 1000 },
  kg: { base: 'kg', factor: 1 },
  ml: { base: 'l', factor: 1000 },
  cl: { base: 'l', factor: 100 },
  l: { base: 'l', factor: 1 },
};

export interface NetQuantity {
  quantity: number;
  unit: NetUnit;
}

export type NetQuantityProblem = 'not_number' | 'not_positive' | 'precision' | 'over_limit' | 'unit';

export type NetQuantityParse =
  | { status: 'empty' }
  | { status: 'ok'; value: NetQuantity }
  | { status: 'error'; reason: NetQuantityProblem };

export function isNetUnit(value: unknown): value is NetUnit {
  return typeof value === 'string' && (NET_UNITS as readonly string[]).includes(value);
}

/**
 * Read a typed quantity and its unit. A blank quantity is no net quantity,
 * whatever the unit says (the select keeps its last choice). A quantity takes
 * a decimal comma or point, and spaces anywhere (« 1 000 »).
 */
export function parseNetQuantity(rawQuantity: string, rawUnit: string): NetQuantityParse {
  const typed = rawQuantity.replace(/[\s  ]/g, '').replace(',', '.');
  if (typed === '') return { status: 'empty' };
  if (!/^-?\d+(\.\d+)?$/.test(typed)) return { status: 'error', reason: 'not_number' };
  const quantity = Number(typed);
  if (!Number.isFinite(quantity)) return { status: 'error', reason: 'not_number' };
  if (quantity <= 0) return { status: 'error', reason: 'not_positive' };
  const decimals = typed.split('.')[1] ?? '';
  if (decimals.replace(/0+$/, '').length > NET_QUANTITY_DECIMALS) return { status: 'error', reason: 'precision' };
  if (quantity > NET_QUANTITY_MAX) return { status: 'error', reason: 'over_limit' };
  const unit = rawUnit.trim().toLowerCase();
  if (!isNetUnit(unit)) return { status: 'error', reason: 'unit' };
  return { status: 'ok', value: { quantity, unit } };
}

/**
 * The pair as a row stores it, read leniently: a half-written pair, a unit
 * outside the list or a quantity that is not positive is no net quantity, never
 * an exception on a public page.
 */
export function readNetQuantity(quantity: unknown, unit: unknown): NetQuantity | null {
  if (typeof quantity !== 'number' || !Number.isFinite(quantity) || quantity <= 0) return null;
  if (!isNetUnit(unit)) return null;
  return { quantity, unit };
}

/** A row's own net quantity, `net_quantity` and `net_unit`. */
export function rowNetQuantity(row: { net_quantity?: number | null; net_unit?: string | null }): NetQuantity | null {
  return readNetQuantity(row.net_quantity, row.net_unit);
}

/**
 * What a variant holds: its own pair, else its product's, as one: a variant
 * never takes its product's unit with its own number.
 */
export function variantNetQuantity(
  variant: { net_quantity?: number | null; net_unit?: string | null },
  product: { net_quantity?: number | null; net_unit?: string | null },
): NetQuantity | null {
  return rowNetQuantity(variant) ?? rowNetQuantity(product);
}

/**
 * The price per kilo or per litre, in the price's minor units, rounded once
 * (half up). Computed on thousandths of the quantity, as integers, so a
 * 0,75 l bottle at 15,00 € is 20,00 €/l exactly and not 19,999….
 */
export function unitPrice(priceCents: number, net: NetQuantity | null): { cents: number; base: UnitPriceBase } | null {
  if (!net || !Number.isSafeInteger(priceCents) || priceCents < 0) return null;
  const milli = Math.round(net.quantity * MILLI);
  if (milli <= 0) return null;
  const { base, factor } = PER_BASE[net.unit];
  return { cents: Math.round((priceCents * factor * MILLI) / milli), base };
}

/** A net quantity as the admin's field shows it: « 0,75 », with no unit. */
export function netQuantityFieldValue(net: NetQuantity | null): string {
  return net ? String(net.quantity).replace('.', ',') : '';
}

/** How a unit prints: the litre as « L », which no reader takes for a 1. */
const UNIT_SYMBOL: Record<NetUnit, string> = { g: 'g', kg: 'kg', ml: 'ml', cl: 'cl', l: 'L' };

/** « 190 g », « 0,75 L »: what a shopper reads, in the store's locale. */
export function netQuantityText(net: NetQuantity | null): string | null {
  if (!net) return null;
  return t('product.netQuantity', {
    quantite: formatNumber(net.quantity, { maximumFractionDigits: NET_QUANTITY_DECIMALS }),
    unite: UNIT_SYMBOL[net.unit],
  });
}

/** « 44,74 €/kg », or null without a net quantity. */
export function unitPriceText(priceCents: number, net: NetQuantity | null, currency: string): string | null {
  const price = unitPrice(priceCents, net);
  if (!price) return null;
  return t(price.base === 'kg' ? 'product.unitPrice.kg' : 'product.unitPrice.l', {
    prix: formatMoney(price.cents, currency),
  });
}

/**
 * The one value every purchasable unit agrees on, or null: a card cannot say
 * « 44,74 €/kg » for a jar whose 350 g pot is 40,00 €/kg (ticket #310).
 */
export function sharedText(values: readonly (string | null)[]): string | null {
  const first = values[0] ?? null;
  return first !== null && values.every((value) => value === first) ? first : null;
}

type PricedRow = { price_cents: number; net_quantity?: number | null; net_unit?: string | null };

/**
 * What a card, and a product page before a variant is chosen, says: the unit
 * price and the net quantity every purchasable unit agrees on. Without
 * variants that is the product; with them, each ACTIVE variant, its own pair
 * or its product's.
 */
export function sharedUnitTexts(
  product: PricedRow,
  variants: readonly PricedRow[],
  currency: string,
): { unitPrice: string | null; netQuantity: string | null } {
  const units =
    variants.length === 0
      ? [{ price: product.price_cents, net: rowNetQuantity(product) }]
      : variants.map((variant) => ({ price: variant.price_cents, net: variantNetQuantity(variant, product) }));
  return {
    unitPrice: sharedText(units.map((unit) => unitPriceText(unit.price, unit.net, currency))),
    netQuantity: sharedText(units.map((unit) => netQuantityText(unit.net))),
  };
}

/** The admin's sentence for a refused net quantity. */
export function netQuantityProblem(reason: NetQuantityProblem): string {
  switch (reason) {
    case 'not_positive':
      return t('admin.products.error.netQuantityNotPositive');
    case 'precision':
      return t('admin.products.error.netQuantityPrecision');
    case 'over_limit':
      return t('admin.products.error.netQuantityOverLimit', { max: formatNumber(NET_QUANTITY_MAX) });
    case 'unit':
      return t('admin.products.error.netUnit');
    default:
      return t('admin.products.error.netQuantityNotNumber');
  }
}
