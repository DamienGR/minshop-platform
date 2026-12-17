/**
 * The gallery's example sets (ticket #323): the document's rules, and the
 * complement's SQL against the real migrations (test/helpers/gallery-sqlite.mjs).
 * The loader's wrangler side is the catalogue's, tested there.
 */
import { describe, expect, it, vi } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { deflateSync } from 'node:zlib';

import { CATEGORIES, judgeSet, pageImagePaths, planComplement } from '../../scripts/gallery/set.mjs';
import { scratchDir } from '../helpers/scratch.mjs';

vi.setConfig({ testTimeout: 60_000 });

const ROOT = new URL('../../', import.meta.url).pathname;
const RUNNER = resolve(ROOT, 'test/helpers/gallery-sqlite.mjs');

/** A PNG of the given size: distinct sizes are distinct photos (and keys). */
function png(width, height) {
  const table = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    let crc = 0xffffffff;
    for (const byte of body) crc = table[(crc ^ byte) & 0xff] ^ (crc >>> 8);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const checksum = Buffer.alloc(4);
    checksum.writeUInt32BE((crc ^ 0xffffffff) >>> 0);
    return Buffer.concat([length, body, checksum]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(Buffer.alloc(height * (1 + width * 3)))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const CSV = [
  'sku,product,name,slug,description,variant_group,variant,price,stock,categories,tags,images',
  'CONF-ABR,,Confiture d’abricot,confiture-abricot,Abricots du Roussillon.,,,6.50,40,confitures,nouveau,photos/abricot.png',
  'MIEL,,Miel de châtaignier,miel-chataignier,Récolté en Cévennes.,,,9.80,25,miels,,photos/miel.png',
  'COFFRET-S,COFFRET,Coffret découverte,coffret-decouverte,Trois pots.,Taille,Petit,24.00,10,confitures|miels,,photos/coffret.png',
  'COFFRET-L,COFFRET,,,,,Grand,39.00,5,,,',
].join('\n');

const SET = {
  category: 5,
  generator: 'Outil d’essai, images de test sans valeur',
  shop: { name: 'Maison Vernet', logo: 'photos/logo.png' },
  featured: 'miel-chataignier',
  categories: [
    { slug: 'confitures', name: 'Confitures & gelées', description: 'Cuites en chaudron.', image: 'photos/c-confitures.png', position: 1 },
    { slug: 'miels', pageText: 'Nos ruches sont en Cévennes.' },
  ],
  pages: [
    { slug: 'la-marque', title: 'La marque', body: 'pages/la-marque.md', model: 'marque', zones: { accroche: 'Depuis 1987.' } },
    { slug: 'mentions-legales', title: 'Mentions légales', text: 'Maison Vernet, société fictive.' },
  ],
  menus: {
    header: [{ type: 'home' }, { type: 'category', slug: 'confitures' }, { type: 'page', slug: 'la-marque', label: 'Notre histoire' }],
    footer: [{ type: 'page', slug: 'mentions-legales' }, { type: 'product', slug: 'absent-du-catalogue' }],
  },
  themeTexts: { 'hero.title': 'Le goût du Roussillon' },
  homeSelections: { nouveautes: { tag: 'nouveau', title: 'Nouveautés' }, coffrets: { category: 'miels', sort: 'category' } },
};

/** A set on disk: its CSV, its photos, its pages and its set.json. */
function writeSet(doc = SET) {
  const dir = scratchDir('minshop-gallery-set-');
  const files = {
    'catalogue.csv': `${CSV}\n`,
    'set.json': JSON.stringify(doc, null, 2),
    'pages/la-marque.md': 'Tout commence au verger.\n\n![Le verger](photos/verger.png "gauche")\n\n![Le logo](https://exemple.test/x.png)\n',
    'photos/abricot.png': png(3, 2),
    'photos/miel.png': png(4, 2),
    'photos/coffret.png': png(5, 2),
    'photos/logo.png': png(6, 2),
    'photos/c-confitures.png': png(7, 2),
    'photos/verger.png': png(8, 2),
  };
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), content);
  }
  return dir;
}

