/**
 * An example set for the theme gallery (ticket #323): what a category's
 * fictional shop holds beyond its catalogue.
 *
 * A set is a directory that lives on Damien's machine only, never in this
 * repository, which knows it by a path. It holds the catalogue, in the
 * contract of `shopctl catalog` (its CSV and photos), and a `set.json` for
 * what the import does not carry: the shop's name and logo, the categories'
 * photo and text, the pages, the menus, the theme's texts, the home's rows,
 * the product put forward, and whether the shop sells alcohol (with the
 * official banner it must show). docs/agents/gallery.md describes the format.
 *
 * Pure: this file judges the document and turns it into SQL statements and
 * the photos to send; load-set.mjs talks to wrangler. A slug names every row
 * the set points at, resolved by the statement itself (`… SELECT id FROM
 * categories WHERE slug = …`), so the plan needs nothing read back from the
 * store and a slug the catalogue does not hold simply writes nothing.
 */
import { readFileSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';
import { integer, integerOrNull, newPublicId, text, textOrNull } from '../../shopctl/src/catalog/sql.mjs';

/** The twelve categories of the study (ticket #322). */
export const CATEGORIES = {
  1: 'Artisanat d’art et objets faits main',
  2: 'Art, illustration et photographie',
  3: 'Mode et textile',
  4: 'Bijoux et accessoires',
  5: 'Épicerie fine et terroir',
  6: 'Vins, bières et spiritueux',
  7: 'Boulangerie, traiteur et commerces de bouche',
  8: 'Cosmétiques, savons et bougies',
  9: 'Maison, déco et seconde main',
  10: 'Fleurs, plantes et jardin',
  11: 'Librairie, papeterie et loisirs créatifs',
  12: 'Enfance, jeux et jouets',
};

export const SET_FILE = 'set.json';
export const DEFAULT_CATALOGUE = 'catalogue.csv';

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
// The theme's own key rules: texts (themeTexts/slots.ts), page models and
// home rows (pageModels/declaration.ts, homeSelections/selections.ts).
const KEY = /^[a-z][a-zA-Z0-9]*(?:[.-][a-zA-Z0-9]+)*$/;
const MODEL_KEY = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const SELECTION_KEY = /^[a-z][a-zA-Z0-9]{0,39}$/;
const MENU_TYPES = new Set(['home', 'catalog', 'page', 'product', 'category']);
const MENU_LOCATIONS = ['header', 'footer'];

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isText = (value) => typeof value === 'string' && value.trim() !== '';

/**
 * Judge a parsed `set.json`. Every problem is reported, with the place it
 * stands, rather than the first one: a set is written by hand, once per
 * category, and a round trip per mistake is what makes it a chore.
 *
 * @returns {{ set: object|null, issues: Array<{ at: string, message: string }> }}
 */
export function judgeSet(doc) {
  const issues = [];
  const fail = (at, message) => issues.push({ at, message });
  if (!isObject(doc)) return { set: null, issues: [{ at: SET_FILE, message: 'le document n’est pas un objet JSON.' }] };

  if (!Number.isInteger(doc.category) || !CATEGORIES[doc.category]) {
    fail('category', 'un numéro de catégorie de 1 à 12 (ticket #322).');
  }
  if (!isText(doc.generator)) {
    fail('generator', 'l’outil qui a produit les photos, et ses conditions d’usage commercial, doivent être notés.');
  }
  if (doc.catalogue !== undefined && !relativePath(doc.catalogue)) fail('catalogue', 'un chemin relatif au jeu.');

  if (!isObject(doc.shop) || !isText(doc.shop.name)) fail('shop.name', 'le nom de la boutique fictive.');
  if (isObject(doc.shop) && doc.shop.logo !== undefined && !relativePath(doc.shop.logo)) {
    fail('shop.logo', 'un chemin relatif au jeu.');
  }
  if (doc.featured !== undefined && !(typeof doc.featured === 'string' && SLUG.test(doc.featured))) {
    fail('featured', 'le slug d’un produit du catalogue.');
  }

  const categories = listOf(doc.categories, 'categories', fail);
  categories.forEach((category, index) => {
    const at = `categories[${index}]`;
    if (!isObject(category) || !SLUG.test(category.slug ?? '')) return fail(`${at}.slug`, 'le slug d’une catégorie du catalogue.');
    if (category.image !== undefined && !relativePath(category.image)) fail(`${at}.image`, 'un chemin relatif au jeu.');
    if (category.name !== undefined && !isText(category.name)) fail(`${at}.name`, 'un nom, ou rien pour celui que l’import tire du slug.');
    if (category.position !== undefined && !(Number.isInteger(category.position) && category.position >= 0)) {
      fail(`${at}.position`, 'un rang entier, 0 ou plus.');
    }
    for (const field of ['description', 'pageText']) {
      if (category[field] !== undefined && typeof category[field] !== 'string') fail(`${at}.${field}`, 'un texte.');
    }
  });

  const pages = listOf(doc.pages, 'pages', fail);
  const pageSlugs = new Set();
  pages.forEach((page, index) => {
    const at = `pages[${index}]`;
    if (!isObject(page)) return fail(at, 'un objet.');
    if (!SLUG.test(page.slug ?? '')) fail(`${at}.slug`, 'un slug de page.');
    else if (pageSlugs.has(page.slug)) fail(`${at}.slug`, `« ${page.slug} » est déjà décrite.`);
    else pageSlugs.add(page.slug);
    if (!isText(page.title)) fail(`${at}.title`, 'un titre.');
    if ((page.body === undefined) === (page.text === undefined)) {
      fail(at, '« body » (un fichier Markdown du jeu) ou « text » (le Markdown lui-même), l’un des deux.');
    }
    if (page.body !== undefined && !relativePath(page.body)) fail(`${at}.body`, 'un chemin relatif au jeu.');
    if (page.text !== undefined && typeof page.text !== 'string') fail(`${at}.text`, 'un texte.');
    if (page.model !== undefined && !(typeof page.model === 'string' && MODEL_KEY.test(page.model))) {
      fail(`${at}.model`, 'la clé d’un modèle de page du thème.');
    }
    if (page.zones !== undefined && !isObject(page.zones)) fail(`${at}.zones`, 'un objet, les zones du modèle.');
    if (page.published !== undefined && typeof page.published !== 'boolean') fail(`${at}.published`, 'vrai ou faux.');
  });

  if (doc.menus !== undefined && !isObject(doc.menus)) fail('menus', 'un objet { header, footer }.');
  const menus = isObject(doc.menus) ? doc.menus : {};
  for (const location of Object.keys(menus)) {
    if (!MENU_LOCATIONS.includes(location)) fail(`menus.${location}`, 'seuls « header » et « footer » existent.');
  }
  for (const location of MENU_LOCATIONS) {
    listOf(menus[location], `menus.${location}`, fail).forEach((item, index) => {
      const at = `menus.${location}[${index}]`;
      if (!isObject(item) || !MENU_TYPES.has(item.type)) return fail(`${at}.type`, 'home, catalog, page, product ou category.');
      const needsSlug = !['home', 'catalog'].includes(item.type);
      if (needsSlug && !SLUG.test(item.slug ?? '')) fail(`${at}.slug`, `le slug de la cible (${item.type}).`);
      if (!needsSlug && item.slug !== undefined) fail(`${at}.slug`, `${item.type} n’a pas de cible.`);
      if (item.label !== undefined && !isText(item.label)) fail(`${at}.label`, 'un libellé, ou rien pour le titre de la cible.');
    });
  }

  if (doc.themeTexts !== undefined && !isObject(doc.themeTexts)) fail('themeTexts', 'un objet { clé: texte }.');
  for (const [key, value] of Object.entries(isObject(doc.themeTexts) ? doc.themeTexts : {})) {
    if (!KEY.test(key)) fail(`themeTexts.${key}`, 'la clé d’un texte du thème.');
    else if (typeof value !== 'string') fail(`themeTexts.${key}`, 'un texte.');
  }

  if (doc.homeSelections !== undefined && !isObject(doc.homeSelections)) fail('homeSelections', 'un objet { clé: rangée }.');
  for (const [key, row] of Object.entries(isObject(doc.homeSelections) ? doc.homeSelections : {})) {
    const at = `homeSelections.${key}`;
    if (!SELECTION_KEY.test(key)) {
      fail(at, 'la clé d’une sélection du thème.');
      continue;
    }
    if (!isObject(row) || (row.category === undefined) === (row.tag === undefined)) {
      fail(at, '« category » (un slug) ou « tag » (une étiquette), l’un des deux.');
      continue;
    }
    if (row.category !== undefined && !SLUG.test(row.category)) fail(`${at}.category`, 'le slug d’une catégorie.');
    if (row.tag !== undefined && !isText(row.tag)) fail(`${at}.tag`, 'une étiquette.');
    if (row.sort !== undefined && !['newest', 'category'].includes(row.sort)) fail(`${at}.sort`, 'newest ou category.');
    if (row.title !== undefined && typeof row.title !== 'string') fail(`${at}.title`, 'un texte.');
  }

  // A shop that sells alcohol shows the official banner, a file no one may
  // redraw (ADR 0039): the set carries it, as a shop's public/ does, and the
  // capture serves it where the Worker looks for it.
  if (doc.alcohol !== undefined && !(isObject(doc.alcohol) && relativePath(doc.alcohol.banner))) {
    fail('alcohol.banner', 'le chemin, relatif au jeu, du bandeau officiel d’interdiction de vente aux mineurs (ADR 0039).');
  }
  if (issues.length > 0) return { set: null, issues };
  return {
    set: {
      category: doc.category,
      generator: doc.generator.trim(),
      catalogue: doc.catalogue ?? DEFAULT_CATALOGUE,
      shop: { name: doc.shop.name.trim(), logo: doc.shop.logo ?? null },
      featured: doc.featured ?? null,
      categories,
      pages,
      menus: { header: menus.header ?? null, footer: menus.footer ?? null },
      themeTexts: doc.themeTexts ?? {},
      homeSelections: doc.homeSelections ?? {},
      alcohol: doc.alcohol === undefined ? null : { banner: doc.alcohol.banner },
    },
    issues,
  };
}

function listOf(value, at, fail) {
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    fail(at, 'une liste.');
    return [];
  }
  return value;
}

