import { describe, expect, it } from 'vitest';
import {
  buildInvoiceDocument,
  documentDigest,
  netCents,
  parseDocument,
  serializeDocument,
  vatIsKnown,
  type InvoiceInput,
} from './document';
import type { SellerIdentity } from './seller';

const SELLER: SellerIdentity = {
  name: 'Marie Durand',
  legalForm: 'EI',
  capital: null,
  address: { line1: '12 rue des Lilas', line2: null, postal: '35000', city: 'Rennes', country: 'FR' },
  siren: '123456782',
  registration: 'RNE',
  vatNumber: null,
};

const HOME = { name: 'Jean Martin', line1: '3 place du Marché', line2: null, postal: '44000', city: 'Nantes', country: 'fr' };

function input(overrides: Partial<InvoiceInput> = {}): InvoiceInput {
  return {
    specimen: false,
    issuedAt: new Date('2027-03-14T10:00:00Z'),
    timeZone: 'Europe/Paris',
    currency: 'EUR',
    seller: SELLER,
    tradeName: 'Atelier des Lilas',
    email: 'jean@example.com',
    billingAddress: null,
    shippingAddress: HOME,
    orderReference: 'abc123',
    paymentMethod: 'stripe',
    items: [
      { name: 'Bol en grès — Bleu', priceCents: 2400, quantity: 2, digital: false },
      { name: 'Tasse', priceCents: 1000, quantity: 1, digital: false },
    ],
    shippingLabel: 'Colissimo',
    shippingCents: 590,
    discountCode: null,
    discountCents: 0,
    totalCents: 6390,
    vat: { rateBps: 2000, amountCents: 1065, exemption: null },
    exemptionMention: 'TVA non applicable, art. 293 B du CGI',
    ...overrides,
  };
}

