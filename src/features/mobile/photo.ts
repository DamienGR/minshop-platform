/**
 * How the phone prepares a photo before it leaves (ADR 0037, ticket #290).
 *
 * The page redraws each photo on a canvas and sends the canvas, never the
 * file the camera wrote: 2048 pixels on the longest side, never enlarged, in
 * JPEG. Drawing is what does the work — the browser applies the photo's
 * orientation as it draws, the metadata (the GPS position among it) stays
 * behind with the original, a 48-megapixel photo comes down to a few hundred
 * kilobytes under the server's 5 MB, and a HEIC that Safari can read leaves
 * as a JPEG. JPEG because Safari does not encode WebP from a canvas.
 *
 * Pure, and imported by the page's own script: no `t()` here, the catalog
 * stays on the server.
 */

/** The longest side of a photo the phone sends, in pixels. */
export const PHOTO_MAX_EDGE = 2048;

/** `canvas.toBlob()` quality for the JPEG the phone sends. */
export const PHOTO_JPEG_QUALITY = 0.85;

export interface PhotoSize {
  width: number;
  height: number;
}

/**
 * The size to draw a `width`×`height` photo at: scaled down so its longest
 * side is `max`, never scaled up. Null when the browser read no size at all
 * (a photo it could not decode), which the page reports as unreadable.
 *
 * Each side is at least one pixel: a panorama 20 000 × 300 still draws.
 */
export function fitWithin(width: number, height: number, max = PHOTO_MAX_EDGE): PhotoSize | null {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 1 || height < 1) return null;
  const longest = Math.max(width, height);
  if (longest <= max) return { width: Math.round(width), height: Math.round(height) };
  const scale = max / longest;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/**
 * The name the prepared photo is sent under: the camera's own name, with the
 * extension of what it now is. Médias shows it, so `IMG_2041.HEIC` stays
 * recognisable as `IMG_2041.jpg`.
 */
export function jpegFileName(name: string): string {
  const base = name
    .trim()
    .replace(/[/\\]/g, '')
    .replace(/\.[^.]*$/, '');
  return `${base || 'photo'}.jpg`;
}
