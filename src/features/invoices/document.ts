/**
 * What an invoice says, frozen (ADR 0036).
 *
 * `buildInvoiceDocument` turns a paid order, as settlement holds it, into the
 * JSON a row of `invoices` keeps for good: the seller and the buyer as they
 * were, the lines, the shipping, the discount, the totals and the VAT, and the
 * legal mention in force on the day. Nothing is read anywhere else to render
 * it later — not today's settings, not the catalogue, not the order, which an
 * RGPD erasure anonymises. Its number is not in it: the batch allocates the
 * number (issue.ts), and the row keeps the two side by side.
 *
 * The totals are the ORDER's: TTC is what the buyer paid, the VAT is taken
 * once from it (ADR 0010), HT is the difference. A line's HT price is
 * indicative, rounded on its own, and the document says so: summed, the
 * lines can be a cent away from the total HT, while the invoice, the order,
 * the e-mail and the export all say the same totals.
 *
 * A line is designated by the product's name as it was sold, variant
 * included, never by what the buyer typed on it: what stays ten years in an
 * invoice must not be what an erasure has to be able to take back.
 *
 * Pure: settlement builds it, the tests pin it, the PDF draws it.
 */
import { calendarDate } from '../i18n/format.ts';
import { t } from '../i18n/index.ts';
import type { SellerIdentity } from './seller.ts';
import type { InvoiceKind } from './number.ts';

/** The version of this shape. A reader meets every version ever written. */
export const DOCUMENT_FORMAT = 1;

/** An address as an order snapshot holds it. */
export interface DocumentAddress {
  name: string | null;
  line1: string | null;
  line2: string | null;
  postal: string | null;
  city: string | null;
  country: string | null;
}

/** A gift card sold (ADR 0040) is a voucher: neither goods nor a service,
 *  and no VAT at the sale. */
export type LineNature = 'goods' | 'service' | 'voucher';

export interface DocumentLine {
  designation: string;
  quantity: number;
  /** Unit price TTC, as the order recorded it. */
  unitCents: number;
  /** Unit price HT, rounded on its own: indicative. */
  unitNetCents: number;
  /** Quantity × unit TTC. */
  totalCents: number;
  /** A deliverable file is a service; anything shipped or collected, goods. */
  nature: LineNature;
}

export interface InvoiceDocument {
  format: typeof DOCUMENT_FORMAT;
  kind: InvoiceKind;
  /** Outside production: printed « SPÉCIMEN — sans valeur ». */
  specimen: boolean;
  /** When it was issued, ISO 8601 UTC. */
  issuedAt: string;
  /** The day of issue in the shop's time zone, 'YYYY-MM-DD': the printed date. */
  issueDate: string;
  currency: string;
  seller: SellerIdentity;
  /** The shop's name, when it is not the seller's legal name. */
  tradeName: string | null;
  buyer: {
    name: string | null;
    email: string | null;
    /** The billing address, or the delivery address when none was given. */
    address: DocumentAddress | null;
    /** Where the parcel went, when it is not the billing address. */
    delivery: DocumentAddress | null;
  };
  order: {
    /** The order's public reference (`ord_…`). */
    reference: string;
    /** The rail that settled it ('stripe', 'bank_transfer'…). */
    paymentMethod: string | null;
    /** The day it was paid, which is the day of the sale. */
    paidOn: string;
  };
  lines: DocumentLine[];
  shipping: { label: string | null; totalCents: number; netCents: number } | null;
  discount: { code: string | null; totalCents: number; netCents: number } | null;
  /** What a gift card paid of the total (ADR 0040); absent from a document
   *  written before, which is read as none. */
  giftCard?: { totalCents: number } | null;
  totals: {
    /** What the buyer paid, TTC. */
    totalCents: number;
    netCents: number;
    vatCents: number;
    /** Null only under an exemption, where it is 0 by law and printed as such. */
    vatRateBps: number | null;
  };
  exemption: 'franchise' | null;
  /** The mentions printed under the totals, as they read on the day of issue. */
  mentions: string[];
  /** What was sold: goods, services, or both. */
  nature: 'goods' | 'services' | 'mixed';
  /** The invoice a credit note corrects. */
  corrects: { number: string; issueDate: string } | null;
}

export interface InvoiceInput {
  specimen: boolean;
  issuedAt: Date;
  timeZone: string;
  currency: string;
  seller: SellerIdentity;
  tradeName: string | null;
  email: string | null;
  billingAddress: DocumentAddress | null;
  shippingAddress: DocumentAddress | null;
  orderReference: string;
  paymentMethod: string | null;
  items: Array<{ name: string; priceCents: number; quantity: number; digital: boolean; giftCard?: boolean }>;
  shippingLabel: string | null;
  shippingCents: number;
  discountCode: string | null;
  discountCents: number;
  totalCents: number;
  /** What a gift card paid of `totalCents` (ADR 0040); 0 or absent for none. */
  giftCardCents?: number;
  vat: { rateBps: number | null; amountCents: number | null; exemption: 'franchise' | null };
  /** The exemption's mention as the catalog says it today, or null. */
  exemptionMention: string | null;
  /** The day and slot the buyer picked, as a sentence (ADR 0042), printed
   *  with the mentions; null or absent for an order without. */
  slotSentence?: string | null;
}

