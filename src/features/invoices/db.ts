/**
 * Reading the invoices a shop has issued (ADR 0036). Writing is issue.ts, in
 * the settlement batch; nothing here changes a row — the triggers of
 * migration 0068 would refuse it anyway.
 *
 * Takes the database as a parameter, like the other feature modules.
 */
import type { D1Database } from '@cloudflare/workers-types';
import type { InvoiceKind } from './number.ts';

/** A row of `invoices`, as stored. */
export interface InvoiceRow {
  id: number;
  kind: InvoiceKind;
  series: string;
  seq: number;
  number: string;
  order_id: number;
  refund_id: number | null;
  corrects_id: number | null;
  issued_at: string;
  issue_date: string;
  currency: string;
  total_cents: number;
  net_cents: number;
  vat_cents: number;
  vat_rate_bps: number | null;
  vat_exemption: string | null;
  specimen: number;
  document: string;
  digest: string;
  archived_at: string | null;
  created_at: string;
}

/**
 * Whether the shop has issued a real invoice or credit note. The prefixes are
 * fixed from then on: a series renamed in the middle of a year would leave two
 * sequences where the law asks for one.
 */
export async function hasIssuedDocuments(db: D1Database): Promise<boolean> {
  const row = await db.prepare('SELECT 1 AS found FROM invoices WHERE specimen = 0 LIMIT 1').first<{ found: number }>();
  return !!row;
}

/** An order's invoices and credit notes, in the order of their numbers. */
export async function listOrderInvoices(db: D1Database, orderId: number): Promise<InvoiceRow[]> {
  const { results } = await db
    .prepare('SELECT * FROM invoices WHERE order_id = ? ORDER BY id')
    .bind(orderId)
    .all<InvoiceRow>();
  return results ?? [];
}

/** What a list shows of a document, without its text. */
export interface InvoiceSummary {
  id: number;
  kind: InvoiceKind;
  number: string;
  order_id: number;
  issue_date: string;
  total_cents: number;
  vat_cents: number;
  currency: string;
  specimen: number;
}

const SUMMARY = 'id, kind, number, order_id, issue_date, total_cents, vat_cents, currency, specimen';

/** An order's documents as its pages list them: no document text. */
export async function listOrderDocuments(db: D1Database, orderId: number): Promise<InvoiceSummary[]> {
  const { results } = await db
    .prepare(`SELECT ${SUMMARY} FROM invoices WHERE order_id = ? ORDER BY id`)
    .bind(orderId)
    .all<InvoiceSummary>();
  return results ?? [];
}

/** One of an order's documents by its number, or null: what the buyer's link reaches. */
export async function getOrderDocument(db: D1Database, orderId: number, number: string): Promise<InvoiceRow | null> {
  return (
    (await db
      .prepare('SELECT * FROM invoices WHERE order_id = ? AND number = ?')
      .bind(orderId, number)
      .first<InvoiceRow>()) ?? null
  );
}

/** A document by its number, or null: what the admin's link reaches. */
export async function getDocumentByNumber(db: D1Database, number: string): Promise<InvoiceRow | null> {
  return (await db.prepare('SELECT * FROM invoices WHERE number = ?').bind(number).first<InvoiceRow>()) ?? null;
}

/** A row of Admin → Factures: the summary, the order's reference, the buyer's name. */
export interface InvoiceListing extends InvoiceSummary {
  order_public_id: string | null;
  document: string;
}

/**
 * A page of Admin → Factures, newest first, from before the id given: a
 * keyset, so the hundredth page reads fifty rows and not five thousand.
 * One row more than asked tells the page there is a next one.
 */
export async function listDocumentsPage(
  db: D1Database,
  before: number | null,
  limit: number,
): Promise<InvoiceListing[]> {
  const { results } = await db
    .prepare(
      `SELECT ${SUMMARY.split(', ').map((column) => `i.${column}`).join(', ')}, i.document, o.public_id AS order_public_id
         FROM invoices i JOIN orders o ON o.id = i.order_id
        WHERE i.id < ?
        ORDER BY i.id DESC
        LIMIT ?`,
    )
    .bind(before ?? Number.MAX_SAFE_INTEGER, limit + 1)
    .all<InvoiceListing>();
  return results ?? [];
}
