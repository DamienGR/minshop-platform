import { describe, expect, it } from 'vitest';
import { buildInvoiceDocument, type InvoiceInput } from './document.ts';
import { buildCancellingInvoice, buildCreditNote, type RefundDocumentContext } from './credit.ts';
import type { SellerIdentity } from './seller.ts';

const SELLER: SellerIdentity = {
  name: 'Camille Martin',
  legalForm: 'EI',
  capital: null,
  address: { line1: '12 rue des Lilas', line2: null, postal: '35000', city: 'Rennes', country: 'FR' },
  siren: '123456782',
  registration: 'RNE',
  vatNumber: null,
};

const CONTEXT: RefundDocumentContext = {
  seller: SELLER,
  tradeName: 'L’Atelier',
  invoicePrefix: 'F',
  creditNotePrefix: 'AV',
  specimen: false,
  timeZone: 'Europe/Paris',
};

function invoice(overrides: Partial<InvoiceInput> = {}) {
  const document = buildInvoiceDocument({
    specimen: false,
    issuedAt: new Date('2026-12-08T14:30:00Z'),
    timeZone: 'Europe/Paris',
    currency: 'eur',
    seller: SELLER,
    tradeName: 'L’Atelier',
    email: 'lea@example.test',
    billingAddress: { name: 'Léa Dupont', line1: '3 rue Haute', line2: null, postal: '75011', city: 'Paris', country: 'FR' },
    shippingAddress: null,
    orderReference: 'ord_7Hk2mPq9xY',
    paymentMethod: 'stripe',
    items: [{ name: 'Bol', priceCents: 2400, quantity: 2, digital: false }],
    shippingLabel: 'Colissimo',
    shippingCents: 590,
    discountCode: null,
    discountCents: 0,
    totalCents: 5390,
    vat: { rateBps: 2000, amountCents: 898, exemption: null },
    exemptionMention: 'TVA non applicable, art. 293 B du CGI',
    ...overrides,
  });
  return { document, number: 'F-2026-000001', issueDate: document.issueDate, vatCents: document.totals.vatCents, totalCents: document.totals.totalCents };
}

const issuedAt = new Date('2026-12-20T10:00:00Z');

describe('buildCreditNote', () => {
  it('credits a whole order at once with its own lines and VAT', () => {
    const source = invoice();
    const note = buildCreditNote({ invoice: source, credited: { totalCents: 0, vatCents: 0 }, amountCents: 5390, issuedAt, context: CONTEXT });
    expect(note.kind).toBe('credit_note');
    expect(note.totals).toEqual({ totalCents: 5390, netCents: 4492, vatCents: 898, vatRateBps: 2000 });
    expect(note.lines).toEqual(source.document.lines);
    expect(note.shipping).toEqual(source.document.shipping);
    expect(note.corrects).toEqual({ number: 'F-2026-000001', issueDate: '2026-12-08' });
    expect(note.issueDate).toBe('2026-12-20');
    expect(note.buyer).toEqual(source.document.buyer);
  });

  it('credits a partial refund as one line at the invoice’s rate, and the last one what is left', () => {
    const source = invoice();
    const first = buildCreditNote({ invoice: source, credited: { totalCents: 0, vatCents: 0 }, amountCents: 1001, issuedAt, context: CONTEXT });
    expect(first.lines).toHaveLength(1);
    expect(first.lines[0].designation).toBe('Remboursement sur la commande ord_7Hk2mPq9xY');
    expect(first.totals.vatCents).toBe(167);
    expect(first.shipping).toBeNull();
    const second = buildCreditNote({ invoice: source, credited: { totalCents: 1001, vatCents: 167 }, amountCents: 1001, issuedAt, context: CONTEXT });
    const last = buildCreditNote({
      invoice: source,
      credited: { totalCents: 2002, vatCents: 334 },
      amountCents: 3388,
      issuedAt,
      context: CONTEXT,
    });
    expect(first.totals.vatCents + second.totals.vatCents + last.totals.vatCents).toBe(898);
    expect(last.totals.netCents + last.totals.vatCents).toBe(3388);
  });

  it('credits no VAT under the franchise, and keeps its mention', () => {
    const source = invoice({ vat: { rateBps: null, amountCents: null, exemption: 'franchise' } });
    const note = buildCreditNote({ invoice: source, credited: { totalCents: 0, vatCents: 0 }, amountCents: 1000, issuedAt, context: CONTEXT });
    expect(note.totals).toEqual({ totalCents: 1000, netCents: 1000, vatCents: 0, vatRateBps: null });
    expect(note.mentions).toEqual(['TVA non applicable, art. 293 B du CGI']);
  });

  it('is a specimen when either the invoice or the environment is', () => {
    const note = buildCreditNote({ invoice: invoice({ specimen: true }), credited: { totalCents: 0, vatCents: 0 }, amountCents: 100, issuedAt, context: CONTEXT });
    expect(note.specimen).toBe(true);
  });
});

describe('buildCancellingInvoice', () => {
  it('mirrors a credit note, names it, and says what it cancels', () => {
    const source = invoice();
    const note = buildCreditNote({ invoice: source, credited: { totalCents: 0, vatCents: 0 }, amountCents: 1001, issuedAt, context: CONTEXT });
    const cancelling = buildCancellingInvoice({
      creditNote: { document: note, number: 'AV-2026-000001', issueDate: note.issueDate },
      issuedAt: new Date('2026-12-21T10:00:00Z'),
      context: CONTEXT,
    });
    expect(cancelling.kind).toBe('invoice');
    expect(cancelling.totals).toEqual(note.totals);
    expect(cancelling.corrects).toEqual({ number: 'AV-2026-000001', issueDate: '2026-12-20' });
    expect(cancelling.lines[0].designation).toBe('Annulation du remboursement sur la commande ord_7Hk2mPq9xY');
  });
});
