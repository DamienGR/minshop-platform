import { describe, expect, it } from 'vitest';
import { archivedRank, seriesEnds } from './floors';

describe('the archive read back after a restore', () => {
  it('reads a document’s series and rank from its key, and nothing from any other key', () => {
    expect(archivedRank('invoices/F-2027-000123.pdf')).toEqual({ series: 'F-2027', seq: 123 });
    expect(archivedRank('invoices/AV-2027-000004.json')).toEqual({ series: 'AV-2027', seq: 4 });
    expect(archivedRank('invoices/TEST-F-2027-000009.pdf')).toEqual({ series: 'TEST-F-2027', seq: 9 });
    expect(archivedRank('invoices/F-2027-000123.txt')).toBeNull();
    expect(archivedRank('invoices/notes.pdf')).toBeNull();
    expect(archivedRank('products/F-2027-000123.pdf')).toBeNull();
  });

  it('takes the highest rank of each series, a year apart or a kind apart', () => {
    const ends = seriesEnds([
      'invoices/F-2026-000040.pdf',
      'invoices/F-2027-000002.json',
      'invoices/F-2027-000011.pdf',
      'invoices/F-2027-000011.json',
      'invoices/F-2027-000009.pdf',
      'invoices/AV-2027-000001.pdf',
      'invoices/readme',
    ]);
    expect(Object.fromEntries(ends)).toEqual({ 'F-2026': 40, 'F-2027': 11, 'AV-2027': 1 });
  });
});
