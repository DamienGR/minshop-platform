/**
 * The credit note of a refund, and the invoice that cancels one (ADR 0036).
 *
 * An issued invoice is never changed: a refund is answered by a credit note,
 * numbered in its own series (`AV-2027-000001`), which names the invoice it
 * corrects. A partial refund credits its amount, its VAT taken at the
 * invoice's rate; the refund that completes the order credits exactly what is
 * left, so the credit notes of an order refunded in full cancel its invoice to
 * the cent. A refund recorded by hand and reversed (a mistake, ADR of the
 * refunds ledger: `manual_reversal`) is answered by an invoice that cancels
 * that credit note, the same amounts the other way.
 *
 * Not in the refund's batch: a refund comes from four places (the admin's
 * Stripe refund, its manual entry, the provider's webhook, a manual sync),
 * and the ledger's batches stay what they were. Every one of them, and the
 * scheduled sweep, calls `issueRefundDocuments`, which walks the refunds past
 * a cursor (`sweep_cursors`, as the guest-access sweep does) and issues what
 * each one calls for. A refund issues at most one document: `refund_id` is
 * UNIQUE, so two passes racing write one, and the cursor moves on only past
 * what was examined.
 *
 * Takes the database as a parameter and imports no binding.
 */
import type { D1Database } from '@cloudflare/workers-types';
import { calendarDate } from '../i18n/format.ts';
import { t } from '../i18n/index.ts';
import type { InvoiceRow } from './db.ts';
import {
  documentDigest,
  netCents,
  parseDocument,
  serializeDocument,
  type DocumentLine,
  type InvoiceDocument,
} from './document.ts';
import { RANK_DIGITS, issueYear, seriesFor } from './number.ts';
import type { SellerIdentity } from './seller.ts';

/** What a refund's document is issued with, resolved by the caller (context.ts). */
export interface RefundDocumentContext {
  seller: SellerIdentity;
  tradeName: string | null;
  invoicePrefix: string;
  creditNotePrefix: string;
  specimen: boolean;
  timeZone: string;
}

/** The sweep's cursor: the last refund examined. */
export const REFUND_CURSOR = 'refund-documents';
/** Refunds examined per pass. */
export const REFUND_BATCH = 20;

/** What the invoice of an order has already been credited: credit notes less the invoices that cancel one. */
export interface Credited {
  totalCents: number;
  vatCents: number;
}

function base(
  source: InvoiceDocument,
  context: RefundDocumentContext,
  issuedAt: Date,
): Pick<InvoiceDocument, 'format' | 'specimen' | 'issuedAt' | 'issueDate' | 'currency' | 'seller' | 'tradeName' | 'buyer' | 'order' | 'exemption' | 'mentions' | 'nature'> {
  const tradeName = context.tradeName?.trim() || null;
  return {
    format: source.format,
    specimen: context.specimen || source.specimen,
    issuedAt: issuedAt.toISOString(),
    issueDate: calendarDate(issuedAt, context.timeZone),
    currency: source.currency,
    seller: context.seller,
    tradeName: tradeName && tradeName !== context.seller.name ? tradeName : null,
    buyer: source.buyer,
    order: source.order,
    exemption: source.exemption,
    mentions: source.mentions,
    nature: source.nature,
  };
}

/**
 * The credit note of a refund of `amountCents` against an invoice. The lines
 * of the invoice when the refund is the whole order at once; one line of the
 * amount otherwise, since a refund does not say which articles it pays back.
 */
