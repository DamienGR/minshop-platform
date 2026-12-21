import type { EmailMessage } from './provider';
import { PALETTE, emailBrandText, emailShell, emailButton, escapeHtml } from './layout';
import { emailBrand } from './brand.ts';
import { t } from '../i18n/index.ts';

/** Passwordless sign-in email — a single-use, short-lived magic link. */
export function loginLinkEmail(to: string, link: string, storeName: string, origin: string): EmailMessage {
  const brand = emailBrand('customer', origin);
  const subject = t('email.login.subject', { boutique: storeName });
  const text = [
    t('email.login.text', { boutique: storeName }),
    ``,
    link,
    ``,
    t('email.login.textExpiry'),
    ...emailBrandText(brand),
  ].join('\n');
  const html = emailShell({
    storeName,
    brand,
    heading: t('email.login.heading'),
    subheading: t('email.login.subheading'),
    body:
      emailButton(link, t('email.login.button')) +
      `<p style="margin:0;font-size:12px;line-height:1.6;color:${PALETTE.muted};">
        ${escapeHtml(t('email.login.fallback'))}<br>
        <a href="${link}" style="color:${PALETTE.muted};word-break:break-all;">${link}</a>
      </p>`,
    footer: t('email.login.footer'),
  });
  return { to, subject, html, text };
}
