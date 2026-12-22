/**
 * The logo drawn in a page's own ink (ticket #350), for `/admin/login` and
 * `/admin/token`, which wear the storefront's theme: a dark theme (Studio)
 * would swallow the logo's night blue, and the pages keep their theme. So the
 * letters take the text's colour, `currentColor`, and the dot keeps its terra
 * cotta, as in the kit's version for dark backgrounds.
 *
 * Built from the kit's own `logo.svg`, read as text: its letters are the
 * night-blue paths. What an inline copy does not need goes — the `<title>`,
 * which the label replaces, and the `<metadata>`, which describes the file and
 * not a drawing in a page.
 */

const NIGHT_BLUE = /fill="#1B2433"/gi;

const escapeAttribute = (value: string): string =>
  value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

export interface MarkOptions {
  /** The accessible name, the product's name. */
  label: string;
  /** The drawn height in CSS pixels; the width follows the logo's proportions. */
  height: number;
  className?: string;
}

/** The `<svg>` element to write in the page, or '' for a file it cannot read. */
export function inlineMark(svg: string, { label, height, className }: MarkOptions): string {
  const open = /<svg\b[^>]*>/.exec(svg);
  const end = svg.lastIndexOf('</svg>');
  const viewBox = open ? /\bviewBox="([\d.\s-]+)"/.exec(open[0])?.[1] : undefined;
  if (!open || end < 0 || !viewBox) return '';
  const [, , boxWidth, boxHeight] = viewBox.trim().split(/\s+/).map(Number);
  if (!(boxWidth > 0 && boxHeight > 0)) return '';
  const width = Math.round((height * boxWidth) / boxHeight);
  const body = svg
    .slice(open.index + open[0].length, end)
    .replace(/<metadata>[\s\S]*?<\/metadata>/g, '')
    .replace(/<title>[\s\S]*?<\/title>/g, '')
    .replace(NIGHT_BLUE, 'fill="currentColor"')
    .trim();
  const classAttribute = className ? ` class="${escapeAttribute(className)}"` : '';
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" width="${width}" height="${height}"` +
    ` role="img" aria-label="${escapeAttribute(label)}"${classAttribute}>${body}</svg>`
  );
}
