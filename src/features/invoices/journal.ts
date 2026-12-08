/**
 * The sales journal: every invoice and credit note of a year, in the order of
 * their numbers, as a CSV the accountant imports (ADR 0036).
 *
 * One line per document, its figures signed: a credit note counts against
 * the sales, so its amounts are negative, and an invoice that cancels a credit
 * note is positive again. Summed, a year's lines are its sales net of refunds.
 * The figures are the rows', which are the frozen documents': nothing is
 * recomputed from the order.
 *
 * The column names are identifiers, in English like every export of the core;
 * a new column goes last, so a sheet that reads the others by position keeps
 * reading them.
 *
 * Pure apart from `listJournal`, which takes the database as a parameter.
 */
import type { D1Database } from '@cloudflare/workers-types';
import { currencyDecimals, toMajorUnits } from '../../money.ts';
import type { InvoiceRow } from './db.ts';
import { parseDocument } from './document.ts';

export const JOURNAL_HEADER = [
  'Number',
  'Kind',
  'Issue date',
  'Order',
  'Buyer',
  'Net',
  'VAT',
  'Total',
  'Currency',
  'VAT rate',
  'VAT exemption',
  'Corrects',
  'Payment method',
  'Specimen',
  'Digest',
] as const;

export type JournalRow = Pick<
  InvoiceRow,
  | 'number'
  | 'kind'
  | 'issue_date'
  | 'currency'
  | 'total_cents'
  | 'net_cents'
  | 'vat_cents'
  | 'vat_rate_bps'
  | 'vat_exemption'
  | 'specimen'
  | 'document'
  | 'digest'
>;

/** A year's documents, in the order of their series and ranks. */
export async function listJournal(db: D1Database, year: number): Promise<JournalRow[]> {
  const { results } = await db
    .prepare(
      `SELECT number, kind, issue_date, currency, total_cents, net_cents, vat_cents, vat_rate_bps, vat_exemption,
              specimen, document, digest
         FROM invoices
        WHERE issue_date >= ? AND issue_date < ?
        ORDER BY series, seq`,
    )
    .bind(`${year}-01-01`, `${year + 1}-01-01`)
    .all<JournalRow>();
  return results ?? [];
}

/** A field quoted when it must be: a comma, a quote, a line break. */
function field(value: unknown): string {
  const text = value == null ? '' : String(value);
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function amount(cents: number, currency: string, sign: number): string {
  return toMajorUnits(sign * cents, currency).toFixed(currencyDecimals(currency));
}

/** The journal as CSV text, CRLF-terminated like the orders export. */
export function journalCsv(rows: JournalRow[]): string {
  const lines = rows.map((row) => {
    const document = parseDocument(row.document);
    const sign = row.kind === 'credit_note' ? -1 : 1;
    return [
      row.number,
      row.kind,
      row.issue_date,
      document?.order.reference ?? '',
      document?.buyer.name ?? '',
      amount(row.net_cents, row.currency, sign),
      amount(row.vat_cents, row.currency, sign),
      amount(row.total_cents, row.currency, sign),
      row.currency.toUpperCase(),
      row.vat_exemption ? '0' : row.vat_rate_bps == null ? '' : `${row.vat_rate_bps / 100}`,
      row.vat_exemption ?? '',
      document?.corrects?.number ?? '',
      document?.order.paymentMethod ?? '',
      row.specimen ? 'yes' : '',
      row.digest,
    ];
  });
  return [[...JOURNAL_HEADER], ...lines].map((line) => line.map(field).join(',')).join('\r\n') + '\r\n';
}
