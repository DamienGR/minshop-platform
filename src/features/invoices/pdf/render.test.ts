import { describe, expect, it } from 'vitest';
import { buildInvoiceDocument, type InvoiceInput } from '../document.ts';
import type { SellerIdentity } from '../seller.ts';
import { printedDate, printedRate, renderInvoicePdf } from './render.ts';
import { encodeWinAnsi, pdfString, textWidth, winAnsiCode, wrapText } from './winansi.ts';
import { pdfDate, writePdf } from './writer.ts';

const SELLER: SellerIdentity = {
  name: 'Camille Martin',
  legalForm: 'EI',
  capital: null,
  address: { line1: '12 rue des Lilas', line2: null, postal: '35000', city: 'Rennes', country: 'FR' },
  siren: '123456782',
  registration: 'RNE',
  vatNumber: 'FR11123456782',
};

function input(overrides: Partial<InvoiceInput> = {}): InvoiceInput {
  return {
    specimen: false,
    issuedAt: new Date('2026-12-08T14:30:00Z'),
    timeZone: 'Europe/Paris',
    currency: 'eur',
    seller: SELLER,
    tradeName: 'L’Atelier de Camille',
    email: 'lea@example.test',
    billingAddress: { name: 'Léa Dupont', line1: '3 place de l’Église', line2: null, postal: '75011', city: 'Paris', country: 'FR' },
    shippingAddress: null,
    orderReference: 'ord_7Hk2mPq9xY',
    paymentMethod: 'stripe',
    items: [{ name: 'Chaussette de Noël (rouge)', priceCents: 2490, quantity: 2, digital: false }],
    shippingLabel: 'Colissimo',
    shippingCents: 690,
    discountCode: null,
    discountCents: 0,
    totalCents: 5670,
    vat: { rateBps: 2000, amountCents: 945, exemption: null },
    exemptionMention: 'TVA non applicable, art. 293 B du CGI',
    ...overrides,
  };
}

const text = (bytes: Uint8Array) => String.fromCharCode(...bytes);

describe('winAnsiCode', () => {
  it('keeps ASCII and Latin-1, and places the extra characters of the encoding', () => {
    expect(winAnsiCode('A'.codePointAt(0)!)).toBe(65);
    expect(winAnsiCode('é'.codePointAt(0)!)).toBe(233);
    expect(winAnsiCode('€'.codePointAt(0)!)).toBe(128);
    expect(winAnsiCode('’'.codePointAt(0)!)).toBe(146);
    expect(winAnsiCode('œ'.codePointAt(0)!)).toBe(156);
    expect(winAnsiCode('–'.codePointAt(0)!)).toBe(150);
  });

  it('folds French spaces into the no-break space and a minus sign into a hyphen', () => {
    expect(winAnsiCode(0x202f)).toBe(160);
    expect(winAnsiCode(0x00a0)).toBe(160);
    expect(winAnsiCode(0x2212)).toBe(45);
  });

  it('drops an accent the encoding lacks, and writes « ? » for anything else', () => {
    expect(winAnsiCode('ő'.codePointAt(0)!)).toBe('o'.codePointAt(0));
    expect(winAnsiCode('中'.codePointAt(0)!)).toBe(63);
    expect(encodeWinAnsi('a😀b')).toEqual([97, 63, 98]);
  });
});

describe('pdfString', () => {
  it('escapes the delimiters and writes every byte above 126 in octal', () => {
    expect(pdfString('a(b)c\\')).toBe('(a\\(b\\)c\\\\)');
    expect(pdfString('N° 12 €')).toBe('(N\\260 12 \\200)');
  });
});

describe('wrapText', () => {
  it('breaks at spaces within the width, and inside a word only when it must', () => {
    const lines = wrapText('Chaussette de Noël brodée à la main, rouge et blanche', 'regular', 10, 120);
    expect(lines.length).toBeGreaterThan(1);
    for (const line of lines) expect(textWidth(line, 'regular', 10)).toBeLessThanOrEqual(120);
    expect(lines.join(' ')).toBe('Chaussette de Noël brodée à la main, rouge et blanche');
    const long = wrapText('x'.repeat(200), 'bold', 10, 100);
    for (const line of long) expect(textWidth(line, 'bold', 10)).toBeLessThanOrEqual(100);
    expect(long.join('')).toBe('x'.repeat(200));
  });
});

