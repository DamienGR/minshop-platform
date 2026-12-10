/**
 * The photos taken and not yet given to a product (ADR 0037, ticket #290).
 *
 * Each photo goes to the library the moment it is taken, before the merchant
 * has chosen its product, and what came back (its `med_` and its address) is
 * kept in the phone's local storage until a product takes it. iOS may reload
 * the page when the camera hands back, and `beforeunload` is not reliable
 * there: what was only in the page would be lost. What is in this list is
 * not — only the photo in flight is.
 *
 * Pure, and imported by the page's own script. Whatever local storage holds is
 * read as untrusted: an entry that is not a library photo is dropped, never
 * sent.
 */

/** The local storage key. Versioned: a later shape starts empty, never misread. */
export const TRAY_STORAGE_KEY = 'minshop.mobile.tray.v1';

/** More than a merchant takes for one product, and a bound on what is kept. */
export const TRAY_LIMIT = 30;

/** A photo in the library, waiting for its product. */
export interface TrayPhoto {
  /** Its `med_` public ID, the form's value. */
  id: string;
  /** Its storage key, which tells it apart in a product's gallery. */
  key: string;
  /** Where it is shown: `/images/…`, or the shop's image domain. */
  url: string;
  /** The name it was sent under, for the label. */
  name: string;
}

const MEDIA_ID = /^med_[0-9a-z]{6,40}$/;
const MEDIA_KEY = /^[\w./-]{1,300}$/;

function isSafeUrl(url: string): boolean {
  if (url.startsWith('/') && !url.startsWith('//')) return true;
  try {
    return new URL(url).protocol === 'https:';
  } catch {
    return false;
  }
}

function readPhoto(value: unknown): TrayPhoto | null {
  if (!value || typeof value !== 'object') return null;
  const { id, key, url, name } = value as Record<string, unknown>;
  if (typeof id !== 'string' || !MEDIA_ID.test(id)) return null;
  if (typeof key !== 'string' || !MEDIA_KEY.test(key) || key.includes('..')) return null;
  if (typeof url !== 'string' || url.length > 2000 || !isSafeUrl(url)) return null;
  return { id, key, url, name: typeof name === 'string' ? name.slice(0, 200) : '' };
}

/** The list local storage holds: its valid photos, once each, oldest first. */
export function parseTray(raw: string | null | undefined): TrayPhoto[] {
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const photos: TrayPhoto[] = [];
  for (const entry of parsed) {
    const photo = readPhoto(entry);
    if (photo && !photos.some((p) => p.id === photo.id)) photos.push(photo);
  }
  return photos.slice(-TRAY_LIMIT);
}

export function serializeTray(photos: readonly TrayPhoto[]): string {
  return JSON.stringify(photos.slice(-TRAY_LIMIT));
}

/** The list with `photo` at its end, once. */
export function addToTray(photos: readonly TrayPhoto[], photo: TrayPhoto): TrayPhoto[] {
  return [...photos.filter((p) => p.id !== photo.id), photo].slice(-TRAY_LIMIT);
}

/** The list without the photo `id`: abandoned by the merchant. */
export function removeFromTray(photos: readonly TrayPhoto[], id: string): TrayPhoto[] {
  return photos.filter((p) => p.id !== id);
}

/**
 * The list without the photos a product's gallery now holds. The product page
 * says which keys its gallery has; whatever path took a photo there, it leaves
 * the list.
 */
export function withoutKeys(photos: readonly TrayPhoto[], keys: Iterable<string>): TrayPhoto[] {
  const taken = new Set(keys);
  return photos.filter((p) => !taken.has(p.key));
}
