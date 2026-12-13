import { describe, expect, it } from 'vitest';
import { ALCOHOL_BANNER_DEFAULT, ageConfirmedAt, ageRefused, alcoholBannerSrc, alcoholGate } from './alcohol';

describe('the alcohol gate (ticket #311)', () => {
  it('is open unless the build sells alcohol', () => {
    expect(alcoholGate({}).required).toBe(false);
    expect(alcoholGate({ alcohol: false }).required).toBe(false);
    expect(alcoholGate({ alcohol: true }).required).toBe(true);
  });

  it('refuses only a shop that sells alcohol, without the box', () => {
    const on = alcoholGate({ alcohol: true });
    const off = alcoholGate({});
    expect(ageRefused(on, false)).toBe(true);
    expect(ageRefused(on, true)).toBe(false);
    expect(ageRefused(off, false)).toBe(false);
  });

  it('keeps the moment, to the second, only when it was asked and given', () => {
    const now = new Date('2026-12-13T10:20:30.456Z');
    expect(ageConfirmedAt(alcoholGate({ alcohol: true }), true, now)).toBe('2026-12-13 10:20:30');
    expect(ageConfirmedAt(alcoholGate({ alcohol: true }), false, now)).toBeNull();
    expect(ageConfirmedAt(alcoholGate({}), true, now)).toBeNull();
  });

  it('serves the banner from the shop’s own files, never another site', () => {
    expect(alcoholBannerSrc({})).toBe(ALCOHOL_BANNER_DEFAULT);
    expect(alcoholBannerSrc({ alcoholBanner: '/legal/bandeau.svg' })).toBe('/legal/bandeau.svg');
    for (const elsewhere of ['https://exemple.fr/b.png', '//exemple.fr/b.png', 'legal/b.png', '/../b.png', '/a b.png']) {
      expect(alcoholBannerSrc({ alcoholBanner: elsewhere })).toBe(ALCOHOL_BANNER_DEFAULT);
    }
  });
});
