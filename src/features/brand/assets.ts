import faviconIco from './favicon.ico?url&no-inline';
import faviconSvg from './favicon.svg?url&no-inline';
import logo from './logo.svg?url&no-inline';
import appIcon180 from './app-icon-180.png';
import appIcon192 from './app-icon-192.png';
import appIcon512 from './app-icon-512.png';

/**
 * The admin's SolistaShop files (ticket #350), imported so the build publishes
 * them under `/_astro/`, which the asset server answers ahead of the Worker:
 * anonymous, cached, and outside `public/`, which belongs to the shop. An
 * address changes with its file, which is what an `/_astro/` file is for;
 * the e-mails, which keep an address for years, have their own route.
 *
 * The SVGs come in as `?url`: imported plain, Astro makes each a component
 * and writes its markup into the Worker, which only needs the address.
 */

/** The admin tab's icon, so it stands apart from the storefront's beside it. */
export const ADMIN_FAVICON_ICO: string = faviconIco;
export const ADMIN_FAVICON_SVG: string = faviconSvg;

/**
 * The logo of the admin's footer, on the admin's own light paper. Its size is
 * the file's viewBox, written here because a `?url` import carries none
 * (`brand.test.ts` holds the two together).
 */
export const ADMIN_LOGO = { src: logo, width: 414.79, height: 106.5 } as const;

/**
 * The installed page's icons (ADR 0037): the full square, which a home
 * screen rounds itself. PNG because iOS takes no SVG for the home screen.
 */
export const APP_ICONS = {
  180: appIcon180.src,
  192: appIcon192.src,
  512: appIcon512.src,
} as const;
