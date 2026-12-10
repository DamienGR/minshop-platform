import { describe, expect, it } from 'vitest';
import { MAX_STOCK_ADJUSTMENT, parseStockAdjustment } from './stockAdjust';

describe('parseStockAdjustment', () => {
  it('reads a difference as a phone types it', () => {
    expect(parseStockAdjustment('+5')).toBe(5);
    expect(parseStockAdjustment('5')).toBe(5);
    expect(parseStockAdjustment('-1')).toBe(-1);
    // The minus sign a French keyboard offers, and a dash typed for one.
    expect(parseStockAdjustment('−1')).toBe(-1);
    expect(parseStockAdjustment('– 3')).toBe(-3);
    expect(parseStockAdjustment(' + 12 ')).toBe(12);
  });

  it('refuses zero, a fraction, and anything that is not a whole number', () => {
    for (const raw of ['0', '+0', '-0', '1.5', '2,5', '', ' ', 'cinq', '5+', '--1', '1e3', null, undefined, 3]) {
      expect(parseStockAdjustment(raw), String(raw)).toBeNull();
    }
  });

  it('refuses a figure past any stock, a typo that added zeros', () => {
    expect(parseStockAdjustment(String(MAX_STOCK_ADJUSTMENT))).toBe(MAX_STOCK_ADJUSTMENT);
    expect(parseStockAdjustment(String(MAX_STOCK_ADJUSTMENT + 1))).toBeNull();
    expect(parseStockAdjustment('-9999999')).toBeNull();
  });
});
