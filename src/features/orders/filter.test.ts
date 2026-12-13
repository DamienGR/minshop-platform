import { describe, it, expect } from 'vitest';
import {
  parseOrderFilters,
  orderFilterClause,
  hasOrderFilters,
  orderFilterParams,
  ORDER_STATUS_OPTIONS,
  ORDER_METHOD_OPTIONS,
} from './filter';

const parse = (qs: string) => parseOrderFilters(new URLSearchParams(qs));
/** The shop's day the slot filter is read from. */
const TODAY = '2026-12-15';

describe('parseOrderFilters', () => {
  it('reads each supported filter', () => {
    const f = parse('status=refunded&fulfillment=fulfilled&method=lightning&review=1');
    expect(f).toEqual({
      status: 'refunded',
      fulfillment: 'fulfilled',
      method: 'lightning',
      review: true,
      slot: null,
    });
  });

  it('drops values that are not on the whitelist', () => {
    const f = parse('status=bogus&fulfillment=maybe&method=paypal&review=yes');
    expect(f).toEqual({ status: null, fulfillment: null, method: null, review: false, slot: null });
  });

  it('is empty with no params', () => {
    expect(hasOrderFilters(parse(''))).toBe(false);
    expect(hasOrderFilters(parse('status=paid'))).toBe(true);
  });

  it('labels the options in French, keeping the values as query codes', () => {
    // The label is what the Admin shows; the value is what the URL carries, so
    // translating one must never touch the other.
    expect(ORDER_STATUS_OPTIONS).toEqual([
      { value: 'paid', label: 'Payée' },
      { value: 'partially_refunded', label: 'Partiellement remboursée' },
      { value: 'refunded', label: 'Remboursée' },
      { value: 'pending', label: 'En attente' },
    ]);
    expect(ORDER_METHOD_OPTIONS.map((o) => o.value)).toEqual([
      'stripe',
      'lightning',
      'opennode',
      'bank_transfer',
      'demo',
      'gift_card',
    ]);
    expect(ORDER_METHOD_OPTIONS.find((o) => o.value === 'stripe')?.label).toBe('Carte (Stripe)');
  });
});

describe('orderFilterClause', () => {
  it('reads the slot filter from the shop\u2019s day (ADR 0042)', () => {
    expect(orderFilterClause(parse('slot=today'), TODAY)).toEqual({ where: 'WHERE fulfillment_date = ?', params: ['2026-12-15'] });
    expect(orderFilterClause(parse('slot=tomorrow'), TODAY)).toEqual({ where: 'WHERE fulfillment_date = ?', params: ['2026-12-16'] });
    expect(orderFilterClause(parse('slot=upcoming'), TODAY)).toEqual({ where: 'WHERE fulfillment_date >= ?', params: ['2026-12-15'] });
    expect(parse('slot=yesterday').slot).toBeNull();
    expect(orderFilterParams(parse('slot=tomorrow')).slot).toBe('tomorrow');
  });

  it('builds no clause when nothing is filtered', () => {
    expect(orderFilterClause(parse(''), TODAY)).toEqual({ where: '', params: [] });
  });

  it('never interpolates a caller value into SQL', () => {
    // The injection attempt is rejected by the whitelist outright, so it can
    // reach neither the clause nor the bound params.
    const f = parse("status=' OR 1=1--&method=' OR 1=1--");
    const { where, params } = orderFilterClause(f, TODAY);
    expect(where).toBe('');
    expect(params).toEqual([]);
  });

  it('binds every value it does accept', () => {
    const { where, params } = orderFilterClause(parse('fulfillment=fulfilled&method=demo'), TODAY);
    expect(where).toBe('WHERE fulfillment_status = ? AND payment_method = ?');
    expect(params).toEqual(['fulfilled', 'demo']);
  });

  it('derives partial refunds from the amounts, not orders.status', () => {
    // status only stores pending/paid/refunded, so a partial refund is not
    // representable there at all.
    const { where } = orderFilterClause(parse('status=partially_refunded'), TODAY);
    expect(where).toBe('WHERE (refunded_cents > 0 AND refunded_cents < amount_total_cents)');
  });

  it('does not count a zero-total order as fully refunded', () => {
    const { where } = orderFilterClause(parse('status=refunded'), TODAY);
    // Without the > 0 guard, a $0 order satisfies refunded >= total.
    expect(where).toContain('refunded_cents > 0');
  });

  it('treats a legacy NULL payment_method as Stripe', () => {
    // The column postdates those orders, which were card-only — a Stripe filter
    // that ignored them would hide real card orders.
    const { where, params } = orderFilterClause(parse('method=stripe'), TODAY);
    expect(where).toBe('WHERE (payment_method = ? OR payment_method IS NULL)');
    expect(params).toEqual(['stripe']);
  });

  it('combines filters with AND', () => {
    const { where, params } = orderFilterClause(parse('status=paid&fulfillment=unfulfilled'), TODAY);
    expect(where).toBe("WHERE (status = 'paid' AND refunded_cents = 0) AND fulfillment_status = ?");
    expect(params).toEqual(['unfulfilled']);
  });

  it('round-trips through query params', () => {
    const f = parse('status=paid&method=demo&review=1');
    expect(orderFilterParams(f)).toEqual({
      status: 'paid',
      fulfillment: undefined,
      method: 'demo',
      review: '1',
    });
  });
});
