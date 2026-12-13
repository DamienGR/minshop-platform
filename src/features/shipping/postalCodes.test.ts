import { describe, expect, it } from 'vitest';
import {
  POSTAL_CODES_MAX,
  normalizePostalCode,
  parsePostalCodeList,
  postalCodeMatches,
  postalCodesText,
  validPostalCodes,
} from './postalCodes';

describe('postal codes of a local rate (ticket #317)', () => {
  it('compares codes without their spaces, dashes or case', () => {
    expect(normalizePostalCode(' 46 100 ')).toBe('46100');
    expect(normalizePostalCode('sw1a 1aa')).toBe('SW1A1AA');
    expect(normalizePostalCode('1234-567')).toBe('1234567');
  });

  it('matches an address whose code starts with a listed prefix', () => {
    const codes = ['46', '12700'];
    expect(postalCodeMatches(codes, '46100')).toBe(true);
    expect(postalCodeMatches(codes, '46 000')).toBe(true);
    expect(postalCodeMatches(codes, '12700')).toBe(true);
    expect(postalCodeMatches(codes, '12000')).toBe(false);
    expect(postalCodeMatches(codes, '31000')).toBe(false);
    // A prefix is the start of the code, never a part of it.
    expect(postalCodeMatches(codes, '14600')).toBe(false);
  });

  it('never matches an address without a code', () => {
    expect(postalCodeMatches(['46'], undefined)).toBe(false);
    expect(postalCodeMatches(['46'], null)).toBe(false);
    expect(postalCodeMatches(['46'], '')).toBe(false);
    expect(postalCodeMatches(['46'], ' - ')).toBe(false);
  });

  it('reads the admin field: commas, semicolons or lines, duplicates dropped, order kept', () => {
    expect(parsePostalCodeList('46, 12700;12700\n 46 \r\n82')).toEqual({ codes: ['46', '12700', '82'] });
    expect(parsePostalCodeList('sw1a1aa, 46100,, ;')).toEqual({ codes: ['SW1A1AA', '46100'] });
    expect(parsePostalCodeList('  ')).toEqual({ codes: [] });
    expect(parsePostalCodeList('sw1a')).toEqual({ codes: ['SW1A'] });
  });

  it('refuses a token that is no code, and too many codes', () => {
    expect(parsePostalCodeList('46, Figeac!')).toEqual({ error: 'code', code: 'Figeac!' });
    expect(parsePostalCodeList('46, 12345678901')).toEqual({ error: 'code', code: '12345678901' });
    // A space or a dash is refused, never dropped: neither guess is safe.
    expect(parsePostalCodeList('46100 46200')).toEqual({ error: 'code', code: '46100 46200' });
    expect(parsePostalCodeList('46, 12 700')).toEqual({ error: 'code', code: '12 700' });
    expect(parsePostalCodeList('46100-46200')).toEqual({ error: 'code', code: '46100-46200' });
    const many = Array.from({ length: POSTAL_CODES_MAX + 1 }, (_, i) => String(10000 + i)).join(',');
    expect(parsePostalCodeList(many)).toEqual({ error: 'count' });
  });

  it('judges a stored list, and writes it back for the field', () => {
    expect(validPostalCodes(['46', '12700'])).toBe(true);
    expect(validPostalCodes([])).toBe(false);
    expect(validPostalCodes(['46 100'])).toBe(false);
    expect(validPostalCodes([46])).toBe(false);
    expect(validPostalCodes('46')).toBe(false);
    expect(postalCodesText(['46', '12700'])).toBe('46, 12700');
    expect(postalCodesText(null)).toBe('');
  });
});
