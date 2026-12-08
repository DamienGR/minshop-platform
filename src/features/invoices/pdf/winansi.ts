/**
 * Text into the bytes of a PDF's standard fonts (ADR 0036).
 *
 * Helvetica, as every reader carries it, speaks WinAnsiEncoding: Latin-1 from
 * 160 to 255, ASCII below 127, and 27 extra characters between 128 and 159 —
 * the euro, the curly quotes and apostrophes, the dashes, the ellipsis, œ. That
 * covers French, which is the store's single locale (ADR 0008). Every space
 * French typography uses (U+202F before a colon, U+00A0 inside a price, the
 * thin space) becomes the no-break space the font has. A character outside the
 * encoding loses its accent when it has one (ő → o) and becomes « ? » when it
 * has none: the PDF never shows a box, and the stored document keeps the text
 * as it was typed.
 *
 * Pure, so the tests pin it.
 */
import { HELVETICA, HELVETICA_BOLD } from './metrics.ts';

export type FontName = 'regular' | 'bold';

const NO_BREAK_SPACE = 160;

/** The characters WinAnsi places between 128 and 159, and the spaces folded into 160. */
const EXTRA: ReadonlyMap<number, number> = new Map([
  [0x20ac, 128], [0x201a, 130], [0x0192, 131], [0x201e, 132], [0x2026, 133],
  [0x2020, 134], [0x2021, 135], [0x02c6, 136], [0x2030, 137], [0x0160, 138],
  [0x2039, 139], [0x0152, 140], [0x017d, 142], [0x2018, 145], [0x2019, 146],
  [0x201c, 147], [0x201d, 148], [0x2022, 149], [0x2013, 150], [0x2014, 151],
  [0x02dc, 152], [0x2122, 153], [0x0161, 154], [0x203a, 155], [0x0153, 156],
  [0x017e, 158], [0x0178, 159],
  // Spaces: the narrow no-break space of French punctuation and of grouped
  // digits, the thin and figure spaces. The font has one no-break space.
  [0x202f, NO_BREAK_SPACE], [0x2009, NO_BREAK_SPACE], [0x2007, NO_BREAK_SPACE],
  [0x2002, 32], [0x2003, 32],
  // The minus sign some formatters write for a negative amount.
  [0x2212, 45], [0x2010, 45], [0x2011, 45],
]);

/** The WinAnsi code of one code point. */
export function winAnsiCode(codePoint: number): number {
  if (codePoint === 9 || codePoint === 10 || codePoint === 13) return 32;
  if ((codePoint >= 32 && codePoint <= 126) || (codePoint >= 160 && codePoint <= 255)) return codePoint;
  const extra = EXTRA.get(codePoint);
  if (extra !== undefined) return extra;
  // An accented letter the encoding lacks keeps its base letter.
  const base = String.fromCodePoint(codePoint).normalize('NFD').codePointAt(0) ?? 63;
  if (base !== codePoint && ((base >= 32 && base <= 126) || (base >= 160 && base <= 255))) return base;
  return 63;
}

/** A text as the WinAnsi codes a PDF string carries. */
export function encodeWinAnsi(text: string): number[] {
  const codes: number[] = [];
  for (const char of text) codes.push(winAnsiCode(char.codePointAt(0)!));
  return codes;
}

/** How wide a text sets, in points, in one of the two fonts at a size. */
export function textWidth(text: string, font: FontName, size: number): number {
  const widths = font === 'bold' ? HELVETICA_BOLD : HELVETICA;
  let total = 0;
  for (const code of encodeWinAnsi(text)) total += widths[code - 32] ?? 0;
  return (total * size) / 1000;
}

/**
 * A text as a PDF literal string, ASCII only: the delimiters escaped, every
 * byte above 126 written in octal. The file stays plain text, which is what
 * keeps its byte offsets equal to its character offsets.
 */
export function pdfString(text: string): string {
  let out = '(';
  for (const code of encodeWinAnsi(text)) {
    if (code === 40 || code === 41 || code === 92) out += `\\${String.fromCharCode(code)}`;
    else if (code > 126) out += `\\${code.toString(8).padStart(3, '0')}`;
    else out += String.fromCharCode(code);
  }
  return `${out})`;
}

/**
 * A text broken into lines no wider than `width`, at spaces where it can, in
 * the middle of a word only when the word alone is wider. A no-break space
 * never breaks.
 */
export function wrapText(text: string, font: FontName, size: number, width: number): string[] {
  const words = text.split(' ').filter((word) => word !== '');
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (textWidth(candidate, font, size) <= width) {
      current = candidate;
      continue;
    }
    if (current) lines.push(current);
    current = '';
    if (textWidth(word, font, size) <= width) {
      current = word;
      continue;
    }
    // A word wider than the column: cut it where it overflows.
    let piece = '';
    for (const char of word) {
      if (piece && textWidth(piece + char, font, size) > width) {
        lines.push(piece);
        piece = '';
      }
      piece += char;
    }
    current = piece;
  }
  if (current) lines.push(current);
  return lines.length ? lines : [''];
}
