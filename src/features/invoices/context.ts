/**
 * Whether this shop issues invoices now, and with what (ADR 0036).
 *
 * Three conditions, read where they live: the module switched on for the shop
 * (`invoicing.enabled` in store.config.ts, which `config:validate` holds to
 * the manifest's `invoiceStrategy: invoice`), the seller's identity complete
 * in Admin → Réglages → Facturation, and a real rail — the demo never takes a
 * number. The environment decides the rest: anything but production issues
 * specimens, in their own `TEST-` series.
 *
 * After a restore, nothing is numbered before the archive has been read
 * (floors.ts): the first document to come runs that pass, and a pass that
 * fails issues nothing.
 *
 * The one module of the feature that reads bindings: settlement asks it for a
 * context and passes it to `recordPaidOrder`, which stays free of them.
 */
import { env } from 'cloudflare:workers';
import { getConfig } from '../../config';
import { getStoreSettings, type StoreSettings } from '../settings/db';
import { t } from '../i18n/index.ts';
import { sellerIsComplete } from './seller.ts';
import type { InvoicingContext } from './issue.ts';
import { issueRefundDocuments, type RefundDocumentContext } from './credit.ts';
import { logSafe } from '../observability/logSafe.ts';
import { getFileStorage } from '../storage';
import { floorsPending, reconcileFloors } from './floors.ts';

/** The module's state, as the admin shows it. */
export type InvoicingState = 'off' | 'incomplete' | 'in_service';

/** Off (not switched on for this shop), incomplete (no complete seller), or in service. */
export function invoicingState(settings: StoreSettings | null | undefined): InvoicingState {
  if (!getConfig().invoicing.enabled) return 'off';
  return sellerIsComplete(settings?.invoiceSeller ?? null) ? 'in_service' : 'incomplete';
}

/**
 * Whether the series may be numbered now: true unless a restore asked for the
 * archive to be read and that pass fails. Run by the documents themselves and
 * by the cron; a failure is logged and waits for the next.
 */
export async function floorsReady(): Promise<boolean> {
  try {
    if (!(await floorsPending(env.DB))) return true;
    const floors = await reconcileFloors(env.DB, getFileStorage());
    console.log(JSON.stringify({ event: 'invoice_floors_set', floors }));
    return true;
  } catch (err) {
    console.error('Invoice floors not read from the archive:', logSafe(err));
    return false;
  }
}

/** Whether a document issued here is a specimen: everywhere but production. */
export function issuesSpecimens(): boolean {
  return env.MINSHOP_ENV !== 'production';
}

/**
 * What settlement issues an invoice with, or null when it issues none: the
 * module off or incomplete, or the demo rail. Loads the settings when the
 * caller has none at hand.
 */
export async function invoicingContext(
  settings: StoreSettings | null | undefined,
  paymentMethod: string | null | undefined,
): Promise<InvoicingContext | null> {
  if (paymentMethod === 'demo' || !getConfig().invoicing.enabled) return null;
  const current = settings ?? (await getStoreSettings(env.DB));
  const seller = current.invoiceSeller;
  if (!sellerIsComplete(seller)) return null;
  if (!(await floorsReady())) return null;
  const config = getConfig();
  return {
    seller,
    tradeName: current.storeName ?? config.storeName,
    prefix: current.invoicePrefix,
    specimen: issuesSpecimens(),
    timeZone: current.timeZone ?? config.timeZone,
    exemptionMention: t('vat.exemption.franchise'),
  };
}

/**
 * What a refund's credit note is issued with, or null when the seller is not
 * complete. Not gated on the module's switch: an order invoiced before the
 * module was turned off still has its refunds credited.
 */
export async function refundDocumentContext(settings?: StoreSettings | null): Promise<RefundDocumentContext | null> {
  const current = settings ?? (await getStoreSettings(env.DB));
  const seller = current.invoiceSeller;
  if (!sellerIsComplete(seller)) return null;
  // Credit notes wait for the archive like invoices: the cursor stays put.
  if (!(await floorsReady())) return null;
  const config = getConfig();
  return {
    seller,
    tradeName: current.storeName ?? config.storeName,
    invoicePrefix: current.invoicePrefix,
    creditNotePrefix: current.creditNotePrefix,
    specimen: issuesSpecimens(),
    timeZone: current.timeZone ?? config.timeZone,
  };
}

/**
 * Issue the credit notes the refunds recorded since the last pass call for
 * (credit.ts). Called after every refund the shop records, and by the cron;
 * never the reason a refund fails: an error waits for the next pass.
 */
export async function issuePendingRefundDocuments(settings?: StoreSettings | null): Promise<void> {
  try {
    const context = await refundDocumentContext(settings);
    if (context) await issueRefundDocuments(env.DB, context);
  } catch (err) {
    console.error('Refund documents failed:', logSafe(err));
  }
}