function relativePath(value) {
  return typeof value === 'string' && value !== '' && !isAbsolute(value) && !value.split(/[\\/]/).includes('..');
}

/** The photos a page's Markdown takes from the set: `![…](photos/x.jpg)`, a
 *  path of the set rather than an address. Anything else is left as written. */
export function pageImagePaths(markdown) {
  const paths = [];
  for (const match of markdown.matchAll(/!\[[^\]]*\]\(\s*([^)\s]+)(?:\s+"[^"]*")?\s*\)/g)) {
    const path = match[1];
    if (/^[a-z][a-z0-9+.-]*:/i.test(path) || path.startsWith('/')) continue;
    if (!paths.includes(path)) paths.push(path);
  }
  return paths;
}

/**
 * The set's complement as statements and uploads.
 *
 * `readImage(path)` is `readCatalogImage` bound to the set's directory: the
 * same reading, cleaning and keying as the catalogue's photos, so a photo
 * used by a product and a category is one object. `readText(path)` reads a
 * page's Markdown. Both are parameters so that this stays pure.
 *
 * @returns {{ statements: string[], uploads: object[], issues: Array<{ at: string, message: string }> }}
 */
export function planComplement(set, { readImage, readText }) {
  const statements = [];
  const uploads = new Map();
  const issues = [];

  /** One photo of the set → its media key, written once. */
  const media = (path, at) => {
    const read = readImage(path);
    if (!read.ok) {
      issues.push({ at, message: read.error });
      return null;
    }
    const photo = read.media;
    if (!uploads.has(photo.key)) {
      uploads.set(photo.key, photo);
      statements.push(
        `INSERT INTO media (image_key, original_name, mime_type, size_bytes, width, height, public_id, metadata)\n` +
          `  SELECT ${text(photo.key)}, ${text(photo.original_name)}, ${text(photo.mime_type)}, ${integer(photo.size_bytes)}, ` +
          `${integerOrNull(photo.dimensions?.width ?? null)}, ${integerOrNull(photo.dimensions?.height ?? null)}, ${newPublicId('med')}, 'clean'\n` +
          `   WHERE NOT EXISTS (SELECT 1 FROM media WHERE image_key = ${text(photo.key)});`,
      );
    }
    return photo.key;
  };
  const setting = (key, valueSql) =>
    statements.push(`INSERT OR REPLACE INTO settings (key, value) ${valueSql.startsWith('SELECT') ? valueSql : `VALUES (${text(key)}, ${valueSql})`};`);

  // ── The shop ───────────────────────────────────────────────────────────────
  setting('setup_complete', text('1'));
  setting('store_name', text(set.shop.name));
  if (set.shop.logo) {
    const key = media(set.shop.logo, 'shop.logo');
    if (key) setting('logo_image_key', text(key));
  }
  if (set.featured) {
    setting('featured_product', `SELECT 'featured_product', CAST(id AS TEXT) FROM products WHERE slug = ${text(set.featured)}`);
  }

  // ── Categories: what the import does not carry ─────────────────────────────
  set.categories.forEach((category, index) => {
    const assignments = [];
    if (category.name !== undefined) assignments.push(`name = ${text(category.name.trim())}`);
    if (category.position !== undefined) assignments.push(`position = ${integer(category.position)}`);
    if (category.description !== undefined) assignments.push(`description = ${textOrNull(category.description || null)}`);
    if (category.pageText !== undefined) assignments.push(`page_text = ${textOrNull(category.pageText || null)}`);
    if (category.image !== undefined) {
      const key = media(category.image, `categories[${index}].image`);
      if (key) assignments.push(`image_key = ${text(key)}`);
    }
    if (assignments.length > 0) {
      statements.push(`UPDATE categories SET ${assignments.join(', ')}, updated_at = datetime('now') WHERE slug = ${text(category.slug)};`);
    }
  });

  // ── Pages, their photos becoming the shop's ────────────────────────────────
  set.pages.forEach((page, index) => {
    const at = `pages[${index}]`;
    let body = page.text;
    if (page.body !== undefined) {
      const read = readText(page.body);
      if (!read.ok) {
        issues.push({ at: `${at}.body`, message: read.error });
        return;
      }
      body = read.text;
    }
    const keys = [];
    for (const path of pageImagePaths(body)) {
      const key = media(path, `${at} (${path})`);
      if (!key) continue;
      keys.push(key);
      body = body.split(`](${path}`).join(`](/images/${key}`);
    }
    const published = page.published === false ? 0 : 1;
    const zones = JSON.stringify(page.zones ?? {});
    statements.push(
      `INSERT INTO pages (title, slug, body_markdown, published, public_id, model, zones) VALUES ` +
        `(${text(page.title)}, ${text(page.slug)}, ${text(body)}, ${published}, ${newPublicId('page')}, ${text(page.model ?? '')}, ${text(zones)})\n` +
        `  ON CONFLICT(slug) DO UPDATE SET title = excluded.title, body_markdown = excluded.body_markdown, ` +
        `published = excluded.published, model = excluded.model, zones = excluded.zones, updated_at = datetime('now');`,
    );
    for (const key of keys) {
      statements.push(
        `INSERT OR IGNORE INTO page_media (page_id, media_id) SELECT p.id, m.id FROM pages p, media m ` +
          `WHERE p.slug = ${text(page.slug)} AND m.image_key = ${text(key)};`,
      );
    }
  });

  // ── Menus: replaced whole, when the set describes them ─────────────────────
  for (const location of MENU_LOCATIONS) {
    const items = set.menus[location];
    if (!items) continue;
    statements.push(`DELETE FROM menu_items WHERE location = ${text(location)};`);
    items.forEach((item, position) => {
      const label = textOrNull(item.label ?? null);
      if (item.type === 'home' || item.type === 'catalog') {
        statements.push(
          `INSERT INTO menu_items (location, target_type, target_id, label, position) VALUES (${text(location)}, ${text(item.type)}, NULL, ${label}, ${position});`,
        );
        return;
      }
      const table = { page: 'pages', product: 'products', category: 'categories' }[item.type];
      statements.push(
        `INSERT INTO menu_items (location, target_type, target_id, label, position) ` +
          `SELECT ${text(location)}, ${text(item.type)}, id, ${label}, ${position} FROM ${table} WHERE slug = ${text(item.slug)};`,
      );
    });
  }

  // ── The theme's texts and the home's rows ──────────────────────────────────
  for (const [key, value] of Object.entries(set.themeTexts)) {
    statements.push(`INSERT OR REPLACE INTO theme_texts (key, value) VALUES (${text(key)}, ${text(value)});`);
  }
  for (const [key, row] of Object.entries(set.homeSelections)) {
    const sort = text(row.sort ?? 'newest');
    const title = textOrNull(row.title ?? null);
    statements.push(`DELETE FROM home_selections WHERE key = ${text(key)};`);
    statements.push(
      row.tag !== undefined
        ? `INSERT INTO home_selections (key, tag, category_id, sort, title) VALUES (${text(key)}, ${text(row.tag)}, NULL, ${sort}, ${title});`
        : `INSERT INTO home_selections (key, tag, category_id, sort, title) SELECT ${text(key)}, NULL, id, ${sort}, ${title} FROM categories WHERE slug = ${text(row.category)};`,
    );
  }

  return { statements, uploads: [...uploads.values()], issues };
}

/** `readText` for a set on disk: a Markdown file inside the set, as UTF-8. */
export function setTextReader(root) {
  return (path) => {
    const full = resolve(root, path);
    if (relative(root, full).startsWith('..')) return { ok: false, error: `« ${path} » sort du jeu.` };
    try {
      return { ok: true, text: readFileSync(full, 'utf8') };
    } catch {
      return { ok: false, error: `fichier introuvable : « ${path} ».` };
    }
  };
}
