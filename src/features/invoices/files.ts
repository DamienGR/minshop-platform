/**
 * An issued document as a file: the PDF the buyer receives and downloads, the
 * copy kept in R2 (ADR 0036).
 *
 * Every PDF is drawn from the row's frozen document, never from the order:
 * the e-mail, the order page, the admin and the archive serve the same bytes.
 *
 * The archive puts two objects under `invoices/` in the private FILES bucket —
 * the PDF, and the JSON the row keeps with its digest, so the archive alone
 * proves what was issued — then dates the row's `archived_at`, the one column
 * migration 0068 lets change, once. The scheduled sweep (src/worker.ts) works
 * through the rows still undated, a few at a time; a file already there is
 * never written again, because a locked bucket refuses an overwrite.
 *
 * Takes the database and the storage as parameters, like the other features.
 */
import type { D1Database } from '@cloudflare/workers-types';
import type { EmailAttachment } from '../email/provider';
import type { StorageProvider } from '../storage/provider';
import type { InvoiceRow } from './db.ts';
import { parseDocument } from './document.ts';
import { renderInvoicePdf } from './pdf/render.ts';

/** Rows archived per sweep: the cron runs every five minutes. */
export const ARCHIVE_BATCH = 10;

/** The name a buyer saves the file under. */
export function invoiceFileName(row: Pick<InvoiceRow, 'kind' | 'number'>): string {
  return `${row.kind === 'credit_note' ? 'avoir' : 'facture'}-${row.number}.pdf`;
}

/** The PDF of an issued row, or null when its document is not one this build reads. */
export function invoiceRowPdf(row: Pick<InvoiceRow, 'document' | 'number'>): Uint8Array<ArrayBuffer> | null {
  const document = parseDocument(row.document);
  return document ? renderInvoicePdf(document, row.number) : null;
}

/**
 * The download of an issued document: an attachment under its file name,
 * never cached (it names a buyer), or null when its document is unreadable.
 */
export function invoicePdfResponse(row: Pick<InvoiceRow, 'kind' | 'number' | 'document'>): Response | null {
  const pdf = invoiceRowPdf(row);
  if (!pdf) return null;
  return new Response(pdf, {
    headers: {
      'content-type': 'application/pdf',
      'content-disposition': `attachment; filename="${invoiceFileName(row)}"`,
      'cache-control': 'private, no-store',
      'referrer-policy': 'no-referrer',
      'x-content-type-options': 'nosniff',
    },
  });
}

/** Where the archive keeps a document. */
export function archiveKeys(number: string): { pdf: string; json: string } {
  return { pdf: `invoices/${number}.pdf`, json: `invoices/${number}.json` };
}

/** An order's invoice as an e-mail attachment, or null when it has none. */
export async function orderInvoiceAttachment(
  db: D1Database,
  orderId: number,
): Promise<{ number: string; attachment: EmailAttachment } | null> {
  const row = await db
    .prepare("SELECT kind, number, document FROM invoices WHERE order_id = ? AND kind = 'invoice' ORDER BY id LIMIT 1")
    .bind(orderId)
    .first<Pick<InvoiceRow, 'kind' | 'number' | 'document'>>();
  if (!row) return null;
  const content = invoiceRowPdf(row);
  if (!content) return null;
  return { number: row.number, attachment: { filename: invoiceFileName(row), contentType: 'application/pdf', content } };
}

/**
 * The credit note of an order's latest refund, as an e-mail attachment, or
 * null when that refund has none (yet): the refund notice goes without it, and
 * the note stays on the order page. Read after the refund documents are issued
 * (features/invoices/context.ts), which is why the callers issue them first.
 */
export async function refundCreditNoteAttachment(
  db: D1Database,
  orderId: number,
): Promise<{ number: string; attachment: EmailAttachment } | null> {
  const row = await db
    .prepare(
      `SELECT kind, number, document FROM invoices
        WHERE kind = 'credit_note'
          AND refund_id = (SELECT MAX(id) FROM refunds WHERE order_id = ? AND status = 'succeeded')`,
    )
    .bind(orderId)
    .first<Pick<InvoiceRow, 'kind' | 'number' | 'document'>>();
  if (!row) return null;
  const content = invoiceRowPdf(row);
  if (!content) return null;
  return { number: row.number, attachment: { filename: invoiceFileName(row), contentType: 'application/pdf', content } };
}

async function putOnce(storage: StorageProvider, key: string, data: Uint8Array, contentType: string): Promise<void> {
  const existing = await storage.get(key);
  if (existing) {
    await existing.body.cancel();
    return;
  }
  await storage.put(key, data.slice().buffer, contentType);
}

/** Copy one document to the archive and date its row. False when its document is unreadable. */
export async function archiveInvoice(db: D1Database, storage: StorageProvider, row: InvoiceRow): Promise<boolean> {
  const pdf = invoiceRowPdf(row);
  if (!pdf) return false;
  const keys = archiveKeys(row.number);
  const record = JSON.stringify({
    number: row.number,
    kind: row.kind,
    issued_at: row.issued_at,
    digest: row.digest,
    document: row.document,
  });
  await putOnce(storage, keys.json, new TextEncoder().encode(record), 'application/json');
  await putOnce(storage, keys.pdf, pdf, 'application/pdf');
  await db
    .prepare("UPDATE invoices SET archived_at = datetime('now') WHERE id = ? AND archived_at IS NULL")
    .bind(row.id)
    .run();
  return true;
}

/** Archive the oldest documents not archived yet. Returns how many were. */
export async function archivePendingInvoices(
  db: D1Database,
  storage: StorageProvider,
  limit: number = ARCHIVE_BATCH,
): Promise<number> {
  const { results } = await db
    .prepare('SELECT * FROM invoices WHERE archived_at IS NULL ORDER BY id LIMIT ?')
    .bind(limit)
    .all<InvoiceRow>();
  let archived = 0;
  for (const row of results ?? []) {
    if (await archiveInvoice(db, storage, row)) archived += 1;
  }
  return archived;
}
