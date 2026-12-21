/**
 * Shared chrome for transactional email.
 *
 * Email clients are not browsers: <style> blocks get stripped, flexbox/grid and
 * external CSS don't apply, and Outlook renders through Word. So everything here
 * is INLINE styles on table-based layout, which is the subset that renders
 * consistently. Rounded corners and max-width degrade gracefully (Outlook shows
 * square corners at full width) rather than breaking.
 *
 * Colors mirror src/styles/theme.css. They're literals because a stylesheet
 * variable can't reach an inbox; rebrand by editing PALETTE here and theme.css.
 *
 * Every e-mail says who reads it (`EmailBrand`, ticket #350): the merchant's
 * carry the SolistaShop icon beside the shop's name and the mention under the
 * footer; a customer's stays the shop's, with the mention alone, unless the
 * shop switched it off. Its images are PNG at twice their size (no inbox
 * draws an SVG), at a fixed address on the shop's domain, their width and
 * height written; the text beside them stands alone where images are blocked.
 */

import { t } from '../i18n/index.ts';
import { EMAIL_ICONS, POWERED_BY_URL, emailIconUrl } from '../brand/brand.ts';

export const PALETTE = {
  brand: '#111827', // --color-brand: buttons, headings
  paper: '#faf8f4', // --color-paper: page background
  line: '#e7e2d9', // --color-line: borders + rules
  card: '#ffffff',
  text: '#1f2937',
  muted: '#6b7280',
} as const;

/** Serif for the store name (matches the storefront wordmark), system sans for body. */
const SERIF = "Georgia, 'Times New Roman', serif";
const SANS =
  "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";

export const escapeHtml = (s: string): string =>
  s.replace(/[&<>"']/g, (c) => {
    switch (c) {
      case '&': return '&amp;';
      case '<': return '&lt;';
      case '>': return '&gt;';
      case '"': return '&quot;';
      default: return '&#39;';
    }
  });

