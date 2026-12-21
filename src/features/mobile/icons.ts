import { APP_ICONS } from '../brand/assets.ts';
import type { ManifestIcon } from './manifest.ts';

/**
 * The installed page's icons (ADR 0037): the SolistaShop icon, the full
 * square, since ticket #350 (`src/features/brand/`). PNG because iOS takes no
 * SVG for the home screen. Imported, so the build hashes them under
 * `/_astro/`, which the asset server answers ahead of the Worker: anonymous,
 * cached, and outside `public/`, which belongs to the shop.
 */

/** iOS reads `<link rel="apple-touch-icon">`, not the manifest. */
export const APPLE_TOUCH_ICON = APP_ICONS[180];

export const MANIFEST_ICONS: readonly ManifestIcon[] = [
  { src: APP_ICONS[192], sizes: '192x192' },
  { src: APP_ICONS[512], sizes: '512x512' },
];