export function buildCreditNote(input: {
  invoice: { document: InvoiceDocument; number: string; issueDate: string; vatCents: number; totalCents: number };
  credited: Credited;
  amountCents: number;
  issuedAt: Date;
  context: RefundDocumentContext;
}): InvoiceDocument {
  const { invoice, credited, amountCents } = input;
  const source = invoice.document;
  const rate = source.exemption ? null : source.totals.vatRateBps;
  const completes = credited.totalCents + amountCents >= invoice.totalCents;
  const vatCents = rate === null ? 0 : completes ? invoice.vatCents - credited.vatCents : amountCents - netCents(amountCents, rate);
  const whole = credited.totalCents === 0 && amountCents === invoice.totalCents;
  const line: DocumentLine = {
    designation: t('invoice.refundLine', { reference: source.order.reference }),
    quantity: 1,
    unitCents: amountCents,
    unitNetCents: amountCents - vatCents,
    totalCents: amountCents,
    nature: source.nature === 'services' ? 'service' : 'goods',
  };
  return {
    ...base(source, input.context, input.issuedAt),
    kind: 'credit_note',
    lines: whole ? source.lines : [line],
    shipping: whole ? source.shipping : null,
    discount: whole ? source.discount : null,
    totals: { totalCents: amountCents, netCents: amountCents - vatCents, vatCents, vatRateBps: rate },
    corrects: { number: invoice.number, issueDate: invoice.issueDate },
  };
}

/** The invoice that cancels a credit note recorded by mistake: its amounts, the other way. */
export function buildCancellingInvoice(input: {
  creditNote: { document: InvoiceDocument; number: string; issueDate: string };
  issuedAt: Date;
  context: RefundDocumentContext;
}): InvoiceDocument {
  const source = input.creditNote.document;
  const refundLine = t('invoice.refundLine', { reference: source.order.reference });
  return {
    ...base(source, input.context, input.issuedAt),
    kind: 'invoice',
    lines: source.lines.map((line) =>
      line.designation === refundLine
        ? { ...line, designation: t('invoice.refundCancelledLine', { reference: source.order.reference }) }
        : line,
    ),
    shipping: source.shipping,
    discount: source.discount,
    totals: source.totals,
    corrects: { number: input.creditNote.number, issueDate: input.creditNote.issueDate },
  };
}

interface RefundRow {
  id: number;
  order_id: number;
  kind: string;
  status: string;
  amount_cents: number;
  reverses_refund_id: number | null;
}

/** Writes a refund's document, once: guarded on the refund having succeeded, and on its own uniqueness. */
async function insertRefundDocument(
  db: D1Database,
  document: InvoiceDocument,
  prefix: string,
  refundId: number,
  correctsId: number,
): Promise<boolean> {
  const text = serializeDocument(document);
  const digest = await documentDigest(text);
  const series = seriesFor(prefix, issueYear(document.issueDate), document.specimen);
  const result = await db
    .prepare(
      `INSERT INTO invoices
         (kind, series, seq, number, order_id, refund_id, corrects_id, issued_at, issue_date, currency,
          total_cents, net_cents, vat_cents, vat_rate_bps, vat_exemption, specimen, document, digest)
       SELECT ?1, ?2, next.seq, ?2 || '-' || printf('%0${RANK_DIGITS}d', next.seq), r.order_id, r.id, ?3, ?4, ?5, ?6,
              ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14
         FROM refunds r,
              (SELECT MAX(COALESCE((SELECT MAX(seq) FROM invoices WHERE series = ?2), 0),
                          COALESCE((SELECT seq FROM invoice_floors WHERE series = ?2), 0)) + 1 AS seq) next
        WHERE r.id = ?15 AND r.status = 'succeeded'
       ON CONFLICT(refund_id) DO NOTHING`,
    )
    .bind(
      document.kind,
      series,
      correctsId,
      document.issuedAt,
      document.issueDate,
      document.currency,
      document.totals.totalCents,
      document.totals.netCents,
      document.totals.vatCents,
      document.exemption ? 0 : document.totals.vatRateBps,
      document.exemption,
      document.specimen ? 1 : 0,
      text,
      digest,
      refundId,
    )
    .run();
  return (result.meta?.changes ?? 0) > 0;
}

