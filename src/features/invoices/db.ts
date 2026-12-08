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
