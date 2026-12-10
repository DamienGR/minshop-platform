import { describe, expect, it } from 'vitest';
import { t } from '../i18n';
import { MAX_PHONE_VARIANTS, parseAmount, parseCount, parseMediaIds, parsePhoneProduct } from './form';

const MED = (n: number) => `med_${String(n).padStart(10, '0')}`;

function form(fields: [string, string][]): FormData {
  const data = new FormData();
  for (const [name, value] of fields) data.append(name, value);
  return data;
}

describe('parseAmount', () => {
  it('takes the decimal comma a French keyboard types', () => {
    expect(parseAmount('12,50')).toBe(12.5);
    expect(parseAmount('12.50')).toBe(12.5);
    expect(parseAmount('12')).toBe(12);
    expect(parseAmount('1 234,5')).toBe(1234.5);
    expect(parseAmount(' 0 ')).toBe(0);
  });

  it('refuses what is not an amount', () => {
    for (const raw of ['', '-3', '12,5,0', '1e3', 'douze', '12 €', null]) expect(parseAmount(raw), String(raw)).toBeNull();
  });
});

describe('parseCount', () => {
  it('reads a whole number, blank as zero', () => {
    expect(parseCount('7')).toBe(7);
    expect(parseCount('')).toBe(0);
    expect(parseCount(undefined)).toBe(0);
  });

  it('refuses a fraction or a negative', () => {
    for (const raw of ['1.5', '-1', 'deux']) expect(parseCount(raw)).toBeNull();
  });
});

describe('parseMediaIds', () => {
  it('keeps library IDs in order, once, and nothing else', () => {
    expect(parseMediaIds([MED(2), 'prod_0000000001', MED(1), MED(2), ''])).toEqual([MED(2), MED(1)]);
  });
});

describe('parsePhoneProduct', () => {
  it('reads a product without variants: name, price, stock, photos', () => {
    const parsed = parsePhoneProduct(
      form([['name', ' Bol émaillé '], ['price', '24,90'], ['stock', '3'], ['photo', MED(1)], ['photo', MED(2)]]),
      'eur',
    );
    expect(parsed).toEqual({
      data: {
        name: 'Bol émaillé',
        price_cents: 2490,
        currency: 'eur',
        stock: 3,
        variantLabel: null,
        variants: [],
        photos: [MED(1), MED(2)],
      },
    });
  });

  it('scales the price to the currency', () => {
    const parsed = parsePhoneProduct(form([['name', 'Tasse'], ['price', '1500'], ['stock', '1']]), 'jpy');
    expect('data' in parsed && parsed.data.price_cents).toBe(1500);
  });

  it('asks for a name, a price and a whole stock', () => {
    expect(parsePhoneProduct(form([['name', ' '], ['price', '1']]), 'eur')).toEqual({ error: t('admin.products.error.nameRequired') });
    expect(parsePhoneProduct(form([['name', 'Bol'], ['price', '']]), 'eur')).toEqual({ error: t('admin.products.error.price') });
    expect(parsePhoneProduct(form([['name', 'Bol'], ['price', '2'], ['stock', '1,5']]), 'eur')).toEqual({
      error: t('admin.products.error.stock'),
    });
  });

  it('reads the variants: blank rows skipped, a blank price is the product’s, each photo joins the gallery', () => {
    const parsed = parsePhoneProduct(
      form([
        ['name', 'Écharpe'],
        ['price', '30'],
        ['stock', '9'],
        ['has_variants', 'on'],
        ['variant_label', 'Couleur'],
        ['photo', MED(1)],
        ['v_label', 'Rouge'], ['v_stock', '2'], ['v_price', ''], ['v_photo', MED(2)],
        ['v_label', ''], ['v_stock', ''], ['v_price', ''], ['v_photo', ''],
        ['v_label', 'Bleu'], ['v_stock', ''], ['v_price', '32,5'], ['v_photo', MED(1)],
      ]),
      'eur',
    );
    expect(parsed).toEqual({
      data: {
        name: 'Écharpe',
        price_cents: 3000,
        currency: 'eur',
        // The variants carry the stock: the product's own is not sold.
        stock: 0,
        variantLabel: 'Couleur',
        variants: [
          { label: 'Rouge', price_cents: 3000, stock: 2, photo: MED(2) },
          { label: 'Bleu', price_cents: 3250, stock: 0, photo: MED(1) },
        ],
        photos: [MED(1), MED(2)],
      },
    });
  });

  it('points at the variant row that is wrong', () => {
    const base: [string, string][] = [['name', 'Écharpe'], ['price', '30'], ['has_variants', 'on'], ['variant_label', 'Couleur']];
    const row = (label: string, stock: string, price: string): [string, string][] => [
      ['v_label', label], ['v_stock', stock], ['v_price', price], ['v_photo', ''],
    ];
    expect(parsePhoneProduct(form([...base, ...row('Rouge', '1', ''), ...row('', '4', '')]), 'eur')).toEqual({
      error: t('admin.mobile.error.variantRowLabel', { numero: 2 }),
    });
    expect(parsePhoneProduct(form([...base, ...row('Rouge', 'deux', '')]), 'eur')).toEqual({
      error: t('admin.mobile.error.variantRowStock', { numero: 1 }),
    });
    expect(parsePhoneProduct(form([...base, ...row('Rouge', '1', '-2')]), 'eur')).toEqual({
      error: t('admin.mobile.error.variantRowPrice', { numero: 1 }),
    });
  });

  it('asks for the group’s name and at least one variant', () => {
    expect(parsePhoneProduct(form([['name', 'É'], ['price', '1'], ['has_variants', 'on'], ['v_label', 'Rouge']]), 'eur')).toEqual({
      error: t('admin.mobile.error.variantLabel'),
    });
    expect(parsePhoneProduct(form([['name', 'É'], ['price', '1'], ['has_variants', 'on'], ['variant_label', 'Couleur']]), 'eur')).toEqual({
      error: t('admin.mobile.error.variantNone'),
    });
  });

  it('leaves a long list of variants to the computer', () => {
    const fields: [string, string][] = [['name', 'É'], ['price', '1'], ['has_variants', 'on'], ['variant_label', 'Taille']];
    for (let n = 0; n <= MAX_PHONE_VARIANTS; n++) fields.push(['v_label', `T${n}`], ['v_stock', '1'], ['v_price', ''], ['v_photo', '']);
    expect(parsePhoneProduct(form(fields), 'eur')).toEqual({
      error: t('admin.mobile.error.tooManyVariants', { max: MAX_PHONE_VARIANTS }),
    });
  });
});
