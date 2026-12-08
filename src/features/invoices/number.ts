/**
 * An invoice's number (ADR 0036): a series per kind and per year of issue, a
 * rank in it from 1. `F-2027-000001`, `AV-2027-000001`.
 *
 * The year is the year of issue in the shop's time zone, the one the document
 * prints: an order paid on 31 December at 23:30 in Paris is invoiced in the
 * year it was paid there, whatever UTC says. The rank is allocated by SQL in
 * the batch that writes the paid order (issue.ts), never here: this module
 * only names the series and writes a number out.
 *
 * Outside production the prefix is `TEST-` before the shop's own: a staging
 * or a local run issues specimens, and never takes a number of the real
 * sequence.
 *
 * Pure, with no import.
 */

export type InvoiceKind = 'invoice' | 'credit_note';

/** The prefixes a shop starts with. Admin → Réglages → Facturation changes
 *  them until the first invoice is issued. */
export const DEFAULT_PREFIXES: Record<InvoiceKind, string> = { invoice: 'F', credit_note: 'AV' };

/** What a specimen's series starts with. */
export const SPECIMEN_PREFIX = 'TEST-';

/** Digits of a rank: a million documents a year before the number widens. */
export const RANK_DIGITS = 6;

/**
 * Whether a prefix may name a series: capitals, digits and hyphens, a letter
 * first, at most ten characters. `TEST-` is the specimens'.
 */
export function isValidPrefix(prefix: string): boolean {
  return /^[A-Z][A-Z0-9-]{0,9}$/.test(prefix) && !prefix.endsWith('-') && !prefix.startsWith(SPECIMEN_PREFIX);
}

/** A prefix as typed, in capitals and trimmed. */
export function normalizePrefix(raw: string): string {
  return raw.trim().toUpperCase();
}

/** The series a document of this prefix and year is numbered in. */
export function seriesFor(prefix: string, year: number, specimen: boolean): string {
  return `${specimen ? SPECIMEN_PREFIX : ''}${prefix}-${year}`;
}

/** A number written out: the series and the rank on six digits. */
export function formatNumber(series: string, seq: number): string {
  return `${series}-${String(seq).padStart(RANK_DIGITS, '0')}`;
}

/** The year of a 'YYYY-MM-DD' day of issue. */
export function issueYear(issueDate: string): number {
  return Number(issueDate.slice(0, 4));
}

/**
 * Whether a text has the shape of a number this module writes: what a route
 * accepts before it looks a document up. Six digits or more, since the rank
 * widens past a million.
 */
export function isDocumentNumber(value: string | undefined | null): value is string {
  return typeof value === 'string' && /^(TEST-)?[A-Z][A-Z0-9-]{0,9}-\d{4}-\d{6,}$/.test(value);
}
