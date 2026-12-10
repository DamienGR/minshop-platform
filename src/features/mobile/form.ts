import { toMinorUnits } from '../../money.ts';
import { parsePublicId } from '../ids/publicId.ts';
import { t } from '../i18n/index.ts';

/**
 * The product the phone creates (ADR 0037, ticket #290): a name, a price and
 * a stock, or a choice (« Couleur ») and its variants, each with its label,
 * its stock, its price and its photo. Nothing else: the product is created
 * inactive, and its description, categories, weight and SEO are completed on
 * the computer.
 *
 * A phone's French keyboard types a decimal comma, so an amount takes « 12,50 »
 * as well as « 12.50 », and the spaces a pasted figure carries.
 *
 * Pure: the route resolves the photos, writes the rows, and answers.
 */

/** A product with more variants than this is one for the computer. */
export const MAX_PHONE_VARIANTS = 30;

/** More photos than a product page shows; the gallery is completed on the computer. */
export const MAX_PHONE_PHOTOS = 20;

export interface PhoneVariant {
  label: string;
  price_cents: number;
  stock: number;
  /** The `med_` of its photo, which joins the gallery; null = none. */
  photo: string | null;
}

export interface PhoneProduct {
  name: string;
  price_cents: number;
  currency: string;
  /** The product's own stock; 0 when its variants carry the stock. */
  stock: number;
  /** The choice's name (« Couleur »); null = a product without variants. */
  variantLabel: string | null;
  variants: PhoneVariant[];
  /** The gallery, in order — the first is the main photo: `med_` public IDs. */
  photos: string[];
}

/** An amount as typed on a phone: « 12 », « 12,5 », « 1 234,50 ». Null if it is not one. */
export function parseAmount(raw: unknown): number | null {
  if (typeof raw !== 'string') return null;
  const compact = raw.replace(/[\s  ]/g, '');
  if (!/^\d+(?:[.,]\d+)?$/.test(compact)) return null;
  const value = Number(compact.replace(',', '.'));
  return Number.isFinite(value) ? value : null;
}

/** A stock as typed: a whole number, zero or more; blank is zero. Null if it is not one. */
export function parseCount(raw: unknown): number | null {
  const text = typeof raw === 'string' ? raw.replace(/[\s  ]/g, '') : '';
  if (text === '') return 0;
  if (!/^\d+$/.test(text)) return null;
  const value = Number(text);
  return Number.isSafeInteger(value) ? value : null;
}

const text = (value: FormDataEntryValue | null | undefined): string =>
  typeof value === 'string' ? value.trim() : '';

/** `med_` IDs in the order given, each once; anything else is dropped. */
export function parseMediaIds(values: readonly FormDataEntryValue[]): string[] {
  const ids: string[] = [];
  for (const value of values) {
    const id = parsePublicId(value, 'media');
    if (id && !ids.includes(id)) ids.push(id);
  }
  return ids;
}

/**
 * The form of « Nouveau produit »:
 *
 *   name, price, stock                 the product
 *   has_variants                       present when the product has variants
 *   variant_label                      the choice's name (« Couleur »)
 *   v_label[], v_stock[], v_price[],
 *   v_photo[]                          one entry per variant row, aligned
 *   photo[]                            the photos taken, first = main photo
 *
 * A variant row left blank is skipped; a blank variant price is the
 * product's. A variant's photo joins the gallery even when it was not ticked
 * among the product's.
 */
export function parsePhoneProduct(
  form: FormData,
  currency: string,
): { data: PhoneProduct } | { error: string } {
  const name = text(form.get('name'));
  if (!name) return { error: t('admin.products.error.nameRequired') };

  const price = parseAmount(text(form.get('price')));
  if (price === null) return { error: t('admin.products.error.price') };
  const price_cents = toMinorUnits(price, currency);

  const photos = parseMediaIds(form.getAll('photo'));

  if (form.get('has_variants') === null) {
    const stock = parseCount(text(form.get('stock')));
    if (stock === null) return { error: t('admin.products.error.stock') };
    if (photos.length > MAX_PHONE_PHOTOS) {
      return { error: t('admin.mobile.error.tooManyPhotos', { max: MAX_PHONE_PHOTOS }) };
    }
    return { data: { name, price_cents, currency, stock, variantLabel: null, variants: [], photos } };
  }

  const variantLabel = text(form.get('variant_label'));
  if (!variantLabel) return { error: t('admin.mobile.error.variantLabel') };

  const all = (field: string) => form.getAll(field).map((value) => (typeof value === 'string' ? value.trim() : ''));
  const labels = all('v_label');
  const stocks = all('v_stock');
  const prices = all('v_price');
  const variantPhotos = all('v_photo');
  const variants: PhoneVariant[] = [];
  for (let i = 0; i < labels.length; i++) {
    const label = labels[i] ?? '';
    const row = i + 1;
    if (!label) {
      // A row the merchant started and left without its label is a question,
      // not a blank: its stock would be lost without a word.
      if (stocks[i] || prices[i]) return { error: t('admin.mobile.error.variantRowLabel', { numero: row }) };
      continue;
    }
    const stock = parseCount(stocks[i] ?? '');
    if (stock === null) return { error: t('admin.mobile.error.variantRowStock', { numero: row }) };
    let variantPrice = price_cents;
    if (prices[i]) {
      const amount = parseAmount(prices[i]);
      if (amount === null) return { error: t('admin.mobile.error.variantRowPrice', { numero: row }) };
      variantPrice = toMinorUnits(amount, currency);
    }
    const photo = parsePublicId(variantPhotos[i] ?? '', 'media');
    variants.push({ label, price_cents: variantPrice, stock, photo });
  }
  if (variants.length === 0) return { error: t('admin.mobile.error.variantNone') };
  if (variants.length > MAX_PHONE_VARIANTS) {
    return { error: t('admin.mobile.error.tooManyVariants', { max: MAX_PHONE_VARIANTS }) };
  }

  // A variant's photo is in the gallery, after the ones ticked for the product.
  for (const variant of variants) {
    if (variant.photo && !photos.includes(variant.photo)) photos.push(variant.photo);
  }
  if (photos.length > MAX_PHONE_PHOTOS) {
    return { error: t('admin.mobile.error.tooManyPhotos', { max: MAX_PHONE_PHOTOS }) };
  }
  return { data: { name, price_cents, currency, stock: 0, variantLabel, variants, photos } };
}