describe('writePdf', () => {
  it('writes a file whose cross-reference table points at its objects', () => {
    const pdf = text(writePdf(['BT /F1 12 Tf 1 0 0 1 50 50 Tm (a) Tj ET'], { title: 'Facture F-1', createdAt: new Date('2026-12-08T14:30:00Z') }));
    expect(pdf.startsWith('%PDF-1.4\n')).toBe(true);
    expect(pdf.endsWith('%%EOF\n')).toBe(true);
    const xref = Number(/startxref\n(\d+)\n/.exec(pdf)![1]);
    expect(pdf.slice(xref, xref + 4)).toBe('xref');
    const offsets = [...pdf.slice(xref).matchAll(/^(\d{10}) 00000 n $/gm)].map((match) => Number(match[1]));
    expect(offsets).toHaveLength(7);
    offsets.forEach((offset, index) => expect(pdf.slice(offset).startsWith(`${index + 1} 0 obj`)).toBe(true));
    expect(pdf).toContain('/CreationDate (D:20261208143000Z)');
  });

  it('refuses a content stream that is not ASCII', () => {
    expect(() => writePdf(['(é)'], { title: 'x', createdAt: new Date(0) })).toThrow();
  });

  it('dates in UTC', () => {
    expect(pdfDate(new Date('2026-01-02T03:04:05Z'))).toBe('D:20260102030405Z');
  });
});

describe('renderInvoicePdf', () => {
  it('gives the same bytes for the same invoice', () => {
    const document = buildInvoiceDocument(input());
    expect(renderInvoicePdf(document, 'F-2026-000001')).toEqual(renderInvoicePdf(document, 'F-2026-000001'));
  });

  it('prints the number, the seller, the buyer, the lines and the VAT', () => {
    const pdf = text(renderInvoicePdf(buildInvoiceDocument(input()), 'F-2026-000001'));
    for (const expected of [
      'FACTURE',
      'N° F-2026-000001',
      'SIREN 123456782 – RNE',
      'N° TVA FR11123456782',
      'Léa Dupont',
      'Chaussette de Noël (rouge)',
      'P.U. HT',
      'Total HT',
      'Total TTC',
      '56,70\u00a0€',
      'Opération\u202f: livraison de biens.',
    ]) {
      expect(pdf, expected).toContain(pdfString(expected).slice(1, -1));
    }
    expect(pdf).not.toContain(pdfString('SPÉCIMEN').slice(1, -1));
  });

  it('prints the franchise mention and no VAT column under the franchise', () => {
    const document = buildInvoiceDocument(
      input({ vat: { rateBps: null, amountCents: null, exemption: 'franchise' } }),
    );
    const pdf = text(renderInvoicePdf(document, 'F-2026-000002'));
    expect(pdf).toContain(pdfString('TVA non applicable, art. 293 B du CGI').slice(1, -1));
    expect(pdf).not.toContain(pdfString('P.U. HT').slice(1, -1));
    expect(pdf).not.toContain(pdfString('Total HT').slice(1, -1));
  });

  it('marks a specimen', () => {
    const pdf = text(renderInvoicePdf(buildInvoiceDocument(input({ specimen: true })), 'TEST-F-2026-000001'));
    expect(pdf).toContain(pdfString('SPÉCIMEN – SANS VALEUR').slice(1, -1));
  });

  it('runs a long order onto further pages, each numbered', () => {
    const items = Array.from({ length: 70 }, (_, index) => ({
      name: `Article ${index + 1}`,
      priceCents: 100,
      quantity: 1,
      digital: false,
    }));
    const pdf = text(renderInvoicePdf(buildInvoiceDocument(input({ items, totalCents: 7690 })), 'F-2026-000003'));
    const count = Number(/\/Type \/Pages \/Kids \[[^\]]*\] \/Count (\d+)/.exec(pdf)![1]);
    expect(count).toBeGreaterThan(1);
    expect(pdf).toContain(pdfString(`Page ${count} sur ${count}`).slice(1, -1));
    expect(pdf).toContain(pdfString('Article 70').slice(1, -1));
  });
});

describe('printed values', () => {
  it('prints a day and a rate the French way', () => {
    expect(printedDate('2026-12-08')).toBe('08/12/2026');
    expect(printedRate(2000)).toBe('20');
    expect(printedRate(550)).toBe('5,5');
    expect(printedRate(210)).toBe('2,1');
  });
});
