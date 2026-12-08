/**
 * Issuing an invoice in the batch that records a paid order (ADR 0036).
 *
 * `recordPaidOrder` builds the document (document.ts) from what settlement
 * holds, and adds the statement below to its batch: the order and its invoice
 * are written together or not at all, and the invoice is never the reason a
 * payment is not recorded — a shop whose module is off, or whose seller is
 * incomplete, passes no context and records the order alone.
 *
 * The rank is allocated INSIDE the statement, the series' highest plus one:
 * a D1 batch is one transaction, run alone, so two settlements cannot read the
 * same highest rank, and UNIQUE (series, seq) would refuse the second if they
 * could. A series restored from an older backup continues past the rank it
 * had reached, which `invoice_floors` keeps (migration 0068). The statement
 * is guarded on this settlement's claim of the order,
 * like every other one of the batch: a redelivered webhook issues nothing.
 *
 * Takes the database as a parameter and imports no binding, like orders/db.ts.
 */
import type { D1Database, D1PreparedStatement } from '@cloudflare/workers-types';
import type { SellerIdentity } from './seller.ts';
import { RANK_DIGITS, issueYear, seriesFor } from './number.ts';
import type { InvoiceDocument } from './document.ts';

/**
 * What settlement needs to issue an invoice, resolved by the caller from the
 * configuration, the settings and the environment (context.ts). Absent, the
 * order is recorded without one.
 */
export interface InvoicingContext {
  seller: SellerIdentity;
  /** The shop's name, printed beside the legal name when it differs. */
  tradeName: string | null;
  /** The invoices' prefix (`F`). */
  prefix: string;
  /** True outside production: `TEST-` series, « SPÉCIMEN » on the page. */
  specimen: boolean;
  /** The shop's time zone: the day and the year of issue are read in it. */
  timeZone: string;
  /** The franchise's mention as the catalog words it today. */
  exemptionMention: string | null;
}

/** The statement that writes an order's invoice, guarded on this settlement's claim. */
export function issueInvoiceStatement(
  db: D1Database,
  invoice: { document: InvoiceDocument; text: string; digest: string; prefix: string },
  claim: { providerSessionId: string; settlementToken: string },
): D1PreparedStatement {
  const { document } = invoice;
  const series = seriesFor(invoice.prefix, issueYear(document.issueDate), document.specimen);
  return db
    .prepare(
      `INSERT INTO invoices
         (kind, series, seq, number, order_id, issued_at, issue_date, currency,
          total_cents, net_cents, vat_cents, vat_rate_bps, vat_exemption, specimen, document, digest)
       SELECT 'invoice', ?1, next.seq, ?1 || '-' || printf('%0${RANK_DIGITS}d', next.seq), o.id, ?2, ?3, ?4,
              ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12
         FROM orders o,
              (SELECT MAX(COALESCE((SELECT MAX(seq) FROM invoices WHERE series = ?1), 0),
                          COALESCE((SELECT seq FROM invoice_floors WHERE series = ?1), 0)) + 1 AS seq) next
        WHERE o.provider_session_id = ?13 AND o.settlement_token = ?14`,
    )
    .bind(
      series,
      document.issuedAt,
      document.issueDate,
      document.currency,
      document.totals.totalCents,
      document.totals.netCents,
      document.totals.vatCents,
      document.exemption ? 0 : document.totals.vatRateBps,
      document.exemption,
      document.specimen ? 1 : 0,
      invoice.text,
      invoice.digest,
      claim.providerSessionId,
      claim.settlementToken,
    );
}