function scenario(input) {
  const result = spawnSync('node', ['--experimental-sqlite', '--experimental-strip-types', '--no-warnings', RUNNER], {
    input: JSON.stringify(input),
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  });
  if (!result.stdout) throw new Error(`the SQLite runner produced nothing: ${result.stderr}`);
  const output = JSON.parse(result.stdout);
  if (output.error) throw new Error(`${output.error}\n${output.stack}`);
  return output;
}

describe('a set’s document (ticket #323)', () => {
  it('accepts the witness set and fills its defaults', () => {
    const { set, issues } = judgeSet(SET);
    expect(issues).toEqual([]);
    expect(set.catalogue).toBe('catalogue.csv');
    expect(set.menus.header).toHaveLength(3);
    expect(CATEGORIES[set.category]).toBe('Épicerie fine et terroir');
  });

  it('names every problem, with where it stands', () => {
    const { set, issues } = judgeSet({
      category: 13,
      shop: { logo: '/etc/logo.png' },
      catalogue: '../ailleurs.csv',
      categories: [{ slug: 'Pas Un Slug' }],
      pages: [{ slug: 'a', title: 'A' }, { slug: 'a', title: 'B', text: 'x', body: 'b.md' }],
      menus: { header: [{ type: 'home', slug: 'x' }, { type: 'page' }], aside: [] },
      themeTexts: { 'Mauvaise clé': 'x' },
      homeSelections: { rangee: { category: 'a', tag: 'b' } },
    });
    expect(set).toBeNull();
    expect(issues.map((issue) => issue.at)).toEqual([
      'category',
      'generator',
      'catalogue',
      'shop.name',
      'shop.logo',
      'categories[0].slug',
      'pages[0]',
      'pages[1].slug',
      'pages[1]',
      'menus.aside',
      'menus.header[0].slug',
      'menus.header[1].slug',
      'themeTexts.Mauvaise clé',
      'homeSelections.rangee',
    ]);
  });

  it('takes the official banner of a shop that sells alcohol, and nothing else for it (ADR 0039)', () => {
    expect(judgeSet(SET).set.alcohol).toBeNull();
    expect(judgeSet({ ...SET, alcohol: { banner: 'photos/bandeau-mineurs.png' } }).set.alcohol).toEqual({
      banner: 'photos/bandeau-mineurs.png',
    });
    for (const alcohol of [true, {}, { banner: '/etc/bandeau.png' }, { banner: '../bandeau.png' }]) {
      const { set, issues } = judgeSet({ ...SET, alcohol });
      expect(set, JSON.stringify(alcohol)).toBeNull();
      expect(issues).toEqual([{ at: 'alcohol.banner', message: expect.stringContaining('bandeau officiel') }]);
    }
  });
  it('insists on the tool the photos come from', () => {
    const { issues } = judgeSet({ ...SET, generator: '  ' });
    expect(issues).toEqual([{ at: 'generator', message: expect.stringContaining('usage commercial') }]);
  });

  it('takes a page’s photos from the set, and leaves addresses alone', () => {
    expect(pageImagePaths('![a](photos/a.jpg)\n![b](photos/b.jpg "droite") ![c](/images/media/c.jpg) ![d](https://x.test/d.png) ![a](photos/a.jpg)')).toEqual([
      'photos/a.jpg',
      'photos/b.jpg',
    ]);
  });

  it('reports a photo it cannot read rather than writing a broken row', () => {
    const { set } = judgeSet(SET);
    const plan = planComplement(set, {
      readImage: (path) => (path === 'photos/logo.png' ? { ok: false, error: 'image introuvable' } : { ok: true, media: { key: `media/${path}`, original_name: path, mime_type: 'image/png', size_bytes: 1, dimensions: null } }),
      readText: () => ({ ok: true, text: 'Corps.' }),
    });
    expect(plan.issues).toEqual([{ at: 'shop.logo', message: 'image introuvable' }]);
    expect(plan.statements.some((statement) => statement.includes('logo_image_key'))).toBe(false);
  });
});

