import { describe, expect, it } from 'vitest';
import {
  NET_UNITS,
  netQuantityFieldValue,
  parseNetQuantity,
  readNetQuantity,
  unitPrice,
  variantNetQuantity,
} from './netQuantity';

describe('a typed net quantity', () => {
  it('is nothing when the quantity is blank, whatever the unit', () => {
    expect(parseNetQuantity('', 'g')).toEqual({ status: 'empty' });
    expect(parseNetQuantity('  ', '')).toEqual({ status: 'empty' });
  });

  it('takes a comma or a point, and spaces', () => {
    expect(parseNetQuantity('190', 'g')).toEqual({ status: 'ok', value: { quantity: 190, unit: 'g' } });
    expect(parseNetQuantity('0,75', 'l')).toEqual({ status: 'ok', value: { quantity: 0.75, unit: 'l' } });
    expect(parseNetQuantity('1.5', 'KG')).toEqual({ status: 'ok', value: { quantity: 1.5, unit: 'kg' } });
    expect(parseNetQuantity('1 000', 'ml')).toEqual({ status: 'ok', value: { quantity: 1000, unit: 'ml' } });
  });

  it('refuses what is not a positive number of a listed unit', () => {
    expect(parseNetQuantity('abc', 'g')).toEqual({ status: 'error', reason: 'not_number' });
    expect(parseNetQuantity('1,2,3', 'g')).toEqual({ status: 'error', reason: 'not_number' });
    expect(parseNetQuantity('0', 'g')).toEqual({ status: 'error', reason: 'not_positive' });
    expect(parseNetQuantity('-5', 'g')).toEqual({ status: 'error', reason: 'not_positive' });
    expect(parseNetQuantity('0,1255', 'kg')).toEqual({ status: 'error', reason: 'precision' });
    expect(parseNetQuantity('0,1250', 'kg')).toEqual({ status: 'ok', value: { quantity: 0.125, unit: 'kg' } });
    expect(parseNetQuantity('100001', 'g')).toEqual({ status: 'error', reason: 'over_limit' });
    expect(parseNetQuantity('190', '')).toEqual({ status: 'error', reason: 'unit' });
    expect(parseNetQuantity('2', 'pièce')).toEqual({ status: 'error', reason: 'unit' });
  });

  it('lists mass and volume only', () => {
    expect(NET_UNITS).toEqual(['g', 'kg', 'ml', 'cl', 'l']);
  });
});

describe('a stored net quantity', () => {
  it('is read leniently', () => {
    expect(readNetQuantity(190, 'g')).toEqual({ quantity: 190, unit: 'g' });
    expect(readNetQuantity(null, 'g')).toBeNull();
    expect(readNetQuantity(190, null)).toBeNull();
    expect(readNetQuantity(0, 'g')).toBeNull();
    expect(readNetQuantity(190, 'lb')).toBeNull();
  });

  it('passes from product to variant as a pair, never half', () => {
    const product = { net_quantity: 190, net_unit: 'g' };
    expect(variantNetQuantity({ net_quantity: 350, net_unit: 'g' }, product)).toEqual({ quantity: 350, unit: 'g' });
    expect(variantNetQuantity({ net_quantity: null, net_unit: null }, product)).toEqual({ quantity: 190, unit: 'g' });
    expect(variantNetQuantity({ net_quantity: 350, net_unit: null }, product)).toEqual({ quantity: 190, unit: 'g' });
    expect(variantNetQuantity({ net_quantity: null, net_unit: null }, { net_quantity: null, net_unit: null })).toBeNull();
  });

  it('fills the admin field as typed, with a comma', () => {
    expect(netQuantityFieldValue({ quantity: 0.75, unit: 'l' })).toBe('0,75');
    expect(netQuantityFieldValue({ quantity: 190, unit: 'g' })).toBe('190');
    expect(netQuantityFieldValue(null)).toBe('');
  });
});

describe('the unit price', () => {
  it('is the ticket’s jar: 190 g at 8,50 € is 44,74 €/kg', () => {
    expect(unitPrice(850, { quantity: 190, unit: 'g' })).toEqual({ cents: 4474, base: 'kg' });
    expect(unitPrice(1400, { quantity: 350, unit: 'g' })).toEqual({ cents: 4000, base: 'kg' });
  });

  it('is per kilo for a mass and per litre for a volume', () => {
    expect(unitPrice(1200, { quantity: 1.5, unit: 'kg' })).toEqual({ cents: 800, base: 'kg' });
    expect(unitPrice(1500, { quantity: 0.75, unit: 'l' })).toEqual({ cents: 2000, base: 'l' });
    expect(unitPrice(1500, { quantity: 75, unit: 'cl' })).toEqual({ cents: 2000, base: 'l' });
    expect(unitPrice(390, { quantity: 330, unit: 'ml' })).toEqual({ cents: 1182, base: 'l' });
  });

  it('rounds once, half up', () => {
    // 100 / 0.008 kg = 12 500 exactly; 1 / 0.003 kg = 333,33 → 333; 5 / 0.002 = 2 500.
    expect(unitPrice(100, { quantity: 8, unit: 'g' })).toEqual({ cents: 12500, base: 'kg' });
    expect(unitPrice(1, { quantity: 3, unit: 'g' })).toEqual({ cents: 333, base: 'kg' });
    // 1 / 0.4 kg = 2,5 → 3.
    expect(unitPrice(1, { quantity: 400, unit: 'g' })).toEqual({ cents: 3, base: 'kg' });
  });

  it('is nothing without a net quantity', () => {
    expect(unitPrice(850, null)).toBeNull();
    expect(unitPrice(850, { quantity: 0, unit: 'g' })).toBeNull();
    expect(unitPrice(Number.NaN, { quantity: 190, unit: 'g' })).toBeNull();
  });
});
