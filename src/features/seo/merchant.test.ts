import { describe, expect, it } from 'vitest';
import {
  parseDayRange,
  parseMerchantForm,
  parseReturnPolicy,
  parseSameAs,
  serializeDayRange,
  serializeReturnPolicy,
} from './merchant';

const form = (fields: Partial<Parameters<typeof parseMerchantForm>[0]> = {}) =>
  parseMerchantForm({ sameAs: '', handlingMin: '', handlingMax: '', returnDays: '', returnFees: 'customer', ...fields });

describe('the merchant’s terms, as stored (ticket #279)', () => {
  it('reads back what it writes', () => {
    expect(parseDayRange(serializeDayRange({ min: 1, max: 3 }))).toEqual({ min: 1, max: 3 });
    expect(parseReturnPolicy(serializeReturnPolicy({ days: 30, fees: 'free' }))).toEqual({ days: 30, fees: 'free' });
  });

  it('says nothing for a row it cannot read', () => {
    for (const raw of [null, undefined, '', '3', '3,1', '1,3,5', 'a,b', '0,61']) {
      expect(parseDayRange(raw), String(raw)).toBeNull();
    }
    for (const raw of [null, '', '14', '13,customer', '366,free', '14,shop', '14,free,1']) {
      expect(parseReturnPolicy(raw), String(raw)).toBeNull();
    }
  });

  it('keeps https addresses only, each once, ten at most', () => {
    const lines = [
      'https://www.instagram.com/atelier',
      'http://example.com',
      'javascript:alert(1)',
      'https://www.instagram.com/atelier',
      ...Array.from({ length: 12 }, (_, i) => `https://example.com/${i}`),
    ];
    const urls = parseSameAs(lines.join('\n'));
    expect(urls[0]).toBe('https://www.instagram.com/atelier');
    expect(urls).toHaveLength(10);
    expect(urls.every((url) => url.startsWith('https://'))).toBe(true);
  });
});

describe('the form of Réglages → Référencement', () => {
  it('clears every setting left empty', () => {
    expect(form()).toEqual({ ok: true, value: { sameAs: [], handlingDays: null, returnPolicy: null } });
  });

  it('takes the three answers', () => {
    expect(
      form({
        sameAs: ' https://www.instagram.com/atelier \r\n\r\nhttps://www.etsy.com/shop/atelier',
        handlingMin: '1',
        handlingMax: '3',
        returnDays: '14',
        returnFees: 'free',
      }),
    ).toEqual({
      ok: true,
      value: {
        sameAs: ['https://www.instagram.com/atelier', 'https://www.etsy.com/shop/atelier'],
        handlingDays: { min: 1, max: 3 },
        returnPolicy: { days: 14, fees: 'free' },
      },
    });
  });

  it('reads one figure of the delay as an exact delay', () => {
    expect(form({ handlingMax: '2' })).toMatchObject({ value: { handlingDays: { min: 2, max: 2 } } });
  });

  it('refuses an address that is not one, rather than dropping it', () => {
    expect(form({ sameAs: 'instagram.com/atelier' })).toEqual({
      ok: false,
      error: 'admin.settings.seo.merchant.error.sameAs',
    });
  });

  it('refuses a delay that ends before it starts, and a window shorter than the law’s', () => {
    expect(form({ handlingMin: '5', handlingMax: '2' })).toMatchObject({ ok: false });
    expect(form({ handlingMin: '-1', handlingMax: '2' })).toMatchObject({ ok: false });
    expect(form({ returnDays: '7' })).toEqual({ ok: false, error: 'admin.settings.seo.merchant.error.returnDays' });
  });
});
