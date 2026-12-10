import icon180 from './icons/icon-180.png';
import icon192 from './icons/icon-192.png';
import icon512 from './icons/icon-512.png';
import type { ManifestIcon } from './manifest.ts';

/**
 * The installed page's icons (ADR 0037): the core's own, a bag on the admin's
 * ink, until a shop has its own. PNG because iOS takes no SVG for the home
 * screen. Imported, so the build hashes them under `/_astro/`, which the asset
 * server answers ahead of the Worker: anonymous, cached, and outside
 * `public/`, which belongs to the shop.
 */

/** iOS reads `<link rel="apple-touch-icon">`, not the manifest. */
export const APPLE_TOUCH_ICON = icon180.src;

export const MANIFEST_ICONS: readonly ManifestIcon[] = [
  { src: icon192.src, sizes: '192x192' },
  { src: icon512.src, sizes: '512x512' },
];