/** The HT part of a TTC amount, at a rate in basis points, rounded to the cent. */
export function netCents(totalCents: number, rateBps: number | null): number {
  if (!rateBps || rateBps <= 0) return totalCents;
  return Math.round((totalCents * 10_000) / (10_000 + rateBps));
}

/** An address snapshot reduced to what a document prints, or null when it holds no street. */
export function documentAddress(
  address: { name?: string | null; line1?: string | null; line2?: string | null; postal?: string | null; city?: string | null; country?: string | null } | null | undefined,
): DocumentAddress | null {
  if (!address) return null;
  const clean = (value: string | null | undefined) => {
    const text = (value ?? '').replace(/\s+/g, ' ').trim();
    return text || null;
  };
  const result: DocumentAddress = {
    name: clean(address.name),
    line1: clean(address.line1),
    line2: clean(address.line2),
    postal: clean(address.postal),
    city: clean(address.city),
    country: clean(address.country)?.toUpperCase() ?? null,
  };
  return result.line1 || result.city ? result : null;
}

function sameAddress(a: DocumentAddress | null, b: DocumentAddress | null): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Whether an order can be invoiced: its VAT is known. A shop that recorded
 * no rate and no exemption has no split to print, and an invoice that guessed
 * one would contradict the order.
 */
export function vatIsKnown(vat: { rateBps: number | null; exemption: string | null } | null): boolean {
  return !!vat && (vat.exemption === 'franchise' || (vat.rateBps != null && vat.rateBps > 0));
}

/** The document of a paid order's invoice. */
export function buildInvoiceDocument(input: InvoiceInput): InvoiceDocument {
  const exemption = input.vat.exemption === 'franchise' ? 'franchise' : null;
  const rate = exemption ? null : input.vat.rateBps;
  const vatCents = exemption ? 0 : (input.vat.amountCents ?? 0);
  const lines: DocumentLine[] = input.items.map((item) => ({
    designation: item.name.replace(/\s+/g, ' ').trim(),
    quantity: item.quantity,
    unitCents: item.priceCents,
    // A card sold carries no VAT: its net is its price.
    unitNetCents: item.giftCard ? item.priceCents : netCents(item.priceCents, rate),
    totalCents: item.priceCents * item.quantity,
    nature: item.giftCard ? 'voucher' : item.digital ? 'service' : 'goods',
  }));
  const vouchers = lines.some((line) => line.nature === 'voucher');
  const shipped = lines.some((line) => line.nature === 'goods') || input.shippingCents > 0;
  const served = lines.some((line) => line.nature === 'service');
  const billing = documentAddress(input.billingAddress);
  const delivery = documentAddress(input.shippingAddress);
  const address = billing ?? delivery;
  const issueDate = calendarDate(input.issuedAt, input.timeZone);
  const tradeName = input.tradeName?.trim() || null;
  return {
    format: DOCUMENT_FORMAT,
    kind: 'invoice',
    specimen: input.specimen,
    issuedAt: input.issuedAt.toISOString(),
    issueDate,
    currency: input.currency.toLowerCase(),
    seller: input.seller,
    tradeName: tradeName && tradeName !== input.seller.name ? tradeName : null,
    buyer: {
      name: address?.name ?? null,
      email: input.email,
      address,
      delivery: delivery && billing && !sameAddress(delivery, billing) ? delivery : null,
    },
    order: {
      reference: input.orderReference,
      paymentMethod: input.paymentMethod,
      paidOn: issueDate,
    },
    lines,
    shipping:
      input.shippingCents > 0 || input.shippingLabel
        ? { label: input.shippingLabel, totalCents: input.shippingCents, netCents: netCents(input.shippingCents, rate) }
        : null,
    discount:
      input.discountCents > 0
        ? { code: input.discountCode, totalCents: input.discountCents, netCents: netCents(input.discountCents, rate) }
        : null,
    ...((input.giftCardCents ?? 0) > 0 && { giftCard: { totalCents: input.giftCardCents! } }),
    totals: {
      totalCents: input.totalCents,
      netCents: input.totalCents - vatCents,
      vatCents,
      vatRateBps: rate,
    },
    exemption,
    mentions: [
      ...(exemption && input.exemptionMention ? [input.exemptionMention] : []),
      ...(input.slotSentence ? [input.slotSentence] : []),
      ...(vouchers ? [t('invoice.voucherMention')] : []),
    ],
    nature: shipped && served ? 'mixed' : served ? 'services' : 'goods',
    corrects: null,
  };
}

/** The text a row keeps, and that its digest covers. */
export function serializeDocument(document: InvoiceDocument): string {
  return JSON.stringify(document);
}

/** The SHA-256 of a document's text, in hexadecimal. Web Crypto: the Worker's and Node's. */
export async function documentDigest(text: string): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
  return [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** A stored document, or null when the text is not one this build reads. */
export function parseDocument(text: string): InvoiceDocument | null {
  try {
    const value = JSON.parse(text) as InvoiceDocument;
    return value && value.format === DOCUMENT_FORMAT ? value : null;
  } catch {
    return null;
  }
}
