/**
 * The manifest that makes the admin's « Mobile » section installable on a
 * phone's home screen (ADR 0037, ticket #290).
 *
 * Asked for without a cookie — a browser fetches a manifest anonymously — so
 * it sits outside the admin's door, and says nothing a shopper could not read
 * on the storefront: the shop's name, the section's address, the icons.
 * `scope: /admin/` keeps the login page, where the installed page signs in,
 * inside the application rather than in a browser tab.
 *
 * Pure: the route passes the name and the icons' built addresses.
 */

/** Where the installed page opens. */
export const MOBILE_START_URL = '/admin/mobile';

/** The admin's paper and ink (src/styles/admin.css): the splash and the status bar. */
export const MOBILE_BACKGROUND = '#faf8f4';
export const MOBILE_THEME_COLOR = '#faf8f4';

export interface ManifestIcon {
  src: string;
  /** « 192x192 ». */
  sizes: string;
}

export function webManifest(storeName: string, icons: readonly ManifestIcon[]) {
  const name = storeName.trim() || 'SolistaShop';
  return {
    id: MOBILE_START_URL,
    name,
    short_name: name,
    lang: 'fr',
    dir: 'ltr',
    start_url: MOBILE_START_URL,
    scope: '/admin/',
    display: 'standalone',
    orientation: 'portrait',
    background_color: MOBILE_BACKGROUND,
    theme_color: MOBILE_THEME_COLOR,
    // One file serves both purposes: the glyph sits in the centre of a full
    // square, inside the safe zone a maskable icon is cut to.
    icons: icons.flatMap((icon) =>
      (['any', 'maskable'] as const).map((purpose) => ({ src: icon.src, sizes: icon.sizes, type: 'image/png', purpose })),
    ),
  };
}