describe('the invoice document', () => {
  it('takes its totals from the order, and its HT prices line by line', () => {
    const document = buildInvoiceDocument(input());
    expect(document.totals).toEqual({ totalCents: 6390, netCents: 5325, vatCents: 1065, vatRateBps: 2000 });
    expect(document.lines).toEqual([
      { designation: 'Bol en grès — Bleu', quantity: 2, unitCents: 2400, unitNetCents: 2000, totalCents: 4800, nature: 'goods' },
      { designation: 'Tasse', quantity: 1, unitCents: 1000, unitNetCents: 833, totalCents: 1000, nature: 'goods' },
    ]);
    expect(document.shipping).toEqual({ label: 'Colissimo', totalCents: 590, netCents: 492 });
    expect(document.discount).toBeNull();
    expect(document.exemption).toBeNull();
    expect(document.mentions).toEqual([]);
    expect(document.nature).toBe('goods');
  });

  it('dates the issue in the shop’s time zone, and the sale with it', () => {
    // 23:30 in Paris on 31 December is still the year of the sale there.
    const document = buildInvoiceDocument(input({ issuedAt: new Date('2026-12-31T22:30:00Z') }));
    expect(document.issueDate).toBe('2026-12-31');
    expect(document.order.paidOn).toBe('2026-12-31');
    expect(document.issuedAt).toBe('2026-12-31T22:30:00.000Z');
  });

  it('under the franchise, prints no VAT and the mention of the day', () => {
    const document = buildInvoiceDocument(input({ vat: { rateBps: 0, amountCents: 0, exemption: 'franchise' } }));
    expect(document.totals).toEqual({ totalCents: 6390, netCents: 6390, vatCents: 0, vatRateBps: null });
    expect(document.lines[0].unitNetCents).toBe(2400);
    expect(document.exemption).toBe('franchise');
    expect(document.mentions).toEqual(['TVA non applicable, art. 293 B du CGI']);
  });

  it('names the buyer by the billing address, and adds the delivery address when it differs', () => {
    const billing = { name: 'Jeanne Martin', line1: '1 rue Haute', line2: null, postal: '75001', city: 'Paris', country: 'FR' };
    const document = buildInvoiceDocument(input({ billingAddress: billing }));
    expect(document.buyer.name).toBe('Jeanne Martin');
    expect(document.buyer.address).toEqual(billing);
    expect(document.buyer.delivery).toEqual({ ...HOME, country: 'FR' });
    const same = buildInvoiceDocument(input({ billingAddress: HOME }));
    expect(same.buyer.delivery).toBeNull();
  });

  it('falls back on the delivery address, and on nothing for a download', () => {
    expect(buildInvoiceDocument(input()).buyer).toEqual({
      name: 'Jean Martin',
      email: 'jean@example.com',
      address: { ...HOME, country: 'FR' },
      delivery: null,
    });
    const download = buildInvoiceDocument(
      input({ shippingAddress: null, shippingCents: 0, shippingLabel: null, items: [{ name: 'Patron PDF', priceCents: 900, quantity: 1, digital: true }], totalCents: 900, vat: { rateBps: 2000, amountCents: 150, exemption: null } }),
    );
    expect(download.buyer.address).toBeNull();
    expect(download.shipping).toBeNull();
    expect(download.nature).toBe('services');
  });

  it('says what was sold: goods, services, or both', () => {
    const mixed = buildInvoiceDocument(
      input({ items: [{ name: 'Bol', priceCents: 2400, quantity: 1, digital: false }, { name: 'Patron PDF', priceCents: 900, quantity: 1, digital: true }] }),
    );
    expect(mixed.nature).toBe('mixed');
    expect(mixed.lines.map((line) => line.nature)).toEqual(['goods', 'service']);
  });

  it('shows the discount as it was taken off', () => {
    const document = buildInvoiceDocument(input({ discountCode: 'NOEL10', discountCents: 580, totalCents: 5810, vat: { rateBps: 2000, amountCents: 968, exemption: null } }));
    expect(document.discount).toEqual({ code: 'NOEL10', totalCents: 580, netCents: 483 });
    expect(document.totals).toEqual({ totalCents: 5810, netCents: 4842, vatCents: 968, vatRateBps: 2000 });
  });

  it('shows what a gift card paid of the total, which stays the full price (ADR 0040)', () => {
    const document = buildInvoiceDocument(input({ giftCardCents: 3000 }));
    expect(document.giftCard).toEqual({ totalCents: 3000 });
    expect(document.totals.totalCents).toBe(6390);
    expect(document.discount).toBeNull();
    // Without a card, the document carries no such key: older documents read the same.
    expect('giftCard' in buildInvoiceDocument(input())).toBe(false);
  });

  it('prints a gift card sold without VAT, and says why', () => {
    const document = buildInvoiceDocument(
      input({
        items: [
          { name: 'Tasse', priceCents: 1200, quantity: 1, digital: false },
          { name: 'Carte cadeau 50 €', priceCents: 5000, quantity: 1, digital: true, giftCard: true },
        ],
        shippingCents: 0,
        shippingLabel: null,
        totalCents: 6200,
        vat: { rateBps: 2000, amountCents: 200, exemption: null },
      }),
    );
    expect(document.lines[1]).toMatchObject({ unitCents: 5000, unitNetCents: 5000, nature: 'voucher' });
    expect(document.totals).toEqual({ totalCents: 6200, netCents: 6000, vatCents: 200, vatRateBps: 2000 });
    expect(document.nature).toBe('goods');
    expect(document.mentions.some((m) => /bon à usages multiples/.test(m))).toBe(true);
  });

  it('prints the shop’s name only when it is not the legal one', () => {
    expect(buildInvoiceDocument(input()).tradeName).toBe('Atelier des Lilas');
    expect(buildInvoiceDocument(input({ tradeName: 'Marie Durand' })).tradeName).toBeNull();
  });

  it('marks a specimen', () => {
    expect(buildInvoiceDocument(input({ specimen: true })).specimen).toBe(true);
  });

  it('reads back as it was written, and its digest is the SHA-256 of its text', async () => {
    const text = serializeDocument(buildInvoiceDocument(input()));
    expect(parseDocument(text)).toEqual(JSON.parse(text));
    expect(parseDocument('{"format":99}')).toBeNull();
    expect(await documentDigest('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(await documentDigest(text)).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('what can be invoiced', () => {
  it('needs a known VAT: a rate, or the franchise', () => {
    expect(vatIsKnown({ rateBps: 2000, exemption: null })).toBe(true);
    expect(vatIsKnown({ rateBps: 0, exemption: 'franchise' })).toBe(true);
    expect(vatIsKnown({ rateBps: null, exemption: null })).toBe(false);
    expect(vatIsKnown(null)).toBe(false);
  });

  it('rounds an HT price on its own', () => {
    expect(netCents(1000, 2000)).toBe(833);
    expect(netCents(1000, 550)).toBe(948);
    expect(netCents(1000, null)).toBe(1000);
  });
});