describe('a set loaded against the real migrations', () => {
  it('gives a complete shop: name, logo, categories, pages, menus, texts, rows, the product put forward', () => {
    const output = scenario({
      setDir: writeSet(),
      queries: {
        settings: "SELECT key, value FROM settings WHERE key IN ('setup_complete', 'store_name', 'logo_image_key', 'featured_product') ORDER BY key",
        featured: "SELECT id FROM products WHERE slug = 'miel-chataignier'",
        categories: 'SELECT slug, name, description, page_text, image_key, position FROM categories ORDER BY slug',
        media: 'SELECT image_key FROM media ORDER BY image_key',
        pages: "SELECT slug, title, body_markdown, published, model, zones FROM pages WHERE slug IN ('la-marque', 'mentions-legales') ORDER BY slug",
        pageMedia: "SELECT m.image_key FROM page_media pm JOIN pages p ON p.id = pm.page_id JOIN media m ON m.id = pm.media_id WHERE p.slug = 'la-marque'",
        menus: `SELECT location, target_type, label, position,
                  COALESCE((SELECT slug FROM categories WHERE id = target_id AND target_type = 'category'),
                           (SELECT slug FROM pages WHERE id = target_id AND target_type = 'page')) AS target
                FROM menu_items ORDER BY location DESC, position`,
        texts: 'SELECT key, value FROM theme_texts',
        selections: 'SELECT s.key, s.tag, c.slug AS category, s.sort, s.title FROM home_selections s LEFT JOIN categories c ON c.id = s.category_id ORDER BY s.key',
      },
    });
    expect(output.issues).toEqual([]);
    const q = output.queries;
    const logoKey = q.settings.find((row) => row.key === 'logo_image_key').value;

    expect(q.settings.map((row) => row.key)).toEqual(['featured_product', 'logo_image_key', 'setup_complete', 'store_name']);
    expect(q.settings.find((row) => row.key === 'store_name').value).toBe('Maison Vernet');
    expect(q.settings.find((row) => row.key === 'featured_product').value).toBe(String(q.featured[0].id));
    expect(q.media.map((row) => row.image_key)).toContain(logoKey);

    const confitures = q.categories.find((row) => row.slug === 'confitures');
    expect(confitures).toMatchObject({ name: 'Confitures & gelées', description: 'Cuites en chaudron.', position: 1 });
    expect(q.media.map((row) => row.image_key)).toContain(confitures.image_key);
    expect(q.categories.find((row) => row.slug === 'miels')).toMatchObject({ name: 'Miels', page_text: 'Nos ruches sont en Cévennes.' });

    const brand = q.pages.find((row) => row.slug === 'la-marque');
    expect(brand).toMatchObject({ published: 1, model: 'marque', zones: '{"accroche":"Depuis 1987."}' });
    expect(brand.body_markdown).toMatch(/!\[Le verger\]\(\/images\/media\/[0-9a-f]{20}\.png "gauche"\)/);
    expect(brand.body_markdown).toContain('https://exemple.test/x.png');
    expect(q.pageMedia).toHaveLength(1);
    // A legal page of migration 0040, written over and published.
    expect(q.pages.find((row) => row.slug === 'mentions-legales')).toMatchObject({ published: 1, body_markdown: 'Maison Vernet, société fictive.' });

    // In order; a target the catalogue does not hold writes nothing.
    expect(q.menus).toEqual([
      { location: 'header', target_type: 'home', label: null, position: 0, target: null },
      { location: 'header', target_type: 'category', label: null, position: 1, target: 'confitures' },
      { location: 'header', target_type: 'page', label: 'Notre histoire', position: 2, target: 'la-marque' },
      { location: 'footer', target_type: 'page', label: null, position: 0, target: 'mentions-legales' },
    ]);
    expect(q.texts).toEqual([{ key: 'hero.title', value: 'Le goût du Roussillon' }]);
    expect(q.selections).toEqual([
      { key: 'coffrets', tag: null, category: 'miels', sort: 'category', title: null },
      { key: 'nouveautes', tag: 'nouveau', category: null, sort: 'newest', title: 'Nouveautés' },
    ]);
    // The logo, the category's photo and the page's: sent once each.
    expect(output.uploads).toHaveLength(3);
  });
});
