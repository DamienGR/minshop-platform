/**
 * A PDF file from pages of drawing operators (ADR 0036).
 *
 * The smallest writer an invoice needs, without a dependency: A4 pages, the
 * two standard fonts by name (nothing embedded), uncompressed content, an
 * information dictionary and a cross-reference table. The output is plain
 * ASCII apart from the binary marker of the second line, and it is a function
 * of its input alone — no clock, no random identifier — so the same invoice
 * gives the same bytes every time: Resend's idempotency key sees the same
 * e-mail on a retry, and the archive in R2 is the file the buyer received.
 *
 * Pure.
 */

/** A4, in points. */
export const PAGE_WIDTH = 595.28;
export const PAGE_HEIGHT = 841.89;

export interface PdfInfo {
  /** ASCII only: the invoice's number makes the title. */
  title: string;
  /** The document's date, from the invoice: never the time of rendering. */
  createdAt: Date;
}

/** `D:YYYYMMDDHHmmSSZ`, the PDF date format, in UTC. */
export function pdfDate(date: Date): string {
  const iso = date.toISOString();
  return `D:${iso.slice(0, 4)}${iso.slice(5, 7)}${iso.slice(8, 10)}${iso.slice(11, 13)}${iso.slice(14, 16)}${iso.slice(17, 19)}Z`;
}

function asciiString(text: string): string {
  return `(${text.replace(/[^\x20-\x7e]/g, '?').replace(/([()\\])/g, '\\$1')})`;
}

/** The file of a document whose pages are content streams of PDF operators. */
export function writePdf(pages: string[], info: PdfInfo): Uint8Array<ArrayBuffer> {
  const objects: string[] = [];
  // 1 catalog, 2 page tree, 3 and 4 the fonts, 5 the information dictionary,
  // then a page and its content for each page.
  const pageIds = pages.map((_, index) => 6 + index * 2);
  objects.push('<< /Type /Catalog /Pages 2 0 R >>');
  objects.push(`<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pages.length} >>`);
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
  const date = pdfDate(info.createdAt);
  objects.push(
    `<< /Title ${asciiString(info.title)} /Producer (SolistaShop) /CreationDate (${date}) /ModDate (${date}) >>`,
  );
  for (const [index, content] of pages.entries()) {
    const contentId = pageIds[index] + 1;
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}] ` +
        `/Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentId} 0 R >>`,
    );
    if (/[^\x0a\x20-\x7e]/.test(content)) throw new Error('A content stream must be ASCII');
    objects.push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
  }

  // The second line's four bytes above 127 tell a transfer tool the file is binary.
  let out = '%PDF-1.4\n%âãÏÓ\n';
  const offsets: number[] = [];
  for (const [index, body] of objects.entries()) {
    offsets.push(out.length);
    out += `${index + 1} 0 obj\n${body}\nendobj\n`;
  }
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) out += `${String(offset).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${xref}\n%%EOF\n`;

  const bytes = new Uint8Array(out.length);
  for (let i = 0; i < out.length; i++) bytes[i] = out.charCodeAt(i);
  return bytes;
}
