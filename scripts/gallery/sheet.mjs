/**
 * The gallery's captures (ticket #324), the pure half: a theme's sheet, the
 * fixed list of views, the pages a set gives them, and the manifest the
 * gallery page (#325) reads. capture.mjs builds, serves and photographs.
 */
import { CATEGORIES } from './set.mjs';

/** A library theme's sheet, in its folder: what the gallery says about it.
 *  Not copied into a shop's theme by `shopctl new --from-theme`. */
export const GALLERY_SHEET = 'gallery.json';

/** The manifest written beside the images. */
export const MANIFEST_FILE = 'manifest.json';
export const MANIFEST_VERSION = 1;

const SET_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const DESCRIPTION_MAX = 200;

/** Desk and phone, both at scale 2 (ticket #324). */
export const DEVICES = [
  { id: 'bureau', width: 1440, height: 900, mobile: false },
  { id: 'telephone', width: 390, height: 844, mobile: true },
];
export const SCALE = 2;

/** The views, in the order the gallery shows them. `path` takes the set's
 *  targets; `full` is the whole page rather than its first screen. */
export const VIEWS = [
  { id: 'accueil', label: 'Accueil', path: () => '/' },
  { id: 'accueil-complet', label: 'Accueil, page entière', path: () => '/', full: true },
  { id: 'categorie', label: 'Catégorie', path: (t) => `/categories/${t.category}` },
  { id: 'produit', label: 'Fiche produit', path: (t) => `/products/${t.product}` },
  { id: 'marque', label: 'La marque', path: (t) => `/pages/${t.brand}` },
  { id: 'panier', label: 'Panier ouvert', path: (t) => `/products/${t.product}`, cart: true },
];

/** The brand page a set must hold: the theme is shown telling a story. */
export const BRAND_PAGE = 'la-marque';

/** WebP stops at 16 383 pixels a side: a longer page is scaled down whole. */
export const WEBP_MAX = 16383;

/** A view's thumbnail, for the gallery page's cards and lists: a hundred
 *  captures at full size would make it heavy (ticket #325). */
export const THUMB_WIDTH = 720;

const isText = (value) => typeof value === 'string' && value.trim() !== '';

/**
 * Judge a theme's `gallery.json`.
 *
 * @returns {{ sheet: object|null, issues: Array<{ at: string, message: string }> }}
 */
export function judgeSheet(doc) {
  const issues = [];
  const fail = (at, message) => issues.push({ at, message });
  if (doc === null || typeof doc !== 'object' || Array.isArray(doc)) {
    return { sheet: null, issues: [{ at: GALLERY_SHEET, message: 'le document n’est pas un objet JSON.' }] };
  }
  if (!isText(doc.name)) fail('name', 'le nom affiché du thème.');
  if (!Number.isInteger(doc.category) || !CATEGORIES[doc.category]) fail('category', 'un numéro de catégorie de 1 à 12 (ticket #322).');
  if (!isText(doc.ambiance)) fail('ambiance', 'l’ambiance, en quelques mots.');
  if (!isText(doc.description)) fail('description', 'une phrase qui présente le thème.');
  else if (doc.description.trim().length > DESCRIPTION_MAX) fail('description', `une phrase, ${DESCRIPTION_MAX} caractères au plus.`);
  if (!(typeof doc.set === 'string' && SET_NAME.test(doc.set))) fail('set', 'le nom du dossier du jeu d’exemple, dans le dossier des jeux.');
  if (issues.length > 0) return { sheet: null, issues };
  return {
    sheet: {
      name: doc.name.trim(),
      category: doc.category,
      ambiance: doc.ambiance.trim(),
      description: doc.description.trim(),
      set: doc.set,
    },
    issues,
  };
}

/**
 * The pages a set gives the views: its first category, the product it puts
 * forward, its brand page. A set that lacks one cannot be photographed whole.
 */
export function captureTargets(set, sheet) {
  const issues = [];
  if (set.category !== sheet.category) {
    issues.push(`le jeu est de la catégorie ${set.category}, le thème de la catégorie ${sheet.category}.`);
  }
  const category = set.categories[0]?.slug;
  if (!category) issues.push('le jeu ne décrit aucune catégorie (« categories »).');
  if (!set.featured) issues.push('le jeu ne met aucun produit en avant (« featured »).');
  if (!set.pages.some((page) => page.slug === BRAND_PAGE && page.published !== false)) {
    issues.push(`le jeu n’a pas de page « ${BRAND_PAGE} » publiée.`);
  }
  if (issues.length > 0) return { targets: null, issues };
  return { targets: { category, product: set.featured, brand: BRAND_PAGE }, issues };
}

/** `<theme>/<view>-<width>.webp`, the width the viewport's (ticket #324). */
export function viewFile(theme, view, device) {
  return `${theme}/${view.id}-${device.width}.webp`;
}

/** `<theme>/<view>-<width>-vignette.webp`, the capture's thumbnail. */
export function thumbFile(theme, view, device) {
  return `${theme}/${view.id}-${device.width}-vignette.webp`;
}

/** The size a capture is written at: itself, or scaled down to fit WebP. */
export function fitWebp(width, height) {
  const ratio = Math.min(1, WEBP_MAX / width, WEBP_MAX / height);
  return { width: Math.round(width * ratio), height: Math.round(height * ratio) };
}

/** The thumbnail's size: THUMB_WIDTH wide at most, and within WebP. */
export function fitThumb(width, height) {
  const ratio = Math.min(1, THUMB_WIDTH / width, WEBP_MAX / height);
  return { width: Math.round(width * ratio), height: Math.round(height * ratio) };
}

/** One theme's entry of the manifest, with the core it was photographed on:
 *  a run of one theme leaves the others as an earlier core drew them. */
export function manifestEntry(theme, sheet, shots, core) {
  return {
    id: theme,
    core,
    name: sheet.name,
    category: sheet.category,
    categoryName: CATEGORIES[sheet.category],
    ambiance: sheet.ambiance,
    description: sheet.description,
    views: shots.map((shot) => ({
      view: shot.view,
      label: VIEWS.find((view) => view.id === shot.view)?.label ?? shot.view,
      device: shot.device,
      file: shot.file,
      width: shot.width,
      height: shot.height,
      thumb: shot.thumb,
    })),
  };
}

/**
 * The manifest after a run: the themes it photographed replace their entry,
 * the others stay as the last run left them. Ordered by category, then name,
 * so that a run changes only the lines of what it photographed.
 */
export function mergeManifest(previous, entries, core) {
  const kept = (previous?.themes ?? []).filter((theme) => !entries.some((entry) => entry.id === theme.id));
  const themes = [...kept, ...entries].sort((a, b) => a.category - b.category || a.name.localeCompare(b.name, 'fr') || a.id.localeCompare(b.id));
  return { version: MANIFEST_VERSION, core, themes };
}
