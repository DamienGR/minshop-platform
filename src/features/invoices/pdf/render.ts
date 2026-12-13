/**
 * The PDF of an invoice or a credit note, drawn from its frozen document
 * (ADR 0036).
 *
 * Everything printed comes from the document and its number: the seller as it
 * was, the buyer, the lines, the totals, the mentions of the day. Nothing is
 * read from the settings, the catalogue or the order, so the file drawn ten
 * years later, from the row, is the file drawn on the day — the wording of
 * the labels aside, which is the catalog's and not part of what the law fixes.
 *
 * One A4 page in the ordinary case; a long order runs on, the table's header
 * repeated, each page numbered. Helvetica, black on white, a light grey for
 * rules and headings: it prints, it faxes, it scans.
 *
 * Pure: settlement's e-mail, the order page, the admin and the archive all
 * call it, and the tests pin it.
 */
import { formatMoney } from '../../../money.ts';
import { formatNumber } from '../../i18n/format.ts';
import { t } from '../../i18n/index.ts';
import { paymentMethodName } from '../../payments/labels.ts';
import type { DocumentAddress, InvoiceDocument } from '../document.ts';
import { sellerLines } from '../seller.ts';
import { pdfString, textWidth, wrapText, type FontName } from './winansi.ts';
import { PAGE_HEIGHT, PAGE_WIDTH, writePdf } from './writer.ts';

const MARGIN = 50;
const LEFT = MARGIN;
const RIGHT = PAGE_WIDTH - MARGIN;
const TOP = PAGE_HEIGHT - MARGIN;
/** Below this line, only the footer. */
const BOTTOM = 72;
const BODY = 8.5;
const LEADING = 11;
const GREY = '0.45';

interface Column {
  label: string;
  /** Left edge for text, right edge for an amount. */
  x: number;
  align: 'left' | 'right';
}

/** 'YYYY-MM-DD' as a French date, 08/12/2026. */
export function printedDate(isoDay: string): string {
  const [year, month, day] = isoDay.split('-');
  return year && month && day ? `${day}/${month}/${year}` : isoDay;
}

/** A rate in basis points as a percentage: 2000 → « 20 », 550 → « 5,5 ». */
export function printedRate(rateBps: number): string {
  return formatNumber(rateBps / 100, { maximumFractionDigits: 2 });
}

function addressLines(address: DocumentAddress | null, email: string | null): string[] {
  const lines: string[] = [];
  if (address?.name) lines.push(address.name);
  if (address?.line1) lines.push(address.line1);
  if (address?.line2) lines.push(address.line2);
  const city = [address?.postal, address?.city].filter(Boolean).join(' ');
  if (city) lines.push(city);
  if (address?.country && address.country !== 'FR') lines.push(address.country);
  if (email) lines.push(email);
  return lines;
}

function num(value: number): string {
  return Number(value.toFixed(2)).toString();
}

/** A page being drawn: its operators and the pen's height. */
class Page {
  readonly ops: string[] = [];

  text(text: string, x: number, y: number, font: FontName, size: number, align: 'left' | 'right' = 'left', grey = false): void {
    if (!text) return;
    const left = align === 'right' ? x - textWidth(text, font, size) : x;
    const colour = grey ? `${GREY} g ` : '';
    const reset = grey ? ' 0 g' : '';
    this.ops.push(`${colour}BT /${font === 'bold' ? 'F2' : 'F1'} ${num(size)} Tf 1 0 0 1 ${num(left)} ${num(y)} Tm ${pdfString(text)} Tj ET${reset}`);
  }

  rule(x1: number, y: number, x2: number, grey = 0.8, width = 0.5): void {
    this.ops.push(`${grey} G ${width} w ${num(x1)} ${num(y)} m ${num(x2)} ${num(y)} l S`);
  }

  band(x: number, y: number, width: number, height: number, grey = 0.94): void {
    this.ops.push(`${grey} g ${num(x)} ${num(y)} ${num(width)} ${num(height)} re f 0 g`);
  }
}

