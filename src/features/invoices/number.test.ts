import { describe, expect, it } from 'vitest';
import { formatNumber, isDocumentNumber, isValidPrefix, issueYear, normalizePrefix, seriesFor } from './number';

describe('an invoice’s number', () => {
  it('names a series per prefix and year, and a specimen’s apart', () => {
    expect(seriesFor('F', 2027, false)).toBe('F-2027');
    expect(seriesFor('AV', 2027, false)).toBe('AV-2027');
    expect(seriesFor('F', 2027, true)).toBe('TEST-F-2027');
  });

  it('writes the rank on six digits, as the issuing statement does', () => {
    expect(formatNumber('F-2027', 1)).toBe('F-2027-000001');
    expect(formatNumber('F-2027', 123456)).toBe('F-2027-123456');
  });

  it('reads the year off the day of issue', () => {
    expect(issueYear('2027-01-01')).toBe(2027);
  });

  it('takes a prefix of capitals, digits and hyphens, never the specimens’', () => {
    expect(isValidPrefix('F')).toBe(true);
    expect(isValidPrefix('FA-WEB')).toBe(true);
    expect(isValidPrefix(normalizePrefix(' fac '))).toBe(true);
    expect(isValidPrefix('f')).toBe(false);
    expect(isValidPrefix('1F')).toBe(false);
    expect(isValidPrefix('F-')).toBe(false);
    expect(isValidPrefix('F 2')).toBe(false);
    expect(isValidPrefix('TEST-F')).toBe(false);
    expect(isValidPrefix('ABCDEFGHIJK')).toBe(false);
  });
});

describe('isDocumentNumber', () => {
  it('takes the numbers the module writes, and nothing else', () => {
    expect(isDocumentNumber(formatNumber(seriesFor('F', 2026, false), 1))).toBe(true);
    expect(isDocumentNumber(formatNumber(seriesFor('AV', 2026, true), 12))).toBe(true);
    expect(isDocumentNumber('F-2026-1234567')).toBe(true);
    for (const bad of ['', 'F-2026-00001', 'f-2026-000001', '../F-2026-000001', 'F-2026-000001.pdf', null, undefined]) {
      expect(isDocumentNumber(bad)).toBe(false);
    }
  });
});

