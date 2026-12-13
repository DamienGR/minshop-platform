import { describe, expect, it } from 'vitest';
import {
  activeSalePercent,
  parsePriceHistory,
  priceAnnouncement,
  referencePriceCents,
  saleChangesTonight,
  salePriceCents,
  shiftDay,
  soldPrice,
  type PriceHistory,
} from './sale';

const PARIS = { today: '2026-12-20', timeZone: 'Europe/Paris' };
const onSale = (overrides = {}) => ({ sale_percent: 20, sale_starts_on: '2026-12-20', sale_ends_on: null, ...overrides });
const history = (prices: PriceHistory['prices'], sales: PriceHistory['sales'] = []): PriceHistory => ({ prices, sales });

describe('the reduction in force (ticket #316)', () => {
  it('runs from its first day to its last, both included', () => {
    const product = onSale({ sale_ends_on: '2026-12-31' });
    expect(activeSalePercent(product, '2026-12-19')).toBeNull();
    expect(activeSalePercent(product, '2026-12-20')).toBe(20);
    expect(activeSalePercent(product, '2026-12-31')).toBe(20);
    expect(activeSalePercent(product, '2027-01-01')).toBeNull();
    expect(activeSalePercent(onSale(), '2030-01-01')).toBe(20);
  });

  it('takes a row the form would refuse as no reduction', () => {
    for (const bad of [{ sale_percent: null }, { sale_percent: 0 }, { sale_percent: 91 }, { sale_percent: 12.5 }, { sale_starts_on: null }, { sale_starts_on: '20/12/2026' }]) {
      expect(activeSalePercent(onSale(bad), '2026-12-25')).toBeNull();
    }
  });

  it('takes the percentage off to the cent', () => {
    expect(salePriceCents(3500, 20)).toBe(2800);
    expect(salePriceCents(2990, 30)).toBe(2093);
    expect(salePriceCents(999, 15)).toBe(849);
    expect(salePriceCents(3500, null)).toBe(3500);
  });

  it('counts days in the calendar, across months and years', () => {
    expect(shiftDay('2026-12-20', -30)).toBe('2026-11-20');
    expect(shiftDay('2027-01-05', -30)).toBe('2026-12-06');
    expect(shiftDay('2026-12-31', 1)).toBe('2027-01-01');
  });
});