/** The PDF of an issued document, under its number. Deterministic: same input, same bytes. */
export function renderInvoicePdf(document: InvoiceDocument, number: string): Uint8Array<ArrayBuffer> {
  const money = (cents: number) => formatMoney(cents, document.currency);
  const exempt = document.exemption !== null || document.totals.vatRateBps === null;
  const credit = document.kind === 'credit_note';
  const pages: Page[] = [];
  let page = new Page();
  pages.push(page);
  let y = TOP;

  // ── Head: the seller on the left, the document on the right. ──
  const heading = document.tradeName ?? document.seller.name;
  page.text(heading, LEFT, y - 12, 'bold', 13);
  let left = y - 12 - 15;
  for (const line of sellerLines(document.seller)) {
    for (const piece of wrapText(line, 'regular', BODY, 260)) {
      page.text(piece, LEFT, left, 'regular', BODY);
      left -= LEADING;
    }
  }

  const title = (credit ? t('invoice.creditNote.title') : t('invoice.title')).toLocaleUpperCase('fr-FR');
  page.text(title, RIGHT, y - 16, 'bold', 20, 'right');
  let right = y - 16 - 18;
  page.text(t('invoice.number', { numero: number }), RIGHT, right, 'bold', 10.5, 'right');
  right -= 14;
  page.text(t('invoice.date', { date: printedDate(document.issueDate) }), RIGHT, right, 'regular', 9, 'right');
  right -= 12;
  if (document.order.reference) {
    page.text(t('invoice.order', { reference: document.order.reference }), RIGHT, right, 'regular', 9, 'right');
    right -= 12;
  }
  if (document.specimen) {
    right -= 4;
    page.ops.push('0.75 0.1 0.1 rg');
    page.text(t('invoice.specimen').toLocaleUpperCase('fr-FR'), RIGHT, right, 'bold', 11, 'right');
    page.ops.push('0 g');
    right -= 14;
  }
  y = Math.min(left, right) - 18;

  // ── The buyer, and where the parcel went when it is elsewhere. ──
  const billed = addressLines(document.buyer.address, document.buyer.email);
  const delivered = addressLines(document.buyer.delivery, null);
  const half = (RIGHT - LEFT) / 2;
  page.text(t('invoice.billedTo').toLocaleUpperCase('fr-FR'), LEFT, y, 'bold', 7.5, 'left', true);
  if (delivered.length) page.text(t('invoice.deliveredTo').toLocaleUpperCase('fr-FR'), LEFT + half, y, 'bold', 7.5, 'left', true);
  y -= 13;
  let billedY = y;
  for (const line of billed) {
    for (const piece of wrapText(line, 'regular', 9.5, half - 20)) {
      page.text(piece, LEFT, billedY, 'regular', 9.5);
      billedY -= 12;
    }
  }
  let deliveredY = y;
  for (const line of delivered) {
    for (const piece of wrapText(line, 'regular', 9.5, half - 10)) {
      page.text(piece, LEFT + half, deliveredY, 'regular', 9.5);
      deliveredY -= 12;
    }
  }
  y = Math.min(billedY, deliveredY) - 10;

  if (document.corrects) {
    const values = { numero: document.corrects.number, date: printedDate(document.corrects.issueDate) };
    // A credit note names the invoice it corrects; an invoice that corrects
    // something cancels a credit note recorded by mistake.
    page.text(credit ? t('invoice.corrects', values) : t('invoice.cancels', values), LEFT, y, 'bold', 9.5);
    y -= 18;
  }
  y -= 6;

  // ── The table. ──
  const columns: Column[] = exempt
    ? [
        { label: t('invoice.table.designation'), x: LEFT + 6, align: 'left' },
        { label: t('invoice.table.quantity'), x: 375, align: 'right' },
        { label: t('invoice.table.unitExempt'), x: 455, align: 'right' },
        { label: t('invoice.table.totalExempt'), x: RIGHT - 6, align: 'right' },
      ]
    : [
        { label: t('invoice.table.designation'), x: LEFT + 6, align: 'left' },
        { label: t('invoice.table.quantity'), x: 335, align: 'right' },
        { label: t('invoice.table.unitNet'), x: 405, align: 'right' },
        { label: t('invoice.table.unit'), x: 470, align: 'right' },
        { label: t('invoice.table.total'), x: RIGHT - 6, align: 'right' },
      ];
  const designationWidth = (exempt ? 375 - 30 : 335 - 30) - (LEFT + 6);

  const tableHeader = () => {
    page.band(LEFT, y - 6, RIGHT - LEFT, 18);
    for (const column of columns) page.text(column.label, column.x, y, 'bold', 8, column.align);
    y -= 18;
  };
  const newPage = () => {
    page = new Page();
    pages.push(page);
    y = TOP - 10;
  };
  const ensure = (height: number, withHeader: boolean) => {
    if (y - height >= BOTTOM) return;
    newPage();
    if (withHeader) tableHeader();
  };

  const row = (designation: string, cells: string[], bold = false) => {
    const lines = wrapText(designation, bold ? 'bold' : 'regular', BODY, designationWidth);
    const height = lines.length * LEADING + 6;
    ensure(height, true);
    lines.forEach((line, index) => page.text(line, columns[0].x, y - index * LEADING, bold ? 'bold' : 'regular', BODY));
    cells.forEach((cell, index) => page.text(cell, columns[index + 1].x, y, 'regular', BODY, 'right'));
    y -= height - 6;
    page.rule(LEFT, y + 2, RIGHT, 0.88);
    y -= 10;
  };

  tableHeader();
  for (const line of document.lines) {
    const cells = exempt
      ? [String(line.quantity), money(line.unitCents), money(line.totalCents)]
      : [String(line.quantity), money(line.unitNetCents), money(line.unitCents), money(line.totalCents)];
    row(line.designation, cells);
  }
  if (document.shipping) {
    const label = document.shipping.label
      ? t('invoice.shippingNamed', { tarif: document.shipping.label })
      : t('invoice.shipping');
    const { totalCents, netCents } = document.shipping;
    row(label, exempt ? ['1', money(totalCents), money(totalCents)] : ['1', money(netCents), money(totalCents), money(totalCents)]);
  }
  if (document.discount) {
    const label = document.discount.code
      ? t('invoice.discountNamed', { code: document.discount.code })
      : t('invoice.discount');
    const { totalCents, netCents } = document.discount;
    row(label, exempt ? ['', '', money(-totalCents)] : ['', money(-netCents), money(-totalCents), money(-totalCents)]);
  }

  // ── The totals, on the right. ──
  const totals: Array<[string, string, boolean]> = exempt
    ? [[t('invoice.totalExempt'), money(document.totals.totalCents), true]]
    : [
        [t('invoice.totalNet'), money(document.totals.netCents), false],
        [t('invoice.vat', { taux: printedRate(document.totals.vatRateBps ?? 0) }), money(document.totals.vatCents), false],
        [t('invoice.totalGross'), money(document.totals.totalCents), true],
      ];
  // What a gift card paid (ADR 0040), under the total, and what the payment
  // method paid of the rest.
  const cardCents = credit ? 0 : (document.giftCard?.totalCents ?? 0);
  if (cardCents > 0) {
    totals.push([t('invoice.giftCardPaid'), money(-cardCents), false]);
    const rest = document.totals.totalCents - cardCents;
    if (rest > 0 && document.order.paymentMethod && document.order.paymentMethod !== 'gift_card') {
      totals.push([t('invoice.restPaid', { moyen: paymentMethodName(document.order.paymentMethod) }), money(rest), false]);
    }
  }
  ensure(totals.length * 15 + 8, false);
  y -= 4;
  for (const [label, value, bold] of totals) {
    page.text(label, 455, y, bold ? 'bold' : 'regular', bold ? 10 : 9, 'right');
    page.text(value, RIGHT - 6, y, bold ? 'bold' : 'regular', bold ? 10 : 9, 'right');
    y -= 15;
  }
  y -= 10;

  // ── What the law asks to read under the figures. ──
  const paragraphs: Array<[string, FontName]> = [];
  if (credit) paragraphs.push([t('invoice.refunded', { date: printedDate(document.issueDate) }), 'regular']);
  else if (document.order.paymentMethod)
    paragraphs.push([
      t('invoice.paid', { date: printedDate(document.order.paidOn), moyen: paymentMethodName(document.order.paymentMethod) }),
      'regular',
    ]);
  else paragraphs.push([t('invoice.paidOn', { date: printedDate(document.order.paidOn) }), 'regular']);
  for (const mention of document.mentions) paragraphs.push([mention, 'bold']);
  if (!exempt && document.lines.length) paragraphs.push([t('invoice.indicativeNet'), 'regular']);
  paragraphs.push([t(`invoice.nature.${document.nature}`), 'regular']);
  for (const [text, font] of paragraphs) {
    for (const line of wrapText(text, font, 9, RIGHT - LEFT)) {
      ensure(LEADING + 2, false);
      page.text(line, LEFT, y, font, 9);
      y -= LEADING + 1;
    }
    y -= 3;
  }

  // ── The footer of every page, now that their number is known. ──
  const footer = `${document.seller.name} – SIREN ${document.seller.siren}`;
  pages.forEach((each, index) => {
    each.rule(LEFT, 46, RIGHT, 0.8);
    each.text(footer, LEFT, 34, 'regular', 7.5, 'left', true);
    each.text(t('invoice.page', { page: String(index + 1), pages: String(pages.length) }), RIGHT, 34, 'regular', 7.5, 'right', true);
    if (document.specimen) {
      const mark = t('invoice.specimen');
      each.text(mark, (PAGE_WIDTH - textWidth(mark, 'bold', 7.5)) / 2, 34, 'bold', 7.5, 'left', true);
    }
  });

  return writePdf(
    pages.map((each) => each.ops.join('\n')),
    { title: `${credit ? t('invoice.creditNote.title') : t('invoice.title')} ${number}`, createdAt: new Date(document.issuedAt) },
  );
}
