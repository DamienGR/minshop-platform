/**
 * The SolistaShop mark (ticket #350): what the core shows of it, and where.
 *
 * The admin and the e-mails to the merchant always carry it; an e-mail to a
 * customer stays the shop's, and carries at most one discreet line under its
 * footer, which the agency can switch off per shop (`brand.poweredBy` in
 * `store.config.ts`).
 *
 * The files beside this module are the core's. `public/` belongs to the
 * merchant, and its favicon stays the storefront's: the admin's icons are
 * imported (`assets.ts`), hashed by the build under `/_astro/`, and the
 * e-mails' are served by a route of the core at a fixed address
 * (`src/pages/brand/[file].ts`).
 *
 * Where they come from: the kit chosen on 19 December 2026 (proposal 4A).
 * `logo.svg`, `favicon.svg`, `favicon.ico` and `icon-full.svg` (the kit's
 * « icône pleine ») are its files as delivered. Every PNG is rendered from one
 * of them at its exact size, the way the kit renders its own: the three app
 * icons from `icon-full.svg`, the two e-mail icons from `favicon.svg`, which is
 * drawn for small sizes.
 */

/** Where the mention leads: the product's page (Damien, 20 December 2026). */
export const POWERED_BY_URL = 'https://studiomaestro.fr/solistashop';

/** The route that serves the e-mails' images. */
export const BRAND_IMAGE_PATH = '/brand/';

/**
 * The e-mails' two images, each a PNG at twice the size it is drawn: the icon
 * beside the shop's name at the top of an e-mail to the merchant, and the one
 * before the mention under a footer.
 *
 * Their names are addresses that e-mails already sent keep pointing at: never
 * rename one, and never hash one. An `/_astro/` address changes with the file,
 * and the old one is gone at the next deploy — and with it the image of every
 * e-mail sent before.
 */
export const EMAIL_ICONS = {
  header: { file: 'icon-64.png', size: 32 },
  mention: { file: 'icon-32.png', size: 16 },
} as const;

export type EmailIcon = keyof typeof EMAIL_ICONS;

/**
 * The absolute address of an e-mail's icon, on the shop's own domain, never a
 * third party's — or null when `origin` is not an http(s) address: a relative
 * address means nothing in an inbox, and the text around the image is written
 * to stand without it, as it does wherever images are blocked.
 */
export function emailIconUrl(origin: string, icon: EmailIcon): string | null {
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  return `${url.origin}${BRAND_IMAGE_PATH}${EMAIL_ICONS[icon].file}`;
}
