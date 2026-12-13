import { describe, expect, it } from 'vitest';
import {
  canonicalGiftCardCode,
  giftCardEndsOn,
  giftCardSpend,
  judgeGiftCard,
  maskGiftCardCode,
  vatBaseCents,
  type GiftCard,
} from './card';

const card = (over: Partial<GiftCard> = {}): GiftCard => ({
  id: 7,
  public_id: 'gft_0000000001',
  code: '7KQ2-M9XA-3PZT',
  order_id: 1,
  initial_cents: 5000,
  currency: 'eur',
  ends_on: '2027-12-13',
  active: 1,
  created_at: '2026-12-13 10:00:00',
  ...over,
});

describe('judgeGiftCard', () => {
  it('accepts a live card with a balance, and says what it can pay', () => {
    expect(judgeGiftCard(card(), { today: '2026-12-20', balanceCents: 2000 })).toEqual({
      ok: true,
      card: { id: 7, code: '7KQ2-M9XA-3PZT', balanceCents: 2000 },
    });
  });

  it('still pays on its last day, and refuses the day after', () => {
    expect(judgeGiftCard(card(), { today: '2027-12-13', balanceCents: 100 }).ok).toBe(true);
    const late = judgeGiftCard(card(), { today: '2027-12-14', balanceCents: 100 });
    expect(late).toMatchObject({ ok: false, reason: 'expired' });
  });

  it('refuses a card switched off, whatever its balance and dates', () => {
    expect(judgeGiftCard(card({ active: 0 }), { today: '2026-12-20', balanceCents: 5000 })).toMatchObject({
      ok: false,
      reason: 'off',
    });
  });

  it('refuses a card spent to nothing', () => {
    expect(judgeGiftCard(card(), { today: '2026-12-20', balanceCents: 0 })).toMatchObject({
      ok: false,
      reason: 'empty',
    });
  });

  it('never ends a card without a last day', () => {
    expect(judgeGiftCard(card({ ends_on: null }), { today: '2099-01-01', balanceCents: 1 }).ok).toBe(true);
  });

  it('words each refusal from the catalogue', () => {
    const judged = judgeGiftCard(card(), { today: '2026-12-20', balanceCents: 0 });
    expect(judged.ok ? '' : judged.message).toMatch(/solde/);
  });
});

describe('giftCardSpend', () => {
  it('pays the whole order, delivery included, when the balance covers it', () => {
    expect(giftCardSpend({ balanceCents: 5000, itemsCents: 3000, shippingCents: 600 })).toEqual({
      spendCents: 3600,
      dueCents: 0,
    });
  });

  it('pays the items and leaves the delivery to the payment when it cannot pay all', () => {
    expect(giftCardSpend({ balanceCents: 3300, itemsCents: 3000, shippingCents: 600 })).toEqual({
      spendCents: 3000,
      dueCents: 600,
    });
  });

  it('pays part of the items, the rest going to the payment', () => {
    expect(giftCardSpend({ balanceCents: 2000, itemsCents: 3000, shippingCents: 600 })).toEqual({
      spendCents: 2000,
      dueCents: 1600,
    });
  });

  it('pays an order exactly its balance', () => {
    expect(giftCardSpend({ balanceCents: 3600, itemsCents: 3000, shippingCents: 600 })).toEqual({
      spendCents: 3600,
      dueCents: 0,
    });
  });

  it('pays nothing of nothing, and never goes negative', () => {
    expect(giftCardSpend({ balanceCents: 5000, itemsCents: 0, shippingCents: 0 })).toEqual({
      spendCents: 0,
      dueCents: 0,
    });
    expect(giftCardSpend({ balanceCents: -10, itemsCents: 1000, shippingCents: 0 })).toEqual({
      spendCents: 0,
      dueCents: 1000,
    });
  });
});

describe('vatBaseCents', () => {
  it('takes the VAT on the full price of what a card paid for', () => {
    // 50 € of articles, 30 € by card, 20 € by the payment method.
    expect(vatBaseCents({ paidCents: 2000, giftCardCents: 3000, cardLinesCents: 0 })).toBe(5000);
  });

  it('leaves out the cards an order sells', () => {
    // A 50 € card and 30 € of articles, all paid by the method.
    expect(vatBaseCents({ paidCents: 8000, giftCardCents: 0, cardLinesCents: 5000 })).toBe(3000);
    expect(vatBaseCents({ paidCents: 5000, giftCardCents: 0, cardLinesCents: 5000 })).toBe(0);
  });

  it('is the paid total itself for an order without cards', () => {
    expect(vatBaseCents({ paidCents: 4321, giftCardCents: 0, cardLinesCents: 0 })).toBe(4321);
  });
});

describe('giftCardEndsOn', () => {
  it('ends a card a year after, the same day', () => {
    expect(giftCardEndsOn('2026-12-13', 12)).toBe('2027-12-13');
  });

  it('counts six months across a year', () => {
    expect(giftCardEndsOn('2026-08-31', 6)).toBe('2027-02-28');
  });

  it('takes the last day of a shorter month', () => {
    expect(giftCardEndsOn('2027-01-31', 1)).toBe('2027-02-28');
    expect(giftCardEndsOn('2028-01-31', 1)).toBe('2028-02-29');
    expect(giftCardEndsOn('2028-02-29', 12)).toBe('2029-02-28');
  });

  it('gives no end for zero months', () => {
    expect(giftCardEndsOn('2026-12-13', 0)).toBeNull();
  });
});

describe('canonicalGiftCardCode', () => {
  it('puts the dashes back, and reads the letters a code leaves out as digits', () => {
    expect(canonicalGiftCardCode('7KQ2M9XA3PZT')).toBe('7KQ2-M9XA-3PZT');
    expect(canonicalGiftCardCode('7KQ2-M9XA-3PZT')).toBe('7KQ2-M9XA-3PZT');
    expect(canonicalGiftCardCode('7KQ2M9XA3PZO')).toBe('7KQ2-M9XA-3PZ0');
    expect(canonicalGiftCardCode('IKQ2M9XA3PZL')).toBe('1KQ2-M9XA-3PZ1');
  });
  it('leaves alone what cannot be a card', () => {
    expect(canonicalGiftCardCode('NOEL10')).toBe('NOEL10');
    expect(canonicalGiftCardCode('7KQ2M9XA3PZTU')).toBe('7KQ2M9XA3PZTU');
  });
});
describe('maskGiftCardCode', () => {
  it('shows the last group alone', () => {
    expect(maskGiftCardCode('7KQ2-M9XA-3PZT')).toBe('…3PZT');
  });
});
