import { describe, expect, it } from 'vitest';
import { journalCsv, JOURNAL_HEADER, type JournalRow } from './journal.ts';

const document = (kind: string, corrects: string | null) =>
  JSON.stringify({
    format: 1,
    kind,
    buyer: { name: 'Martin, Jean' },
    order: { reference: 'ord_7Hk2mPq9xY', paymentMethod: 'stripe' },
    corrects: corrects ? { number: corrects, issueDate: '2027-01-02' } : null,
  });

const row = (overrides: Partial<JournalRow>): JournalRow => ({
  number: 'F-2027-000001',
  kind: 'invoice',
  issue_date: '2027-01-02',
  currency: 'eur',
  total_cents: 5390,
  net_cents: 4492,
  vat_cents: 898,
  vat_rate_bps: 2000,
  vat_exemption: null,
  specimen: 0,
  document: document('invoice', null),
  digest: 'abc',
  ...overrides,
});

describe('journalCsv', () => {
  it('writes one line per document, credit notes negative, and quotes what must be', () => {
    const csv = journalCsv([
      row({}),
      row({ number: 'AV-2027-000001', kind: 'credit_note', total_cents: 1000, net_cents: 833, vat_cents: 167, document: document('credit_note', 'F-2027-000001') }),
    ]);
    const lines = csv.split('\r\n');
    expect(lines[0]).toBe(JOURNAL_HEADER.join(','));
    expect(lines[1]).toBe('F-2027-000001,invoice,2027-01-02,ord_7Hk2mPq9xY,"Martin, Jean",44.92,8.98,53.90,EUR,20,,,stripe,,abc');
    expect(lines[2]).toBe('AV-2027-000001,credit_note,2027-01-02,ord_7Hk2mPq9xY,"Martin, Jean",-8.33,-1.67,-10.00,EUR,20,,F-2027-000001,stripe,,abc');
    expect(csv.endsWith('\r\n')).toBe(true);
  });

  it('says the franchise, and marks a specimen', () => {
    const [, line] = journalCsv([row({ vat_cents: 0, net_cents: 5390, vat_rate_bps: 0, vat_exemption: 'franchise', specimen: 1 })]).split('\r\n');
    expect(line).toContain(',0,franchise,');
    expect(line).toContain(',yes,');
  });
});