/** A call-to-action button. Table-wrapped so Outlook honors the padding + fill. */
export function emailButton(href: string, label: string): string {
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:24px 0;">
    <tr><td bgcolor="${PALETTE.brand}" style="border-radius:6px;">
      <a href="${href}" style="display:inline-block;padding:12px 26px;font-family:${SANS};font-size:14px;font-weight:600;color:#ffffff;text-decoration:none;">${escapeHtml(label)}</a>
    </td></tr>
  </table>`;
}

/** A muted label above a block of content (e.g. "Ship to"). */
export function emailLabel(text: string): string {
  return `<p style="margin:24px 0 6px;font-family:${SANS};font-size:11px;font-weight:600;letter-spacing:0.08em;text-transform:uppercase;color:${PALETTE.muted};">${escapeHtml(text)}</p>`;
}

/** Who reads an e-mail, and what that makes of the SolistaShop mark. */
export interface EmailBrand {
  /** The merchant gets the icon and the mention; a customer, the mention alone. */
  audience: 'merchant' | 'customer';
  /** The shop's origin (https://…), for the images' absolute address. */
  origin: string;
  /** `brand.poweredBy`: whether a CUSTOMER's e-mail carries the mention. */
  poweredBy: boolean;
}

/** The merchant's always do (the admin's mark); a customer's, unless switched off. */
const carriesMention = (brand: EmailBrand): boolean => brand.audience === 'merchant' || brand.poweredBy;

/** The image of an icon, or '' when the shop's origin gives it no address. */
function iconImage(brand: EmailBrand, icon: keyof typeof EMAIL_ICONS, alt: string, style: string): string {
  const src = emailIconUrl(brand.origin, icon);
  if (!src) return '';
  const size = EMAIL_ICONS[icon].size;
  return `<img src="${escapeHtml(src)}" width="${size}" height="${size}" alt="${escapeHtml(alt)}" style="${style}border:0;outline:none;text-decoration:none;" />`;
}

/**
 * The shop's name at the top, the SolistaShop icon in front of it in an e-mail
 * to the merchant. Its `alt` names the product, which is what a blocked image
 * shows in its place.
 */
function headerCell(storeName: string, brand: EmailBrand): string {
  const icon =
    brand.audience === 'merchant'
      ? iconImage(brand, 'header', t('email.brand.iconAlt'), 'display:block;')
      : '';
  const name = `font-family:${SERIF};font-size:22px;letter-spacing:-0.01em;color:${PALETTE.brand};`;
  if (!icon) return `<td style="padding:0 4px 16px;${name}">
        ${escapeHtml(storeName)}
      </td>`;
  return `<td style="padding:0 4px 16px;">
        <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
          <td style="padding:0 12px 0 0;vertical-align:middle;">${icon}</td>
          <td style="vertical-align:middle;${name}">${escapeHtml(storeName)}</td>
        </tr></table>
      </td>`;
}

/**
 * The mention under the footer: the small icon and « Boutique créée avec
 * SolistaShop », muted, linked to the product's page. The icon is drawn
 * beside text that already names SolistaShop, so it says nothing (`alt=""`):
 * a blocked image leaves the sentence, not the name twice.
 */
function mentionRow(brand: EmailBrand): string {
  if (!carriesMention(brand)) return '';
  const icon = iconImage(brand, 'mention', '', 'display:inline-block;vertical-align:middle;margin:0 6px 0 0;');
  return `<tr><td style="padding:20px 4px 0;font-size:11px;line-height:16px;color:${PALETTE.muted};">
      <a href="${POWERED_BY_URL}" style="color:${PALETTE.muted};text-decoration:none;">${icon}<span style="vertical-align:middle;">${escapeHtml(t('email.brand.poweredBy'))}</span></a>
    </td></tr>`;
}

/**
 * The mention for the text part, its address written out: what the HTML
 * part's link says, for a reader that shows the text. Nothing when the
 * e-mail carries no mention.
 */
export function emailBrandText(brand: EmailBrand): string[] {
  return carriesMention(brand) ? ['', t('email.brand.poweredByLine', { url: POWERED_BY_URL })] : [];
}

export interface ShellOptions {
  storeName: string;
  /** Who reads it: what it carries of the SolistaShop mark (ticket #350). */
  brand: EmailBrand;
  /** Big line at the top of the card. */
  heading: string;
  /** Optional smaller line under the heading. */
  subheading?: string;
  /** Pre-built HTML for the card body. */
  body: string;
  /** Small print under the card. */
  footer?: string;
}

/**
 * Wrap content in the branded shell: store wordmark, white card on paper,
 * footer, and the SolistaShop mark the reader gets (`brand`).
 * `body` is inserted as-is, so callers escape their own interpolations.
 */
export function emailShell({
  storeName,
  brand,
  heading,
  subheading,
  body,
  footer,
}: ShellOptions): string {
  return `<div style="margin:0;padding:24px 12px;background:${PALETTE.paper};font-family:${SANS};color:${PALETTE.text};-webkit-font-smoothing:antialiased;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;margin:0 auto;">
    <tr>
      ${headerCell(storeName, brand)}
    </tr>
    <tr>
      <td style="background:${PALETTE.card};border:1px solid ${PALETTE.line};border-radius:8px;padding:32px 28px;">
        <h1 style="margin:0;font-family:${SERIF};font-size:24px;font-weight:400;line-height:1.25;color:${PALETTE.brand};">${escapeHtml(heading)}</h1>
        ${subheading ? `<p style="margin:8px 0 0;font-size:14px;color:${PALETTE.muted};">${subheading}</p>` : ''}
        ${body}
      </td>
    </tr>
    ${
      footer
        ? `<tr><td style="padding:16px 4px 0;font-size:12px;line-height:1.5;color:${PALETTE.muted};">${footer}</td></tr>`
        : ''
    }
    ${mentionRow(brand)}
  </table>
</div>`;
}

export interface LineItem {
  /** Pre-built <td> for the thumbnail, or '' for no image column. */
  thumb: string;
  name: string;
  quantity: number;
  amount: string;
  /** Plain-text lines under the name (the personalisation); escaped here. */
  details?: string[];
}

export interface TotalRow {
  label: string;
  amount: string;
  strong?: boolean;
}

/** Line items with a right-aligned totals block beneath them. */
export function emailItemsTable(items: LineItem[], totals: TotalRow[]): string {
  const rows = items
    .map(
      (it) => `<tr>
      ${it.thumb}
      <td style="padding:10px 8px;font-size:14px;line-height:1.4;border-bottom:1px solid ${PALETTE.line};">
        ${escapeHtml(it.name)}
        <span style="color:${PALETTE.muted};">&times; ${it.quantity}</span>
        ${(it.details ?? [])
          .map((line) => `<br><span style="font-size:12px;color:${PALETTE.muted};">${escapeHtml(line)}</span>`)
          .join('')}
      </td>
      <td style="padding:10px 0;font-size:14px;text-align:right;white-space:nowrap;border-bottom:1px solid ${PALETTE.line};">${it.amount}</td>
    </tr>`,
    )
    .join('');

  const totalRows = totals
    .map(({ label, amount, strong }) => {
      const weight = strong ? 'font-weight:600;' : '';
      const size = strong ? 'font-size:16px;' : 'font-size:14px;';
      const rule = strong ? `border-top:1px solid ${PALETTE.line};` : '';
      const color = strong ? PALETTE.brand : PALETTE.muted;
      return `<tr>
        <td style="padding:8px 8px 0;${size}${weight}${rule}color:${color};text-align:right;">${escapeHtml(label)}</td>
        <td style="padding:8px 0 0;${size}${weight}${rule}color:${strong ? PALETTE.brand : PALETTE.text};text-align:right;white-space:nowrap;width:96px;">${amount}</td>
      </tr>`;
    })
    .join('');

  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:24px;border-collapse:collapse;">
    ${rows}
  </table>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:8px;border-collapse:collapse;">
    ${totalRows}
  </table>`;
}