describe('the reference price, the lowest of the 30 days before', () => {
  it('announces « 35 € » and −20 % for 40 €, then 35 € for 10 days, then 28 € (the ticket’s case)', () => {
    const prices = history([
      { variantId: null, cents: 4000, since: '2026-09-01 10:00:00' },
      { variantId: null, cents: 3500, since: '2026-12-10 09:00:00' },
    ]);
    expect(referencePriceCents(prices, null, '2026-12-20', 'Europe/Paris')).toBe(3500);
    expect(soldPrice(onSale(), 3500, null, prices, PARIS)).toEqual({
      cents: 2800,
      announcement: { compareAtCents: 3500, discountPercent: 20 },
    });
  });

  it('keeps the price in force when the window opened, and forgets what came before', () => {
    const prices = history([
      { variantId: null, cents: 2000, since: '2026-06-01 10:00:00' },
      { variantId: null, cents: 4000, since: '2026-10-01 10:00:00' },
    ]);
    // 20 € was last practised in October: out of the window.
    expect(referencePriceCents(prices, null, '2026-12-20', 'Europe/Paris')).toBe(4000);
  });

  it('reads a row’s day in the shop’s calendar', () => {
    // 23:30 UTC on 19 November is 20 November in Paris. The window opens on
    // the 20th at midnight, Paris time, when 30 € was still charged for half
    // an hour: it counts. In UTC the 40 € was already in force.
    const prices = history([
      { variantId: null, cents: 3000, since: '2026-11-01 10:00:00' },
      { variantId: null, cents: 4000, since: '2026-11-19 23:30:00' },
    ]);
    expect(referencePriceCents(prices, null, '2026-12-20', 'Europe/Paris')).toBe(3000);
    expect(referencePriceCents(prices, null, '2026-12-20', 'UTC')).toBe(4000);
  });

  it('counts an earlier reduction practised in the window', () => {
    const prices = history(
      [{ variantId: null, cents: 4000, since: '2026-09-01 10:00:00' }],
      [{ percent: 25, startsOn: '2026-11-25', endsOn: '2026-12-05' }],
    );
    // 30 € were charged in early December: a new 20 % (32 €) is no reduction.
    expect(referencePriceCents(prices, null, '2026-12-20', 'Europe/Paris')).toBe(3000);
    expect(soldPrice(onSale(), 4000, null, prices, PARIS)).toEqual({ cents: 3200, announcement: null });
  });

  it('keeps the reference of a running reduction whose percentage changes', () => {
    const prices = history(
      [{ variantId: null, cents: 4000, since: '2026-09-01 10:00:00' }],
      // The same reduction at 10 %, from the same first day, until today.
      [{ percent: 10, startsOn: '2026-12-20', endsOn: '2026-12-23' }],
    );
    expect(referencePriceCents(prices, null, '2026-12-20', 'Europe/Paris')).toBe(4000);
  });

  it('reads each variant’s own history', () => {
    const prices = history([
      { variantId: null, cents: 9900, since: '2026-09-01 10:00:00' },
      { variantId: 7, cents: 4000, since: '2026-09-01 10:00:00' },
      { variantId: 8, cents: 5000, since: '2026-09-01 10:00:00' },
      { variantId: 8, cents: 4500, since: '2026-12-15 10:00:00' },
    ]);
    expect(referencePriceCents(prices, 7, '2026-12-20', 'Europe/Paris')).toBe(4000);
    expect(referencePriceCents(prices, 8, '2026-12-20', 'Europe/Paris')).toBe(4500);
  });

  it('announces nothing for a price never charged before the reduction', () => {
    const created = history([{ variantId: null, cents: 4000, since: '2026-12-20 08:00:00' }]);
    expect(referencePriceCents(created, null, '2026-12-20', 'Europe/Paris')).toBeNull();
    expect(soldPrice(onSale(), 4000, null, created, PARIS)).toEqual({ cents: 3200, announcement: null });
  });

  it('never overstates the percentage, and says nothing under one', () => {
    expect(priceAnnouncement(2800, 3500)).toEqual({ compareAtCents: 3500, discountPercent: 20 });
    expect(priceAnnouncement(2999, 4500)).toEqual({ compareAtCents: 4500, discountPercent: 33 });
    expect(priceAnnouncement(3480, 3500)).toBeNull();
    expect(priceAnnouncement(3500, 3500)).toBeNull();
    expect(priceAnnouncement(2800, null)).toBeNull();
  });

  it('charges the reduced price without its history, and announces nothing', () => {
    expect(soldPrice(onSale(), 3500, null, null, PARIS)).toEqual({ cents: 2800, announcement: null });
    expect(soldPrice(onSale({ sale_starts_on: '2026-12-21' }), 3500, null, null, PARIS)).toEqual({ cents: 3500, announcement: null });
  });
});

describe('the edges of a reduction', () => {
  it('says when a price changes at the next midnight', () => {
    expect(saleChangesTonight(onSale({ sale_starts_on: '2026-12-21' }), '2026-12-20')).toBe(true);
    expect(saleChangesTonight(onSale({ sale_ends_on: '2026-12-20' }), '2026-12-20')).toBe(true);
    expect(saleChangesTonight(onSale({ sale_ends_on: '2026-12-31' }), '2026-12-20')).toBe(false);
    expect(saleChangesTonight({ sale_percent: null, sale_starts_on: null, sale_ends_on: null }, '2026-12-20')).toBe(false);
  });

  it('decodes the history column, and nothing from a broken one', () => {
    expect(parsePriceHistory('{"p":[[null,4000,"2026-09-01 10:00:00"],[7,3500,"2026-12-10 09:00:00"]],"s":[[25,"2026-11-25","2026-12-05"]]}')).toEqual({
      prices: [
        { variantId: null, cents: 4000, since: '2026-09-01 10:00:00' },
        { variantId: 7, cents: 3500, since: '2026-12-10 09:00:00' },
      ],
      sales: [{ percent: 25, startsOn: '2026-11-25', endsOn: '2026-12-05' }],
    });
    expect(parsePriceHistory(null)).toBeNull();
    expect(parsePriceHistory('{')).toBeNull();
  });
});
