import { describe, expect, it } from 'vitest';
import { NO_SALE, parseSaleForm, saleStatus, SALE_FORM_MARKER, type StoredSale } from './saleForm';

const TODAY = '2026-03-10';

const form = (fields: Record<string, string>) => {
  const data = new FormData();
  data.set(SALE_FORM_MARKER, '1');
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
};

const stored = (sale: Partial<StoredSale> = {}): StoredSale => ({ ...NO_SALE, ...sale });

describe('saleStatus', () => {
  it('reads none, upcoming, active and ended from the days, both ends included', () => {
    expect(saleStatus(stored(), TODAY)).toBe('none');
    expect(saleStatus(stored({ sale_percent: 20, sale_starts_on: '2026-03-11' }), TODAY)).toBe('upcoming');
    expect(saleStatus(stored({ sale_percent: 20, sale_starts_on: TODAY, sale_ends_on: TODAY }), TODAY)).toBe('active');
    expect(saleStatus(stored({ sale_percent: 20, sale_starts_on: '2026-03-01' }), TODAY)).toBe('active');
    expect(saleStatus(stored({ sale_percent: 20, sale_starts_on: '2026-03-01', sale_ends_on: '2026-03-09' }), TODAY)).toBe(
      'ended',
    );
  });
});

describe('parseSaleForm (ticket #316)', () => {
  it('leaves the reduction alone when the form has no section', () => {
    expect(parseSaleForm(new FormData(), stored(), TODAY)).toBeNull();
  });

  it('removes it when the percentage is empty', () => {
    const current = stored({ sale_percent: 20, sale_starts_on: '2026-03-01' });
    expect(parseSaleForm(form({ sale_percent: '', sale_starts_on: '2026-03-01' }), current, TODAY)).toEqual({ sale: NO_SALE });
  });

  it('stores a whole percentage from 1 to 90 with its days', () => {
    expect(parseSaleForm(form({ sale_percent: '20', sale_starts_on: TODAY, sale_ends_on: '2026-03-31' }), stored(), TODAY)).toEqual({
      sale: { sale_percent: 20, sale_starts_on: TODAY, sale_ends_on: '2026-03-31' },
    });
    expect(parseSaleForm(form({ sale_percent: '90', sale_starts_on: '2026-04-01' }), stored(), TODAY)).toEqual({
      sale: { sale_percent: 90, sale_starts_on: '2026-04-01', sale_ends_on: null },
    });
  });

  it('refuses a percentage outside 1 to 90 or not whole', () => {
    for (const value of ['0', '91', '12.5', '-5', 'vingt']) {
      expect(parseSaleForm(form({ sale_percent: value, sale_starts_on: TODAY }), stored(), TODAY)).toHaveProperty('error');
    }
  });

  it('asks for a real first day, and a last day that does not precede it', () => {
    expect(parseSaleForm(form({ sale_percent: '20', sale_starts_on: '' }), stored(), TODAY)).toHaveProperty('error');
    expect(parseSaleForm(form({ sale_percent: '20', sale_starts_on: '2026-02-30' }), stored(), TODAY)).toHaveProperty('error');
    expect(parseSaleForm(form({ sale_percent: '20', sale_starts_on: TODAY, sale_ends_on: '2026-13-01' }), stored(), TODAY)).toHaveProperty(
      'error',
    );
    expect(parseSaleForm(form({ sale_percent: '20', sale_starts_on: '2026-03-20', sale_ends_on: '2026-03-19' }), stored(), TODAY)).toHaveProperty(
      'error',
    );
  });

  it('refuses a new reduction dated back, whose reference would be read in an older month', () => {
    expect(parseSaleForm(form({ sale_percent: '20', sale_starts_on: '2026-03-09' }), stored(), TODAY)).toHaveProperty('error');
    // An ended one does not lend its first day to the next.
    const ended = stored({ sale_percent: 20, sale_starts_on: '2026-02-01', sale_ends_on: '2026-02-10' });
    expect(parseSaleForm(form({ sale_percent: '20', sale_starts_on: '2026-02-01', sale_ends_on: '2026-03-31' }), ended, TODAY)).toHaveProperty(
      'error',
    );
  });

  it('lets a reduction in force change its percentage or last day without moving its first', () => {
    const active = stored({ sale_percent: 20, sale_starts_on: '2026-03-01', sale_ends_on: '2026-03-15' });
    expect(parseSaleForm(form({ sale_percent: '30', sale_starts_on: '2026-03-01', sale_ends_on: '2026-03-12' }), active, TODAY)).toEqual({
      sale: { sale_percent: 30, sale_starts_on: '2026-03-01', sale_ends_on: '2026-03-12' },
    });
    // Moving it back is a new first day: refused.
    expect(parseSaleForm(form({ sale_percent: '30', sale_starts_on: '2026-02-20' }), active, TODAY)).toHaveProperty('error');
  });
});