/** The document one refund calls for, issued. False when it calls for none, or already has it. */
export async function issueRefundDocument(
  db: D1Database,
  context: RefundDocumentContext,
  refund: RefundRow,
  now: Date = new Date(),
): Promise<boolean> {
  if (refund.status !== 'succeeded') return false;
  if (refund.kind === 'manual_reversal') {
    if (refund.reverses_refund_id == null) return false;
    const creditNote = await db
      .prepare("SELECT * FROM invoices WHERE refund_id = ? AND kind = 'credit_note'")
      .bind(refund.reverses_refund_id)
      .first<InvoiceRow>();
    const document = creditNote && parseDocument(creditNote.document);
    if (!creditNote || !document) return false;
    const cancelling = buildCancellingInvoice({
      creditNote: { document, number: creditNote.number, issueDate: creditNote.issue_date },
      issuedAt: now,
      context,
    });
    return insertRefundDocument(db, cancelling, context.invoicePrefix, refund.id, creditNote.id);
  }
  // Money that went back to the buyer: through the provider, or by hand.
  if (refund.amount_cents <= 0 || !['provider_sync', 'provider_api', 'manual_external'].includes(refund.kind)) return false;
  const invoice = await db
    .prepare("SELECT * FROM invoices WHERE order_id = ? AND kind = 'invoice' AND refund_id IS NULL ORDER BY id LIMIT 1")
    .bind(refund.order_id)
    .first<InvoiceRow>();
  const document = invoice && parseDocument(invoice.document);
  if (!invoice || !document) return false;
  const credited = await db
    .prepare(
      `SELECT COALESCE(SUM(CASE kind WHEN 'credit_note' THEN total_cents ELSE -total_cents END), 0) AS totalCents,
              COALESCE(SUM(CASE kind WHEN 'credit_note' THEN vat_cents ELSE -vat_cents END), 0) AS vatCents
         FROM invoices WHERE order_id = ? AND refund_id IS NOT NULL`,
    )
    .bind(refund.order_id)
    .first<Credited>();
  const creditNote = buildCreditNote({
    invoice: {
      document,
      number: invoice.number,
      issueDate: invoice.issue_date,
      vatCents: invoice.vat_cents,
      totalCents: invoice.total_cents,
    },
    credited: credited ?? { totalCents: 0, vatCents: 0 },
    amountCents: refund.amount_cents,
    issuedAt: now,
    context,
  });
  return insertRefundDocument(db, creditNote, context.creditNotePrefix, refund.id, invoice.id);
}

/**
 * Issue what the refunds recorded since the last pass call for, in the order
 * they were recorded. Returns how many documents were issued. Cheap when there
 * is nothing new: the refunds are read past the cursor, by their key.
 */
export async function issueRefundDocuments(
  db: D1Database,
  context: RefundDocumentContext,
  limit: number = REFUND_BATCH,
): Promise<number> {
  const cursor = await db
    .prepare('SELECT after_id FROM sweep_cursors WHERE name = ?')
    .bind(REFUND_CURSOR)
    .first<{ after_id: string }>();
  const after = Number(cursor?.after_id ?? 0) || 0;
  const { results } = await db
    .prepare(
      'SELECT id, order_id, kind, status, amount_cents, reverses_refund_id FROM refunds WHERE id > ? ORDER BY id LIMIT ?',
    )
    .bind(after, limit)
    .all<RefundRow>();
  let issued = 0;
  let last: number | null = null;
  for (const refund of results ?? []) {
    // A claim still pending is another batch's, in flight: come back to it.
    if (refund.status === 'pending') break;
    if (await issueRefundDocument(db, context, refund)) issued += 1;
    last = refund.id;
  }
  if (last !== null) {
    const id = String(last).padStart(12, '0');
    await db
      .prepare(
        `INSERT INTO sweep_cursors (name, after_at, after_id) VALUES (?1, '', ?2)
         ON CONFLICT(name) DO UPDATE SET after_id = excluded.after_id WHERE excluded.after_id > sweep_cursors.after_id`,
      )
      .bind(REFUND_CURSOR, id)
      .run();
  }
  return issued;
}
