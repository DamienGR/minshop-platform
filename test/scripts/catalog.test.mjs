import { describe, expect, it, vi } from 'vitest';

// .mjs for the same reason as its neighbours: tsconfig pins `types` to the
// Cloudflare types, so node builtins have no declarations in a .ts file here.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { deflateSync } from 'node:zlib';
import { dirname, join, resolve } from 'node:path';

import { CsvError, parseCsv, parseCsvRecords, sniffDelimiter } from '../../shopctl/src/catalog/csv.mjs';
import * as workerOptions from '../../src/features/products/options.ts';
import {
  COLUMNS,
  COLUMN_ALIASES,
  MAX_COMBINATIONS,
  NET_UNITS,
  OPTION_TEXT_MAX,
  variantLabel,
  buildCatalogue,
  normalizeTags,
  parseCount,
  parseNetQuantity,
  parsePrice,
  seoText,
  slugify,
  templateHeader,
} from '../../shopctl/src/catalog/contract.mjs';
import { MAX_BYTES, readCatalogImage, resolveCatalogueImages, sniffType, stripImageMetadata } from '../../shopctl/src/catalog/media.mjs';
import { planImport, readFields, serializeFields } from '../../shopctl/src/catalog/plan.mjs';
import { themeProductFields } from '../../shopctl/src/catalog/themeFields.mjs';
import { integer, text } from '../../shopctl/src/catalog/sql.mjs';
import { assertWranglerNamesShop, extractJson, imagesBucket, putObject } from '../../shopctl/src/catalog/store.mjs';
import { importsReadme } from '../../shopctl/src/commands/new.mjs';
import { MEDIA_MOVE_SQL, REFERENCE_MOVE_SQL } from '../../src/features/media/optimize.ts';
import { stripImageMetadata as storeStripImageMetadata } from '../../src/features/media/metadata.ts';
import { REAL_IMAGES } from '../helpers/image-bytes.mjs';
import {
  JPEG_16X8,
  PNG_16X8,
  TELLTALES,
  WEBP_16X8,
  brokenImages,
  containsText,
  exifOnlyJpeg,
  jpegOrientation,
  phoneJpeg,
  phonePng,
  phoneWebp,
} from '../helpers/image-metadata.mjs';
import { slugify as storeSlugify } from '../../src/features/products/slug.ts';
import { normalizeTags as storeNormalizeTags } from '../../src/features/products/tags.ts';
import { seoText as storeSeoText } from '../../src/features/seo/fields.ts';
import {
  NET_UNITS as STORE_NET_UNITS,
  parseNetQuantity as storeParseNetQuantity,
} from '../../src/features/products/netQuantity.ts';
import {
  judgeProductFieldValue as storeJudgeProductFieldValue,
  readStoredFields as storeReadStoredFields,
  serializeStoredFields as storeSerializeStoredFields,
  validProductFields as storeValidProductFields,
} from '../../src/features/productFields/fields.ts';

const ROOT = new URL('../../', import.meta.url).pathname;
const WITNESS = resolve(ROOT, 'test/fixtures/clients/pilot-fr/catalogue/catalog.csv');
const CANARY = resolve(ROOT, 'test/fixtures/clients/canary-minimal/catalogue/catalog.csv');
const RUNNER = resolve(ROOT, 'test/helpers/catalog-sqlite.mjs');

// Every SQLite scenario applies forty-two migrations before it does any work,
// and some of them import a hundred products. Vitest's five-second default is a
// budget for pure functions.
vi.setConfig({ testTimeout: 60_000 });

/**
 * Run one scenario through the real migrations and the real statements.
 *
 * A child process because `node:sqlite` wants `--experimental-sqlite` on the
 * lower half of the certified Node line — see test/helpers/catalog-sqlite.mjs.
 */
function scenario(input) {
  // Type stripping for a scenario with a technical sheet, judged by the
  // Worker's own src/features/productFields/fields.ts (ticket #309).
  const result = spawnSync('node', ['--experimental-sqlite', '--experimental-strip-types', '--no-warnings', RUNNER], {
    input: JSON.stringify(input),
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  if (!result.stdout) throw new Error(`the SQLite runner produced nothing: ${result.stderr}`);
  const output = JSON.parse(result.stdout);
  if (output.error) throw new Error(`${output.error}\n${output.stack}`);
  return output;
}

/** A catalogue file, plus the images it points at, in a scratch directory. */
function catalogue(rows, { images = {} } = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'minshop-catalog-'));
  for (const [path, bytes] of Object.entries(images)) {
    mkdirSync(dirname(join(directory, path)), { recursive: true });
    writeFileSync(join(directory, path), bytes);
  }
  const file = join(directory, 'catalog.csv');
  writeFileSync(file, typeof rows === 'string' ? rows : `${[templateHeader().trim(), ...rows].join('\n')}\n`, 'utf8');
  return { directory, file, cleanup: () => rmSync(directory, { recursive: true, force: true }) };
}

/** One complete row of the contract, so a test can vary the one cell it is about. */
function row(overrides = {}) {
  const cells = {
    sku: 'TOTE-01', product: '', name: 'Cabas', slug: '', description: '', variant_group: '', variant: '',
    price: '19,90', stock: '3', weight_grams: '240', requires_shipping: '', active: '', categories: '', images: '',
    ...overrides,
  };
  // A test written with the former names (variant_group, variant) fills the
  // columns they now stand for (ADR 0041).
  const former = Object.fromEntries(Object.entries(COLUMN_ALIASES).map(([old, current]) => [current, old]));
  return COLUMNS.map((column) => {
    const value = cells[column.name] ?? cells[former[column.name]] ?? '';
    return /[",\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
  }).join(',');
}

/** Read a file through the contract, with images resolved against its directory. */
function read(file, { currency = 'EUR' } = {}) {
  const parsed = parseCsvRecords(readFileSync(file, 'utf8'));
  const built = buildCatalogue(parsed, { currency });
  const resolved = resolveCatalogueImages(built.products, { root: dirname(file) });
  return { products: resolved.products, issues: [...built.issues, ...resolved.issues] };
}

/** The messages of every issue, so an assertion can be about the finding rather
 *  than about its position in a list. */
const messages = (issues) => issues.map((issue) => issue.message).join('\n');

const EMPTY_STORE = { products: [], variants: [], categories: [], productCategories: [], productImages: [], media: [] };

/** A 2×2 PNG, the smallest thing the sniffer and the dimension reader both
 *  recognise. Built rather than committed: a test fixture that is a binary blob
 *  is a fixture nobody can review. */
function png(width = 2, height = 2) {
  const chunk = (type, data) => {
    const table = [];
    for (let n = 0; n < 256; n += 1) {
      let c = n;
      for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c >>> 0;
    }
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
  const raw = Buffer.alloc(height * (1 + width * 3));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

describe('the CSV parser survives what spreadsheets emit', () => {
  it('keeps a quoted delimiter, newline and doubled quote inside one value', () => {
    const records = parseCsv('a,b\n"x,y","line1\nline2 ""quoted"""\n');
    expect(records[1].values).toEqual(['x,y', 'line1\nline2 "quoted"']);
  });

  it('strips the BOM Excel writes, so the first column still has its name', () => {
    const parsed = parseCsvRecords('﻿sku,price\nA,1\n');
    expect(parsed.columns[0]).toBe('sku');
  });

  it('reads CRLF without leaving a carriage return in the last value', () => {
    const parsed = parseCsvRecords('sku,price\r\nA,1\r\n');
    expect(parsed.rows[0].cells.price).toBe('1');
  });

  it('does not read a trailing newline as an empty row', () => {
    expect(parseCsvRecords('sku\nA\n').rows).toHaveLength(1);
  });

  it('takes the delimiter from the header, where the answer is unambiguous', () => {
    // The prices below are full of commas; only the header decides.
    expect(sniffDelimiter('sku;name;price\nA;Cabas;19,90\n')).toBe(';');
    expect(sniffDelimiter('sku,name,price\nA,Cabas,"19,90"\n')).toBe(',');
  });

  it('refuses a row whose width differs from the header, rather than shifting it', () => {
    // An unquoted French price is exactly how this happens in the field.
    expect(() => parseCsvRecords('sku,name,price\nA,Cabas,19,90\n')).toThrow(CsvError);
  });

  it('refuses a duplicate column instead of picking one', () => {
    expect(() => parseCsvRecords('sku,sku\nA,B\n')).toThrow(/deux fois/);
  });

  it('refuses an unterminated quote instead of guessing where it ended', () => {
    expect(() => parseCsvRecords('sku\n"A\n')).toThrow(/guillemet fermant/);
  });
});

describe('the contract refuses what the plan asks it to refuse', () => {
  it('SKU manquant', () => {
    const { file, cleanup } = catalogue([row({ sku: '' })]);
    expect(messages(read(file).issues)).toMatch(/ligne sans sku/);
    cleanup();
  });

  it('SKU dupliqué', () => {
    const { file, cleanup } = catalogue([row({ sku: 'A' }), row({ sku: 'A', name: 'Autre' })]);
    expect(messages(read(file).issues)).toMatch(/« A » est déjà utilisée ligne 2/);
    cleanup();
  });

  it('prix invalide', () => {
    expect(parsePrice('12,3456', 'EUR').error).toMatch(/4 décimales/);
    expect(parsePrice('19,90 €', 'EUR').error).toMatch(/n'est pas un prix/);
    expect(parsePrice('-5', 'EUR').error).toMatch(/n'est pas un prix/);
    expect(parsePrice('', 'EUR').error).toMatch(/vide/);
    // The two forms a French spreadsheet actually writes, and the thousands
    // separator fr-FR emits, all reach the same integer.
    expect(parsePrice('19,90', 'EUR').cents).toBe(1990);
    expect(parsePrice('19.90', 'EUR').cents).toBe(1990);
    expect(parsePrice('1 234,50', 'EUR').cents).toBe(123450);
    expect(parsePrice('1 234,50', 'EUR').cents).toBe(123450);
    expect(parsePrice('19', 'EUR').cents).toBe(1900);
  });

  it('stock non entier', () => {
    // "3.0" is what a column formatted as a decimal exports. Truncating it here
    // would make the same file mean different things in different tools.
    expect(parseCount('3.0', { field: 'stock' }).error).toMatch(/entier positif/);
    expect(parseCount('-1', { field: 'stock' }).error).toBeTruthy();
    expect(parseCount('0', { field: 'stock' }).value).toBe(0);
  });

  it('variante incohérente : deux lignes qui ne disent pas la même chose du produit', () => {
    const { file, cleanup } = catalogue([
      row({ sku: 'T-S', product: 'T', name: 'Tee', variant_group: 'Taille', variant: 'S' }),
      row({ sku: 'T-M', product: 'T', name: 'Tee-shirt', variant_group: 'Taille', variant: 'M' }),
    ]);
    expect(messages(read(file).issues)).toMatch(/deux valeurs pour « name »/);
    cleanup();
  });

  it('variante incohérente : un produit qui mélange une ligne avec variante et une sans', () => {
    const { file, cleanup } = catalogue([
      row({ sku: 'T-S', product: 'T', name: 'Tee', variant_group: 'Taille', variant: 'S' }),
      row({ sku: 'T-X', product: 'T', variant: '' }),
    ]);
    expect(messages(read(file).issues)).toMatch(/sans nommer de variante/);
    cleanup();
  });

  it('variante incohérente : une variante qui ne dit pas à quel produit elle appartient', () => {
    const { file, cleanup } = catalogue([row({ variant: 'M', variant_group: 'Taille' })]);
    expect(messages(read(file).issues)).toMatch(/ne dit pas à quel produit/);
    cleanup();
  });

  it('refuse deux produits qui veulent la même URL', () => {
    const { file, cleanup } = catalogue([row({ sku: 'A', name: 'Cabas' }), row({ sku: 'B', name: 'Cabas' })]);
    expect(messages(read(file).issues)).toMatch(/veulent l'URL « cabas »/);
    cleanup();
  });

  it('refuse une colonne inconnue avant de juger la moindre ligne', () => {
    const { file, cleanup } = catalogue(`sku,prix\nA,19\n`);
    const issues = read(file).issues;
    expect(messages(issues)).toMatch(/colonne inconnue « prix »/);
    // One header mistake, one finding — not one per row.
    expect(issues.filter((issue) => issue.message.includes('prix'))).toHaveLength(1);
    cleanup();
  });
});

describe('catégorie inconnue', () => {
  it('refuse une catégorie que la boutique ne connaît pas', () => {
    const { file, cleanup } = catalogue([row({ categories: 'inexistante' })]);
    const plan = planImport(read(file).products, EMPTY_STORE, { currency: 'EUR' });
    expect(plan.refusals[0].message).toMatch(/« inexistante » n'existe pas/);
    expect(plan.statements).toHaveLength(0);
    cleanup();
  });

  it('la crée quand on le demande explicitement', () => {
    const { file, cleanup } = catalogue([row({ categories: 'sacs-de-ville' })]);
    const plan = planImport(read(file).products, EMPTY_STORE, { currency: 'EUR', createCategories: true });
    expect(plan.refusals).toHaveLength(0);
    expect(plan.summary.categoriesCreated).toBe(1);
    cleanup();
  });
});

describe('les images sont jugées sur leurs octets', () => {
  it('image absente', () => {
    const { file, cleanup } = catalogue([row({ images: 'photos/absente.png' })]);
    expect(messages(read(file).issues)).toMatch(/image introuvable/);
    cleanup();
  });

  it('image trop lourde', () => {
    const heavy = Buffer.concat([png(), Buffer.alloc(MAX_BYTES + 1)]);
    const { file, cleanup } = catalogue([row({ images: 'photos/lourde.png' })], { images: { 'photos/lourde.png': heavy } });
    expect(messages(read(file).issues)).toMatch(/la limite est de 5 Mo/);
    cleanup();
  });

  it('faux type MIME : un fichier dont le nom ment sur son contenu', () => {
    const { file, cleanup } = catalogue([row({ images: 'photos/menteuse.jpg' })], { images: { 'photos/menteuse.jpg': png() } });
    expect(messages(read(file).issues)).toMatch(/s'annonce en \.jpg et contient du image\/png/);
    cleanup();
  });

  it('refuse un SVG, qui s\'exécuterait sur le domaine de la boutique', () => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
    const { file, cleanup } = catalogue([row({ images: 'photos/x.svg' })], { images: { 'photos/x.svg': svg } });
    expect(sniffType(svg)).toBe(null);
    expect(messages(read(file).issues)).toMatch(/n'est pas une image JPEG, PNG, WebP ou GIF/);
    cleanup();
  });

  it('refuse un chemin qui sort du dossier du catalogue', () => {
    const { directory, cleanup } = catalogue([]);
    expect(readCatalogImage('../../etc/passwd', { root: directory })).toMatchObject({ ok: false, error: expect.stringMatching(/sort du dossier/) });
    expect(readCatalogImage('photos/../../secret.png', { root: directory })).toMatchObject({ ok: false });
    expect(readCatalogImage('/etc/passwd', { root: directory })).toMatchObject({ ok: false, error: expect.stringMatching(/chemin absolu/) });
    cleanup();
  });

  it('donne la même clé aux mêmes octets, et une autre à des octets différents', () => {
    const { directory, cleanup } = catalogue([], { images: { 'a.png': png(), 'b.png': png(), 'c.png': png(4, 4) } });
    const key = (name) => readCatalogImage(name, { root: directory }).media.key;
    expect(key('a.png')).toBe(key('b.png'));
    expect(key('a.png')).not.toBe(key('c.png'));
    // Twenty characters, because Cloudflare's observability pipeline redacts a
    // longer hex run out of the request URL — see mediaKeyFor() in
    // src/features/media/upload.ts.
    expect(key('a.png')).toMatch(/^media\/[0-9a-f]{20}\.png$/);
    cleanup();
  });

  it('lit les dimensions dans l\'en-tête', () => {
    const { directory, cleanup } = catalogue([], { images: { 'a.png': png(64, 32) } });
    expect(readCatalogImage('a.png', { root: directory }).media.dimensions).toEqual({ width: 64, height: 32 });
    cleanup();
  });

  // Ticket #291: the store keeps a photo without the position a phone wrote
  // in it. The key stays the hash of the file as received, so a catalogue
  // imported before the cleaning still recognises its photos.
  it('envoie la photo sans sa position, sous la clé du fichier reçu', () => {
    const phone = phoneJpeg({ orientation: 6 });
    const { directory, cleanup } = catalogue([], { images: { 'telephone.jpg': phone, 'propre.jpg': JPEG_16X8 } });
    const { media } = readCatalogImage('telephone.jpg', { root: directory });
    expect(media.key).toBe(readCatalogImage('telephone.jpg', { root: directory }).media.key);
    expect(media.key).not.toBe(readCatalogImage('propre.jpg', { root: directory }).media.key);
    for (const word of TELLTALES) expect(containsText(media.bytes, word), word).toBe(false);
    expect(jpegOrientation(media.bytes)).toBe(6);
    expect(containsText(media.bytes, 'ICC_PROFILE')).toBe(true);
    expect(media.size_bytes).toBe(media.bytes.length);
    expect(media.size_bytes).toBeLessThan(phone.length);
    expect(media.dimensions).toEqual({ width: 16, height: 8 });
    cleanup();
  });

  it('relancé sur une photo de téléphone, l\'import n\'envoie rien', () => {
    const phone = phoneJpeg();
    const { file, cleanup } = catalogue([row({ images: 'photos/telephone.jpg' })], { images: { 'photos/telephone.jpg': phone } });
    try {
      const result = scenario({ csv: file, runs: 2 });
      expect(result.runs[0].uploads).toHaveLength(1);
      expect(result.runs[1].uploads).toHaveLength(0);
      expect(result.runs[1].statements).toBe(0);
      expect(result.state.media).toHaveLength(1);
      expect(result.state.media[0].size_bytes).toBe(stripImageMetadata(phone).bytes.length);
    } finally {
      cleanup();
    }
  });

  it('refuse une photo tronquée ou abîmée plutôt que de l\'envoyer avec sa position', () => {
    const broken = brokenImages();
    const names = Object.keys(broken).map((what, n) => [what, `photo-${n}.${what.startsWith('JPEG') ? 'jpg' : what.startsWith('PNG') ? 'png' : 'webp'}`]);
    const { directory, cleanup } = catalogue([], { images: Object.fromEntries(names.map(([what, name]) => [name, broken[what]])) });
    for (const [what, name] of names) {
      expect(readCatalogImage(name, { root: directory }), what).toMatchObject({ ok: false, error: expect.stringMatching(/ne se lit pas jusqu'au bout/) });
    }
    cleanup();
  });

  it('envoie à R2 les octets nettoyés, jamais le fichier du catalogue', () => {
    const directory = mkdtempSync(join(tmpdir(), 'shopctl-put-'));
    try {
      // A wrangler that keeps the file it is handed, and the arguments.
      mkdirSync(join(directory, 'node_modules/.bin'), { recursive: true });
      const fake = join(directory, 'node_modules/.bin/wrangler');
      writeFileSync(
        fake,
        `#!/usr/bin/env node\nconst fs = require('node:fs');\nconst args = process.argv.slice(2);\nfs.copyFileSync(args[args.indexOf('--file') + 1], ${JSON.stringify(join(directory, 'sent'))});\nfs.writeFileSync(${JSON.stringify(join(directory, 'args'))}, JSON.stringify(args));\n`,
        { mode: 0o755 },
      );
      const cleaned = stripImageMetadata(phoneJpeg()).bytes;
      putObject({ key: 'media/abc.jpg', path: '/catalogue/telephone.jpg', bytes: cleaned, mime_type: 'image/jpeg' }, { cwd: directory, bucket: 'minshop-atelier-images' });
      expect(Buffer.from(readFileSync(join(directory, 'sent')))).toEqual(Buffer.from(cleaned));
      const args = JSON.parse(readFileSync(join(directory, 'args'), 'utf8'));
      expect(args.slice(0, 4)).toEqual(['r2', 'object', 'put', 'minshop-atelier-images/media/abc.jpg']);
      expect(args).not.toContain('/catalogue/telephone.jpg');
      expect(() => putObject({ key: 'media/abc.jpg', path: '/catalogue/telephone.jpg', mime_type: 'image/jpeg' }, { cwd: directory, bucket: 'b' })).toThrow(/cleaned bytes/);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});

describe('Markdown hostile', () => {
  const HOSTILE = `'); DROP TABLE products;--<script>alert('xss')</script><img src=x onerror=alert(1)>`;

  it('la description survit telle quelle jusque dans la base, et la table aussi', () => {
    const { file, cleanup } = catalogue([row({ sku: 'HOSTILE', name: 'Produit', description: HOSTILE })]);
    const result = scenario({ csv: file, queries: { tables: "SELECT name FROM sqlite_master WHERE type='table' AND name='products'" } });
    expect(result.queries.tables).toHaveLength(1);
    expect(result.catalogue[0].description).toBe(HOSTILE);
    cleanup();
  });

  it('le quotage tient seul, sans compter sur la validation qui le précède', () => {
    expect(text("O'Brien")).toBe("'O''Brien'");
    expect(text("'; DROP TABLE t;--")).toBe("'''; DROP TABLE t;--'");
    // A NUL terminates a string in more parsers than it should, so it never
    // reaches one from here.
    expect(() => text('a\0b')).toThrow(/NUL/);
    expect(() => integer(1.5)).toThrow();
    expect(() => integer('3')).toThrow();
  });
});

describe('un import réel, contre les migrations du dépôt', () => {
  it('construit le catalogue témoin, puis ne fait rien la seconde fois', () => {
    const result = scenario({ csv: WITNESS, options: { createCategories: true }, runs: 2 });

    expect(result.runs[0].summary).toMatchObject({ productsCreated: 20, variantsCreated: 9, categoriesCreated: 4, mediaUploaded: 8 });
    // Réimport sans doublon: the second plan has nothing in it at all. Not
    // "writes the same values again" — nothing to write.
    expect(result.runs[1].summary).toMatchObject({
      productsCreated: 0, productsUpdated: 0, productsUnchanged: 20, variantsCreated: 0, variantsUpdated: 0, mediaUploaded: 0,
    });
    expect(result.runs[1].statements).toBe(0);
    expect(result.runs[1].uploads).toHaveLength(0);

    expect(result.catalogue).toHaveLength(20);
    // Ten rows point at eight photos: the key is the hash of the bytes, so a
    // shared photo is one object and one media row.
    expect(result.state.media).toHaveLength(8);

    const tee = result.catalogue.find((product) => product.sku === 'TEE');
    expect(tee.variant_label).toBe('Taille');
    expect(tee.variants.map((variant) => [variant.sku, variant.stock])).toEqual([['TEE-S', 9], ['TEE-M', 3], ['TEE-L', 0], ['TEE-XL', 6]]);
    // With variants the product row is a "from" price and a total.
    expect(tee.price_cents).toBe(2990);
    expect(tee.stock).toBe(18);
    // The gallery's first image is the denormalized primary, as syncPrimaryImage does it.
    expect(tee.image_key).toBe(tee.images[0]);
    // A description holding a blank line survived the CSV, the contract and the SQL.
    expect(tee.description).toContain('\n\n');
  });

  it('couvre les trois états de stock et plusieurs catégories (plan §2.3)', () => {
    const { catalogue: shop } = scenario({ csv: WITNESS, options: { createCategories: true } });
    const units = shop.flatMap((product) => (product.variants.length > 0 ? product.variants : [product]));
    expect(units.some((unit) => unit.stock === 0)).toBe(true);
    expect(units.some((unit) => unit.stock > 0 && unit.stock <= 5)).toBe(true);
    expect(units.some((unit) => unit.stock > 5)).toBe(true);
    expect(new Set(shop.flatMap((product) => product.categories)).size).toBe(4);
    expect(shop.filter((product) => product.variant_label)).toHaveLength(3);
  });

  // The counter-witness of plan §2.3. The pilot's file fills all fourteen
  // columns, so an import that had quietly come to REQUIRE one of the ten
  // optional ones would still be green there and broken on the next merchant's
  // first file. This one fills the three the contract makes mandatory plus the
  // one its shop has an opinion about, and nothing else.
  it('importe la contre-épreuve : cinq produits, rien d\'autre (plan §2.3)', () => {
    const result = scenario({ csv: CANARY, options: {}, runs: 2 });

    expect(result.runs[0].summary).toMatchObject({
      productsCreated: 5, variantsCreated: 0, categoriesCreated: 0, mediaUploaded: 0,
    });
    // No --create-categories was passed, and none was needed: a file that names
    // no category must not need the flag that creates them.
    expect(result.runs[1].summary).toMatchObject({ productsCreated: 0, productsUnchanged: 5 });
    expect(result.runs[1].statements).toBe(0);

    expect(result.catalogue).toHaveLength(5);
    for (const product of result.catalogue) {
      expect(product.variants).toHaveLength(0);
      expect(product.categories).toEqual([]);
      expect(product.image_key).toBeNull();
      // The shop has no shipping feature, and its file says so on every row.
      expect(product.requires_shipping).toBe(0);
      // Absent is not zero (migration 0030): an unstated weight stays unknown.
      expect(product.weight_grams).toBeNull();
    }
    expect(result.state.media).toHaveLength(0);
    // The three stock states the storefront distinguishes, in five rows.
    const stocks = result.catalogue.map((product) => product.stock);
    expect(stocks.some((stock) => stock === 0)).toBe(true);
    expect(stocks.some((stock) => stock > 0 && stock <= 5)).toBe(true);
    expect(stocks.some((stock) => stock > 5)).toBe(true);
  });

  it('met à jour un produit sans toucher aux autres', () => {
    // The same catalogue, with one product's price and stock corrected. The
    // photos stay where they are, so the edited copy is written NEXT TO the
    // witness file rather than in a scratch directory of its own.
    const edited = join(dirname(WITNESS), 'catalog.edited.csv');
    writeFileSync(edited, readFileSync(WITNESS, 'utf8').replace('39,00;12;380', '41,50;9;380'));
    try {
      const result = scenario({
        imports: [
          { csv: WITNESS, options: { createCategories: true } },
          { csv: edited, options: { createCategories: true } },
        ],
      });

      expect(result.runs[1].summary).toMatchObject({ productsCreated: 0, productsUpdated: 1, productsUnchanged: 19 });
      const changed = result.catalogue.find((product) => product.sku === 'CAB-LIN');
      expect([changed.price_cents, changed.stock]).toEqual([4150, 9]);
      expect(result.catalogue).toHaveLength(20);
      // Nothing else moved: the store still holds one media row per photo.
      expect(result.state.media).toHaveLength(8);
    } finally {
      rmSync(edited, { force: true });
    }
  });

  it('renomme un produit sans abîmer l’index de recherche (migrations 0003 et 0067)', () => {
    // The date of last change (migration 0067) is written by a trigger that
    // updates the product again from inside the update that renamed it. The
    // search index's own trigger used to fire for that nested update too,
    // before it had seen the new name, and SQLite refused the rename — the
    // admin's, the import's, any: « database disk image is malformed ».
    const rename = (name) => ({ sql: "UPDATE products SET name = ? WHERE sku = 'LAMP-01'", params: [name] });
    const file = catalogue([row({ sku: 'LAMP-01', name: 'Lampe', slug: 'lampe', description: 'Une lampe de chevet.' })]);
    try {
      const result = scenario({
        imports: [
          { csv: file.file, options: {} },
          { csv: file.file, options: {}, before: [rename('Renommée après la sauvegarde'), rename('Lampe zigzag')] },
        ],
        queries: {
          integrity: "INSERT INTO products_fts(products_fts) VALUES ('integrity-check')",
          back: "SELECT rowid FROM products_fts WHERE products_fts MATCH 'lampe'",
          gone: "SELECT rowid FROM products_fts WHERE products_fts MATCH 'zigzag OR sauvegarde'",
          dated: "SELECT updated_at FROM products WHERE sku = 'LAMP-01'",
        },
      });

      // The import puts the file's name back: a third rename, through the index.
      expect(result.runs[1].summary).toMatchObject({ productsUpdated: 1 });
      expect(result.catalogue[0].name).toBe('Lampe');
      expect(result.queries.back).toHaveLength(1);
      expect(result.queries.gone).toHaveLength(0);
      expect(result.queries.dated[0].updated_at).toMatch(/^\d{4}-\d{2}-\d{2} /);
    } finally {
      file.cleanup();
    }
  });

  it('reprend après une interruption et converge sur le même catalogue', () => {
    const complete = scenario({ csv: WITNESS, options: { createCategories: true } });
    // Cut the first run a third of the way through its statements: some rows are
    // written, the rest are not, and nothing recorded how far it got.
    const resumed = scenario({ csv: WITNESS, options: { createCategories: true }, runs: 2, interruptAfter: 40 });

    expect(resumed.runs[0].applied).toBe(40);
    expect(resumed.runs[0].statements).toBeGreaterThan(40);
    // The second run computes the remainder from the store itself, and lands on
    // exactly the catalogue an uninterrupted run produces.
    expect(resumed.catalogue.map((product) => [product.sku, product.price_cents, product.stock, product.images.length]))
      .toEqual(complete.catalogue.map((product) => [product.sku, product.price_cents, product.stock, product.images.length]));
    expect(resumed.state.media).toHaveLength(complete.state.media.length);
    expect(resumed.state.products).toHaveLength(20);
  });

  // Ticket #255: « Optimiser » in Médias moves a photo to a new key and keeps
  // in `media.source_key` the one this file derives from the original's bytes.
  // Without that, a re-import would send the heavy original again and rebuild
  // the gallery, clearing the photo of every variant that pointed at it.
  it('reconnaît une photo allégée dans Médias, et ne la renvoie pas (ticket #255)', () => {
    const { products } = read(WITNESS);
    const keyOf = (sku) => products.find((product) => product.sku === sku).media[0].key;
    const cabas = keyOf('CAB-LIN');
    const tee = keyOf('TEE');
    const lighter = { cabas: 'media/0123456789abcdef0123.webp', tee: 'media/fedcba98765432100123.webp' };
    // What optimizeStoredMedia() writes, statement for statement.
    const optimize = (oldKey, newKey) => [
      { sql: MEDIA_MOVE_SQL, params: [oldKey, newKey, 'image/webp', 41_250, 1000, 667] },
      ...REFERENCE_MOVE_SQL.map((sql) => ({ sql, params: [oldKey, newKey] })),
    ];
    // The same catalogue, the linen tote given a second photo: its gallery is
    // rebuilt, and must name the lighter file, whose original is gone.
    const edited = join(dirname(WITNESS), 'catalog.optimized.csv');
    writeFileSync(
      edited,
      readFileSync(WITNESS, 'utf8').replace('maison|textile;photos/cabas-lin.png', 'maison|textile;photos/cabas-lin.png|photos/mug-gres.png'),
    );
    try {
      const result = scenario({
        imports: [
          { csv: WITNESS, options: { createCategories: true } },
          {
            csv: WITNESS,
            options: { createCategories: true },
            before: [
              // A size of the T-shirt shows its photo, as the admin sets it.
              {
                sql: `UPDATE product_variants SET image_id = (SELECT id FROM product_images WHERE image_key = ?1) WHERE sku = 'TEE-M'`,
                params: [tee],
              },
              ...optimize(cabas, lighter.cabas),
              ...optimize(tee, lighter.tee),
            ],
          },
          { csv: edited, options: { createCategories: true } },
        ],
      });

      // The store already holds every photo: nothing to send, nothing to write.
      expect(result.runs[1].uploads).toHaveLength(0);
      expect(result.runs[1].statements).toBe(0);
      expect(result.runs[1].summary).toMatchObject({ productsUnchanged: 20, mediaUploaded: 0, mediaReused: 8 });

      // The third run rebuilds one gallery, from the photos the store holds.
      expect(result.runs[2].uploads).toHaveLength(0);
      expect(result.runs[2].summary).toMatchObject({ productsUnchanged: 19, mediaUploaded: 0 });
      const mug = keyOf('MUG-GRE');
      expect(result.catalogue.find((product) => product.sku === 'CAB-LIN')).toMatchObject({
        image_key: lighter.cabas,
        images: [lighter.cabas, mug],
      });
      expect(result.catalogue.find((product) => product.sku === 'NAP-LIN').images).toEqual([lighter.cabas]);

      const shirt = result.catalogue.find((product) => product.sku === 'TEE');
      expect(shirt.images).toEqual([lighter.tee]);
      const medium = shirt.variants.find((variant) => variant.sku === 'TEE-M');
      expect(result.state.productImages.find((image) => image.id === medium.image_id)?.image_key).toBe(lighter.tee);

      expect(result.state.media).toHaveLength(8);
      expect(result.state.media.find((media) => media.image_key === lighter.cabas)).toMatchObject({ source_key: cabas });
      expect(result.state.media.some((media) => media.image_key === cabas || media.image_key === tee)).toBe(false);
    } finally {
      rmSync(edited, { force: true });
    }
  });

  // Ticket #228: the rule of the admin, written a second time in the CLI's
  // INSERT (nextPositionSql() in src/features/categories/db.ts).
  it('place une catégorie créée comme l\'admin : en dernier au premier niveau rangé, à sa place alphabétique sinon', () => {
    const queries = { top: 'SELECT slug, position FROM categories WHERE parent_id IS NULL ORDER BY position, slug' };

    const unranged = scenario({ csv: WITNESS, options: { createCategories: true }, queries });
    expect(unranged.queries.top.map((category) => category.position)).toEqual([0, 0, 0, 0]);

    const ranged = scenario({
      seed: [
        `INSERT INTO categories (name, slug, public_id, position)
           VALUES ('Zéro déchet', 'zero-dechet', 'cat_k7m2qx8vn1', 1), ('Cadeaux', 'cadeaux', 'cat_k7m2qx8vn2', 2)`,
      ],
      csv: WITNESS,
      options: { createCategories: true },
      runs: 2,
      queries,
    });
    // Last, in the order the file first names them; the second run adds none.
    expect(ranged.queries.top.map((category) => [category.slug, category.position])).toEqual([
      ['zero-dechet', 1], ['cadeaux', 2], ['maison', 3], ['textile', 4], ['papeterie', 5], ['soins', 6],
    ]);
    expect(ranged.runs[1].statements).toBe(0);
  });

  it('importe cent produits', () => {
    const rows = Array.from({ length: 100 }, (_, index) => {
      const n = String(index + 1).padStart(3, '0');
      return row({ sku: `BULK-${n}`, name: `Article ${n}`, price: `${10 + index},50`, stock: String(index % 7) });
    });
    const { file, cleanup } = catalogue(rows);
    const result = scenario({ csv: file, runs: 2 });
    expect(result.runs[0].summary.productsCreated).toBe(100);
    expect(result.runs[1].summary.productsUnchanged).toBe(100);
    expect(result.catalogue).toHaveLength(100);
    // Slugs derived from a hundred names stayed unique, so no product silently
    // took another's URL.
    expect(new Set(result.catalogue.map((product) => product.slug)).size).toBe(100);
    cleanup();
  });
});

describe('les changements destructifs sont refusés, pas devinés', () => {
  const store = () => ({
    ...EMPTY_STORE,
    products: [{ id: 1, sku: 'TEE', slug: 'tee-shirt', name: 'Tee', description: null, price_cents: 2990, currency: 'eur', stock: 5, active: 1, variant_label: 'Taille', weight_grams: null, requires_shipping: 1, image_key: null }],
    variants: [
      { id: 10, product_id: 1, sku: 'TEE-S', label: 'S', price_cents: 2990, stock: 5, weight_grams: null, position: 0, active: 1, image_id: null },
      { id: 11, product_id: 1, sku: 'TEE-M', label: 'M', price_cents: 2990, stock: 5, weight_grams: null, position: 1, active: 1, image_id: null },
    ],
  });

  const variantRow = (sku, label) => row({ sku, product: 'TEE', name: 'Tee', slug: 'tee-shirt', variant_group: 'Taille', variant: label, price: '29,90', stock: '5', weight_grams: '' });

  it('refuse de retirer une unité vendue sans y être autorisé', () => {
    const { file, cleanup } = catalogue([variantRow('TEE-S', 'S')]);
    const products = read(file).products;
    const refused = planImport(products, store(), { currency: 'EUR' });
    expect(refused.refusals[0].message).toMatch(/retire 1 unité\(s\) vendue\(s\)/);
    expect(refused.statements).toHaveLength(0);

    const allowed = planImport(products, store(), { currency: 'EUR', allowRemoveVariants: true });
    expect(allowed.refusals).toHaveLength(0);
    expect(allowed.summary.variantsDeactivated).toBe(1);
    // Deactivated, never deleted: order_items.variant_id points at it.
    expect(allowed.statements.join('\n')).toMatch(/UPDATE product_variants SET active = 0 WHERE id = 11;/);
    expect(allowed.statements.join('\n')).not.toMatch(/DELETE FROM product_variants/);
    cleanup();
  });

  it('refuse de déplacer une URL publique sans y être autorisé', () => {
    const { file, cleanup } = catalogue([variantRow('TEE-S', 'S'), variantRow('TEE-M', 'M')].map((line) => line.replace('tee-shirt', 'tee-shirt-bio')));
    const products = read(file).products;
    expect(planImport(products, store(), { currency: 'EUR' }).refusals[0].message).toMatch(/déplacerait son URL/);
    expect(planImport(products, store(), { currency: 'EUR', allowSlugChange: true }).refusals).toHaveLength(0);
    cleanup();
  });

  it('ne touche pas aux produits que le fichier ne nomme pas', () => {
    const { file, cleanup } = catalogue([row({ sku: 'AUTRE', name: 'Autre chose' })]);
    const plan = planImport(read(file).products, store(), { currency: 'EUR' });
    expect(plan.untouched.map((product) => product.sku)).toEqual(['TEE']);
    expect(plan.statements.join('\n')).not.toMatch(/tee-shirt/);
    cleanup();
  });

  it('refuse une référence de variante qui appartient déjà à un autre produit', () => {
    const { file, cleanup } = catalogue([
      row({ sku: 'TEE-S', product: 'POLO', name: 'Polo', variant_group: 'Taille', variant: 'S' }),
    ]);
    const plan = planImport(read(file).products, store(), { currency: 'EUR' });
    expect(plan.refusals[0].message).toMatch(/appartient déjà à un autre produit/);
    cleanup();
  });

  it('adopte un produit créé sans référence, et refuse d\'en voler un qui en a une', () => {
    const orphan = { ...store(), products: [{ ...store().products[0], sku: null, variant_label: null }], variants: [] };
    const { file, cleanup } = catalogue([row({ sku: 'NOUVEAU', name: 'Tee', slug: 'tee-shirt' })]);
    const adopted = planImport(read(file).products, orphan, { currency: 'EUR' });
    expect(adopted.refusals).toHaveLength(0);
    expect(adopted.warnings[0]).toMatch(/la référence « NOUVEAU » lui est attribuée/);

    const owned = planImport(read(file).products, { ...store(), variants: [] }, { currency: 'EUR' });
    expect(owned.refusals[0].message).toMatch(/appartient déjà au produit « TEE »/);
    cleanup();
  });
});

describe('les étiquettes que le thème lit (ticket #159)', () => {
  /** The same row without the `tags` column: a catalogue written before it existed. */
  function withoutTags(cells) {
    const kept = COLUMNS.filter((column) => column.name !== 'tags');
    const header = kept.map((column) => column.name).join(',');
    const line = row(cells).split(',');
    const index = COLUMNS.findIndex((column) => column.name === 'tags');
    // row() quotes the price, so a naive split would cut "19,90" in two: drop
    // the tags cell by position from the END, where nothing is quoted.
    const fromEnd = COLUMNS.length - index;
    line.splice(line.length - fromEnd, 1);
    return `${header}\n${line.join(',')}\n`;
  }

  it('normalise la colonne, la vide, et refuse une étiquette sans lettre', () => {
    const tagged = catalogue([row({ tags: 'Non cousu|Nouveau|non-cousu' })]);
    expect(read(tagged.file).products[0].tags).toBe('non-cousu,nouveau');
    tagged.cleanup();

    const empty = catalogue([row({ tags: '' })]);
    expect(read(empty.file).products[0]).toHaveProperty('tags', null);
    empty.cleanup();

    const bad = catalogue([row({ tags: 'nouveau|!!!' })]);
    expect(messages(read(bad.file).issues)).toMatch(/« !!! » n'est pas une étiquette/);
    bad.cleanup();
  });

  it('une colonne absente ne dit rien des étiquettes', () => {
    const { file, cleanup } = catalogue(withoutTags({}));
    const [product] = read(file).products;
    expect(product.name).toBe('Cabas');
    expect(product).not.toHaveProperty('tags');
    cleanup();
  });

  it('un fichier sans la colonne garde les étiquettes posées, un fichier qui la vide les retire', () => {
    const tagged = catalogue([row({ tags: 'Non cousu|Nouveau' })]);
    const untagged = catalogue(withoutTags({}));
    const cleared = catalogue([row({ tags: '' })]);
    try {
      const result = scenario({
        imports: [{ csv: tagged.file }, { csv: untagged.file }, { csv: cleared.file }],
      });
      expect(result.runs[0].summary.productsCreated).toBe(1);
      // Without the column there is nothing to compare: the product is unchanged
      // and no statement runs, so the admin's tags survive a pre-#159 file.
      expect(result.runs[1].summary).toMatchObject({ productsUpdated: 0, productsUnchanged: 1 });
      expect(result.runs[1].statements).toBe(0);
      expect(result.runs[2].summary.productsUpdated).toBe(1);
      expect(result.catalogue[0].tags).toBeNull();

      const kept = scenario({ imports: [{ csv: tagged.file }, { csv: untagged.file }] });
      expect(kept.catalogue[0].tags).toBe('non-cousu,nouveau');
    } finally {
      tagged.cleanup();
      untagged.cleanup();
      cleared.cleanup();
    }
  });
});

describe('le titre et la description pour Google (ticket #216)', () => {
  /** row()'s row in a file without these columns: a catalogue written before them. */
  function withoutSeo(overrides = {}) {
    const kept = COLUMNS.filter((column) => !column.name.startsWith('seo_'));
    const cells = { ...Object.fromEntries(COLUMNS.map((column) => [column.name, ''])), sku: 'TOTE-01', name: 'Cabas', price: '19,90', stock: '3', weight_grams: '240', ...overrides };
    const line = kept.map((column) => {
      const value = cells[column.name] ?? '';
      return /[",\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
    });
    return `${kept.map((column) => column.name).join(',')}\n${line.join(',')}\n`;
  }

  it('lit les deux colonnes sur une ligne, les vide, et refuse une description trop longue', () => {
    const written = catalogue([row({ seo_title: ' Cabas en lin\n lavé ', seo_description: 'Un cabas, cousu main.' })]);
    expect(read(written.file).products[0]).toMatchObject({ seo_title: 'Cabas en lin lavé', seo_description: 'Un cabas, cousu main.' });
    written.cleanup();

    const empty = catalogue([row({ seo_title: '', seo_description: '' })]);
    expect(read(empty.file).products[0]).toMatchObject({ seo_title: null, seo_description: null });
    empty.cleanup();

    // Counted as characters, like the admin: 160 accented letters pass.
    const atLimit = catalogue([row({ seo_description: 'é'.repeat(160) })]);
    expect(read(atLimit.file).issues).toEqual([]);
    atLimit.cleanup();

    const long = catalogue([row({ seo_description: 'é'.repeat(161) })]);
    const { issues } = read(long.file);
    expect(issues.map((found) => found.column)).toEqual(['seo_description']);
    expect(messages(issues)).toMatch(/161 caractères ; 160 au plus/);
    long.cleanup();
  });

  it('des colonnes absentes ne disent rien', () => {
    const { file, cleanup } = catalogue(withoutSeo());
    const { products, issues } = read(file);
    expect(issues).toEqual([]);
    expect(products[0]).not.toHaveProperty('seo_title');
    expect(products[0]).not.toHaveProperty('seo_description');
    cleanup();
  });

  it('un fichier sans elles garde les valeurs saisies, un fichier qui les vide les retire', () => {
    const written = catalogue([row({ seo_title: 'Cabas en lin lavé', seo_description: 'Un cabas.' })]);
    const silent = catalogue(withoutSeo());
    const cleared = catalogue([row({ seo_title: '', seo_description: '' })]);
    try {
      const result = scenario({
        imports: [{ csv: written.file }, { csv: written.file }, { csv: silent.file }, { csv: cleared.file }],
      });
      expect(result.runs[0].summary.productsCreated).toBe(1);
      // Idempotent once written; without the columns, nothing to compare.
      expect(result.runs[1].statements).toBe(0);
      expect(result.runs[2].statements).toBe(0);
      expect(result.runs[3].summary.productsUpdated).toBe(1);
      expect(result.catalogue[0]).toMatchObject({ seo_title: null, seo_description: null });

      // Written in the admin, then a file that predates the columns.
      const admin = scenario({
        seed: [
          `INSERT INTO products (name, slug, sku, price_cents, currency, stock, active, requires_shipping, seo_title, seo_description, public_id)
             VALUES ('Cabas', 'cabas', 'TOTE-01', 990, 'eur', 1, 1, 1, 'Écrit dans l''admin', 'Saisie à la main.', 'prod_k7m2qx8vn6')`,
        ],
        imports: [{ csv: silent.file }],
      });
      expect(admin.runs[0].summary.productsUpdated).toBe(1);
      expect(admin.catalogue[0]).toMatchObject({
        price_cents: 1990,
        seo_title: 'Écrit dans l\'admin',
        seo_description: 'Saisie à la main.',
      });
    } finally {
      written.cleanup();
      silent.cleanup();
      cleared.cleanup();
    }
  });
});

describe('la fiche technique que déclare le thème (ticket #309)', () => {
  const SHEET = {
    fields: storeValidProductFields([
      { key: 'dimensions', label: 'Dimensions', format: 'text', maxLength: 20 },
      { key: 'allergenes', label: 'Allergènes', format: 'markdown', maxLength: 200 },
    ]),
    judge: storeJudgeProductFieldValue,
  };

  /** A file with the contract's columns and the sheet columns given. */
  function withSheet(rows, columns = ['field.dimensions', 'field.allergenes']) {
    const header = [...COLUMNS.map((column) => column.name), ...columns];
    const quote = (value) => (/[",\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value);
    const lines = rows.map((cells) => {
      const all = { sku: 'TOTE-01', name: 'Cabas', price: '19,90', stock: '3', weight_grams: '240', ...cells };
      return header.map((name) => quote(all[name] ?? '')).join(',');
    });
    return `${header.join(',')}\n${lines.join('\n')}\n`;
  }

  const readSheet = (file, productFields = SHEET) =>
    buildCatalogue(parseCsvRecords(readFileSync(file, 'utf8')), { currency: 'EUR', productFields });

  it('lit une colonne par champ, et une cellule vide retire la valeur', () => {
    const { file, cleanup } = catalogue(withSheet([{ 'field.dimensions': ' 32 ×\n 24 cm ', 'field.allergenes': '' }]));
    const { products, issues } = readSheet(file);
    expect(issues).toEqual([]);
    expect(products[0].fields).toEqual({ dimensions: '32 × 24 cm', allergenes: null });
    cleanup();
  });

  it('un fichier sans colonne de fiche ne dit rien de la fiche', () => {
    const { file, cleanup } = catalogue([row({})]);
    expect(read(file).products[0]).not.toHaveProperty('fields');
    cleanup();
  });

  it('refuse une colonne que le thème ne déclare pas, en nommant celles qu\'il déclare', () => {
    const { file, cleanup } = catalogue(withSheet([{}], ['field.dimensions', 'field.cepage']));
    const { issues } = readSheet(file);
    expect(issues).toEqual([
      expect.objectContaining({ column: 'field.cepage', hint: expect.stringMatching(/field\.dimensions, field\.allergenes/) }),
    ]);
    // A theme without a sheet: every such column is unknown.
    expect(readSheet(file, { fields: [], judge: SHEET.judge }).issues.map((found) => found.hint)).toEqual([
      expect.stringMatching(/ne déclare pas de fiche technique/),
      expect.stringMatching(/ne déclare pas de fiche technique/),
    ]);
    cleanup();
  });

  it('juge chaque valeur comme l\'administration : sa longueur, pas d\'image en Markdown', () => {
    const { file, cleanup } = catalogue(
      withSheet([{ 'field.dimensions': 'x'.repeat(21), 'field.allergenes': '![lait](/images/lait.jpg)' }]),
    );
    const { issues } = readSheet(file);
    expect(issues.map((found) => found.column)).toEqual(['field.dimensions', 'field.allergenes']);
    expect(messages(issues)).toMatch(/21 caractères pour 20 au plus/);
    cleanup();
  });

  it('une colonne de fiche est de portée produit', () => {
    const { file, cleanup } = catalogue(withSheet([
      { sku: 'TOTE-S', product: 'TOTE', option1_name: 'Taille', option1: 'S', 'field.dimensions': '30 cm' },
      { sku: 'TOTE-M', product: 'TOTE', option1: 'M', 'field.dimensions': '40 cm' },
    ]));
    expect(messages(readSheet(file).issues)).toMatch(/deux valeurs pour « field\.dimensions »/);
    cleanup();
  });

  it('écrit la fiche, s\'en tient là au réimport, et ne touche que les colonnes du fichier', () => {
    const full = catalogue(withSheet([{ 'field.dimensions': '32 cm', 'field.allergenes': 'Contient du **lait**.' }]));
    const silent = catalogue([row({ price: '19,90' })]);
    const one = catalogue(withSheet([{ 'field.dimensions': '40 cm' }], ['field.dimensions']));
    const cleared = catalogue(withSheet([{ 'field.allergenes': '' }], ['field.allergenes']));
    try {
      const result = scenario({
        productFields: SHEET.fields,
        imports: [{ csv: full.file }, { csv: full.file }, { csv: silent.file }, { csv: one.file }, { csv: cleared.file }],
      });
      expect(result.runs.map((run) => run.issues ?? [])).toEqual([[], [], [], [], []]);
      expect(result.runs[0].summary.productsCreated).toBe(1);
      // Idempotent once written; a file without the columns says nothing.
      expect(result.runs[1].statements).toBe(0);
      expect(result.runs[2].statements).toBe(0);
      expect(result.runs[3].summary.productsUpdated).toBe(1);
      expect(result.runs[4].summary.productsUpdated).toBe(1);
      // The admin's spelling: keys sorted, an emptied field gone.
      expect(result.catalogue[0].fields).toBe('{"dimensions":"40 cm"}');

      // Written in the admin, a key the theme has since dropped included: the
      // file's columns go over it, the rest stays.
      const admin = scenario({
        productFields: SHEET.fields,
        seed: [
          `INSERT INTO products (name, slug, sku, price_cents, currency, stock, active, requires_shipping, fields, public_id)
             VALUES ('Cabas', 'cabas', 'TOTE-01', 1990, 'eur', 3, 1, 1, '{"allergenes":"Lait","ancien":"gardé"}', 'prod_k7m2qx8vn6')`,
        ],
        imports: [{ csv: one.file }],
      });
      expect(admin.catalogue[0].fields).toBe('{"allergenes":"Lait","ancien":"gardé","dimensions":"40 cm"}');
    } finally {
      full.cleanup();
      silent.cleanup();
      one.cleanup();
      cleared.cleanup();
    }
  });

  // The admin and the import write one spelling, or every re-import of a
  // sheet saved in the admin reports a change.
  it('la fiche s\'écrit de la même façon des deux côtés', () => {
    const corpus = [
      null, '', '{oops', '[]', '"texte"', '{}', '{"a":""}', '{"b":"2","a":"1"}', '{"a":1,"b":"x"}',
      '{"Z":"1","a":"2","é":"3","_":"4"}', JSON.stringify({ allergenes: 'Lait\n- œuf', dimensions: '32 cm' }),
    ];
    for (const stored of corpus) {
      expect([stored, [...readFields(stored)]]).toEqual([stored, [...storeReadStoredFields(stored)]]);
      expect([stored, serializeFields(readFields(stored))]).toEqual([stored, storeSerializeStoredFields(storeReadStoredFields(stored))]);
    }
  });

  it('lit la déclaration du thème actif par le module du cœur', () => {
    const previous = process.env.THEME;
    process.env.THEME = 'atelier';
    try {
      const sheet = themeProductFields(ROOT, [{ key: 'dimensions', value: ' 32 ×  24 cm ' }, { key: 'matieres', value: 'x'.repeat(241) }]);
      expect(sheet.theme).toBe('atelier');
      expect(sheet.fields.map((field) => field.key)).toEqual(['dimensions', 'matieres']);
      expect(sheet.judge({ key: 'dimensions' }, ' 32 ×  24 cm ')).toEqual({ value: '32 × 24 cm' });
      expect(sheet.judge({ key: 'matieres' }, 'x'.repeat(241))).toHaveProperty('error');
      process.env.THEME = 'default';
      expect(themeProductFields(ROOT, []).fields).toEqual([]);
    } finally {
      if (previous === undefined) delete process.env.THEME;
      else process.env.THEME = previous;
    }
  });
});

describe('la quantité nette, d’où la boutique tire le prix au kilo (ticket #310)', () => {
  /** Rows written by row(), without the two net quantity columns: a pre-#310 file. */
  function withoutNet(lines) {
    const kept = COLUMNS.filter((column) => !column.name.startsWith('net_'));
    const quote = (value) => (/[",\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value);
    const body = lines.map((line) => {
      const { cells } = parseCsvRecords(`${templateHeader().trim()}\n${line}\n`).rows[0];
      return kept.map((column) => quote(cells[column.name] ?? '')).join(',');
    });
    return `${kept.map((column) => column.name).join(',')}\n${body.join('\n')}\n`;
  }

  it('lit la paire sur une ligne simple, et sur chaque variante', () => {
    const simple = catalogue([row({ net_quantity: '190', net_unit: 'g' })]);
    expect(read(simple.file).products[0]).toMatchObject({ net_quantity: 190, net_unit: 'g' });
    simple.cleanup();

    const sizes = catalogue([
      row({ sku: 'CONF-190', product: 'CONF', name: 'Confiture', variant_group: 'Format', variant: '190 g', net_quantity: '190', net_unit: 'g' }),
      row({ sku: 'CONF-350', product: 'CONF', name: 'Confiture', variant_group: 'Format', variant: '350 g', price: '14,00', net_quantity: '0,35', net_unit: 'KG' }),
    ]);
    const [product] = read(sizes.file).products;
    expect(product).toMatchObject({ net_quantity: null, net_unit: null });
    expect(product.variants.map((variant) => [variant.net_quantity, variant.net_unit])).toEqual([
      [190, 'g'],
      [0.35, 'kg'],
    ]);
    sizes.cleanup();
  });

  it('refuse une quantité sans unité, une unité inconnue, et une unité sans sa colonne', () => {
    const bad = catalogue([
      row({ sku: 'A', net_quantity: '190', net_unit: '' }),
      row({ sku: 'B', net_quantity: '2', net_unit: 'pièce' }),
      row({ sku: 'C', net_quantity: 'beaucoup', net_unit: 'g' }),
    ]);
    const found = messages(read(bad.file).issues);
    expect(found).toMatch(/la quantité nette « 190 » n'a pas d'unité/);
    expect(found).toMatch(/« pièce » n'est pas une unité de quantité nette/);
    expect(found).toMatch(/« beaucoup » n'est pas une quantité nette/);
    bad.cleanup();

    const header = COLUMNS.filter((column) => column.name !== 'net_quantity').map((column) => column.name);
    const unitOnly = parseCsvRecords(`${header.join(',')}\nTOTE-01,,Cabas,,,,,,,"19,90",3,240,g,,,,,,,\n`);
    expect(messages(buildCatalogue(unitOnly, { currency: 'EUR' }).issues)).toMatch(/« net_unit » sans « net_quantity »/);
  });

  it('un fichier sans les colonnes garde la quantité posée, un fichier qui la vide la retire', () => {
    const jar = catalogue([row({ net_quantity: '190', net_unit: 'g' })]);
    const before = catalogue(withoutNet([row({})]));
    const cleared = catalogue([row({ net_quantity: '', net_unit: '' })]);
    try {
      const result = scenario({ imports: [{ csv: jar.file }, { csv: jar.file }, { csv: before.file }, { csv: cleared.file }] });
      expect(result.runs[0].summary.productsCreated).toBe(1);
      // The same file again writes nothing: 190 reads back as 190.
      expect(result.runs[1].statements).toBe(0);
      expect(result.runs[2].summary).toMatchObject({ productsUpdated: 0, productsUnchanged: 1 });
      expect(result.runs[3].summary.productsUpdated).toBe(1);
      expect(result.catalogue[0]).toMatchObject({ net_quantity: null, net_unit: null });

      const kept = scenario({ imports: [{ csv: jar.file }, { csv: before.file }] });
      expect(kept.catalogue[0]).toMatchObject({ net_quantity: 190, net_unit: 'g' });
    } finally {
      jar.cleanup();
      before.cleanup();
      cleared.cleanup();
    }
  });

  it('écrit la paire de chaque variante, et ne la récrit pas', () => {
    const sizes = catalogue([
      row({ sku: 'CONF-190', product: 'CONF', name: 'Confiture', variant_group: 'Format', variant: '190 g', net_quantity: '190', net_unit: 'g' }),
      row({ sku: 'CONF-350', product: 'CONF', name: 'Confiture', variant_group: 'Format', variant: '350 g', price: '14,00', net_quantity: '350', net_unit: 'g' }),
    ]);
    try {
      const result = scenario({ imports: [{ csv: sizes.file }, { csv: sizes.file }] });
      expect(result.runs[1].statements).toBe(0);
      expect(result.catalogue[0].variants.map((variant) => [variant.sku, variant.net_quantity, variant.net_unit])).toEqual([
        ['CONF-190', 190, 'g'],
        ['CONF-350', 350, 'g'],
      ]);
    } finally {
      sizes.cleanup();
    }
  });
});

describe('les règles partagées avec le cœur ne dérivent pas', () => {
  // Two copies of one pure rule exist on purpose (a Worker bundle and a
  // build-free CLI). Pinning them against a shared corpus is what turns a
  // divergence into a failing gate instead of two URLs for one name.
  const CORPUS = [
    'Cabas en lin lavé', "L'Atelier d'à côté", 'Mug — grès émaillé', 'Crème n°5', 'Ça va ?', 'ÉCHARPE',
    'a'.repeat(120), '---', '   ', 'Größe M', '100 % coton', 'Été/Hiver', 'œuf & cie', 'Ⅳ chiffres romains',
  ];

  // A net quantity typed in the admin and the same one imported must be one
  // pair, refused for one reason (ticket #310).
  it('la quantité nette est lue de la même façon des deux côtés', () => {
    const pairs = [
      ['190', 'g'], ['0,75', 'l'], ['1.5', 'KG'], ['1 000', 'ml'], ['1 000', 'cl'], ['', 'g'], ['  ', ''],
      ['0', 'g'], ['-5', 'g'], ['abc', 'g'], ['1,2,3', 'g'], ['.5', 'g'], ['0,1255', 'kg'], ['0,1250', 'kg'],
      ['100000', 'g'], ['100001', 'g'], ['190', ''], ['2', 'pièce'], ['2', ' L '], ['3e2', 'g'],
    ];
    for (const [quantity, unit] of pairs) {
      expect([quantity, unit, parseNetQuantity(quantity, unit)]).toEqual([quantity, unit, storeParseNetQuantity(quantity, unit)]);
    }
    expect(NET_UNITS).toEqual([...STORE_NET_UNITS]);
  });

  it('slugify est le même des deux côtés', () => {
    for (const input of CORPUS) expect([input, slugify(input)]).toEqual([input, storeSlugify(input)]);
  });

  // A tag typed in the admin and the same tag imported must be one string, or a
  // theme matching `non-cousu` sees one product and misses the other (#159).
  // The messages differ on purpose (an operator's report, a merchant's form),
  // so what is pinned is the tags kept, and whether the list was refused.
  it('les étiquettes sont normalisées de la même façon des deux côtés', () => {
    const lists = [
      ...CORPUS.map((input) => [input]),
      ['Non cousu', 'non-cousu', 'NON COUSU', 'Nouveau'],
      ['Pièce unique', ' ', '', 'Été'],
      ['a'.repeat(40)], ['a'.repeat(41)], ['!!!'],
      Array.from({ length: 20 }, (_, n) => `t${n}`),
      Array.from({ length: 21 }, (_, n) => `t${n}`),
      Array.from({ length: 25 }, () => 'même'),
    ];
    const shape = (result) => ('error' in result ? { refused: true } : { tags: result.tags });
    for (const list of lists) {
      expect([list, shape(normalizeTags(list))]).toEqual([list, shape(storeNormalizeTags(list))]);
    }
  });

  // A title written in the admin and the same title imported must be one
  // string, or every re-import of the file reports a change (#216).
  it('le texte pour Google est plié de la même façon des deux côtés', () => {
    const texts = [
      ...CORPUS, '', 'a\n\nb', '\t Titre  \r\n long ', 'a\u00a0b', 'é'.repeat(161),
      'Une question\u202f? Écrivez-moi', '«\u00a0Lin lavé\u00a0»', 'Prix\u2007: 12\u00a0€',
      ' \u00a0Titre\u202f:\r\n\tlong\u00a0', 'a \u00a0 b',
    ];
    for (const input of texts) expect([input, seoText(input)]).toEqual([input, storeSeoText(input)]);
  });

  // Ticket #291: the photo the admin stores and the photo the import sends are
  // one file, byte for byte, or the same photo is two objects and a re-import
  // sees a change.
  it('une photo est débarrassée de ses métadonnées de la même façon des deux côtés', () => {
    const corpus = {
      ...Object.fromEntries(Object.entries(REAL_IMAGES).map(([type, bytes]) => [`1×1 ${type}`, bytes])),
      'JPEG 16×8': JPEG_16X8,
      'PNG 16×8': PNG_16X8,
      'WebP 16×8': WEBP_16X8,
      'JPEG de téléphone': phoneJpeg(),
      'JPEG de téléphone, déjà nettoyé': storeStripImageMetadata(phoneJpeg()).bytes,
      'JPEG droit': phoneJpeg({ orientation: 1 }),
      'JPEG sans position': phoneJpeg({ gps: false }),
      'JPEG, Exif gros-boutiste': exifOnlyJpeg({ orientation: 8, little: false }),
      'PNG de téléphone': phonePng(),
      'WebP de téléphone': phoneWebp(),
      ...brokenImages(),
    };
    const shape = (result) => (result ? { changed: result.changed, location: result.location, bytes: Buffer.from(result.bytes).toString('base64') } : null);
    for (const [what, bytes] of Object.entries(corpus)) {
      expect([what, shape(stripImageMetadata(bytes))]).toEqual([what, shape(storeStripImageMetadata(bytes))]);
    }
  });

  // Two copies that agree can still be wrong together: before #218 both folded
  // the no-break spaces into ordinary ones, and a file typed the French way was
  // imported without them.
  it('le texte pour Google garde ses espaces insécables', () => {
    const typed = 'Cabas «\u00a0Lin\u00a0»\u202f: cousu main\u00a0!';
    expect(seoText(`  ${typed}\r\n`)).toBe(typed);
    expect(seoText('Prix\u2007: 12\u00a0€')).toBe('Prix\u2007: 12\u00a0€');
  });
});

describe('l\'import refuse d\'écrire dans une autre boutique', () => {
  const manifest = { cloudflare: { workerName: 'minshop-atelier' } };

  it('dérive le nom du bucket du manifeste, pas du fichier rendu', () => {
    expect(imagesBucket(manifest)).toBe('minshop-atelier-images');
  });

  it('refuse un wrangler.jsonc qui décrit une autre boutique', () => {
    // The D1 binding is called `DB` in every shop, so this write would succeed
    // — against someone else's database. Nothing else in the stack catches it.
    const { directory, cleanup } = catalogue([]);
    writeFileSync(join(directory, 'wrangler.jsonc'), '{ "name": "minshop-autre", "r2_buckets": [{ "bucket_name": "minshop-autre-images" }] }');
    expect(() => assertWranglerNamesShop(directory, imagesBucket(manifest))).toThrow(/ne nomme pas « minshop-atelier-images »/);

    writeFileSync(join(directory, 'wrangler.jsonc'), '{ "r2_buckets": [{ "bucket_name": "minshop-atelier-images" }] }');
    expect(() => assertWranglerNamesShop(directory, imagesBucket(manifest))).not.toThrow();
    cleanup();
  });

  // Le remède d'un import distant est `provision`, pas `prepare-client` : ce
  // dernier rend les bons noms autour d'un identifiant de base factice, le
  // contrôle passe, et wrangler échoue sur une base qui n'existe pas
  // (répétition de l'étape 7 de la certification).
  it('envoie un import distant vers provision, qui rend l\'identifiant réel', () => {
    const { directory, cleanup } = catalogue([]);
    writeFileSync(join(directory, 'wrangler.jsonc'), '{ "name": "minshop-autre-staging" }');
    const remote = () => assertWranglerNamesShop(directory, 'minshop-atelier-staging-images', { remote: true, env: 'staging' });
    expect(remote).toThrow(expect.objectContaining({ hint: expect.stringMatching(/shopctl -- provision --env staging/) }));
    expect(remote).toThrow(expect.objectContaining({ hint: expect.not.stringMatching(/prepare-client/) }));
    const local = () => assertWranglerNamesShop(directory, 'minshop-atelier-images');
    expect(local).toThrow(expect.objectContaining({ hint: expect.stringMatching(/prepare-client\.mjs <slug>`/) }));
    cleanup();
  });

  it('refuse un arbre sans wrangler.jsonc du tout', () => {
    const { directory, cleanup } = catalogue([]);
    expect(() => assertWranglerNamesShop(directory, 'minshop-atelier-images')).toThrow(/pas de wrangler\.jsonc/);
    cleanup();
  });
});

describe('le contrat est documenté là où le commerçant le remplit', () => {
  it('le README posé par `shopctl new` nomme chaque colonne', () => {
    const readme = importsReadme('atelier-du-nord');
    // A column the merchant's own documentation never mentions is a column
    // filled by guesswork, and the guess is discovered at the import.
    for (const column of COLUMNS) expect(readme).toContain(`\`${column.name}\``);
    // The technical sheet's columns are the theme's (ticket #309): one row
    // for the family.
    expect(readme).toContain('`field.<clé>`');
    // The table stays a table: `|` is this contract's list separator AND the
    // cell separator, so the descriptions that contain one must escape it.
    const rows = readme.split('\n').filter((line) => line.startsWith('| `'));
    expect(rows).toHaveLength(COLUMNS.length + 1);
    for (const line of rows) expect(line.split(/(?<!\\)\|/)).toHaveLength(5);
  });
});

describe('le rapport de wrangler est lu, pas deviné', () => {
  it('prend le document JSON même précédé d\'une bannière', () => {
    expect(extractJson('\n ⛅️ wrangler 4.0.0\n---\n[{"results":[{"n":1}]}]\n')).toEqual([{ results: [{ n: 1 }] }]);
  });

  it('refuse une sortie qui ne contient aucun document', () => {
    expect(() => extractJson('Error: no such database')).toThrow(/JSON/);
  });
});

describe('les variantes à deux axes (ADR 0041)', () => {
  const tee = (sku, size, colour, extra = {}) =>
    row({ sku, product: 'TEE', name: 'Tee', slug: 'tee', option1_name: 'Taille', option2_name: 'Couleur', option1: size, option2: colour, ...extra });
  it('lit une combinaison par ligne, son libellé composé des deux valeurs', () => {
    const { file, cleanup } = catalogue([tee('TEE-S-B', 'S', 'Bleu'), tee('TEE-M-B', 'M', 'Bleu'), tee('TEE-S-R', 'S', 'Rouge')]);
    const { products, issues } = read(file);
    expect(issues).toEqual([]);
    expect(products[0]).toMatchObject({ variant_label: 'Taille', option2_name: 'Couleur' });
    expect(products[0].variants.map((v) => [v.label, v.option1, v.option2])).toEqual([
      ['S · Bleu', 'S', 'Bleu'],
      ['M · Bleu', 'M', 'Bleu'],
      ['S · Rouge', 'S', 'Rouge'],
    ]);
    cleanup();
  });
  it('refuse un second choix sans nom, un mélange, une valeur sans la première et une combinaison répétée', () => {
    const cases = [
      [[tee('A', 'S', 'Bleu', { option2_name: '' })], /second choix sans le nommer/],
      [[tee('A', 'S', 'Bleu'), tee('B', 'M', '')], /mélange des variantes à un choix et à deux choix/],
      [[tee('A', '', 'Bleu')], /sans le premier|sans nommer de variante/],
      [[tee('A', 'S', 'Bleu'), tee('B', 's', 'bleu')], /deux variantes du même libellé/],
      [[tee('A', 'x'.repeat(OPTION_TEXT_MAX + 1), 'Bleu')], new RegExp(`dépasse ${OPTION_TEXT_MAX} caractères`)],
      [[row({ sku: 'A', option2_name: 'Couleur' })], /nomme un second choix/],
    ];
    for (const [rows, expected] of cases) {
      const { file, cleanup } = catalogue(rows);
      expect(messages(read(file).issues)).toMatch(expected);
      cleanup();
    }
  });
  it('lit encore variant_group et variant, mais pas avec leurs nouveaux noms', () => {
    const header = 'sku;product;name;variant_group;variant;price;stock';
    const old = buildCatalogue(parseCsvRecords(`${header}\nT-S;T;Tee;Taille;S;10;1\nT-M;T;Tee;;M;10;1\n`), { currency: 'EUR' });
    expect(old.issues).toEqual([]);
    expect(old.products[0]).toMatchObject({ variant_label: 'Taille', option2_name: null });
    expect(old.products[0].variants.map((v) => v.option1)).toEqual(['S', 'M']);
    // An issue points at the header the file wrote.
    const missing = buildCatalogue(parseCsvRecords(`${header}\nT-S;T;Tee;;S;10;1\n`), { currency: 'EUR' });
    expect(missing.issues.map((found) => found.column)).toEqual(['variant_group']);
    const both = buildCatalogue(parseCsvRecords('sku;variant;option1;price;stock\nA;;;10;1\n'), { currency: 'EUR' });
    expect(messages(both.issues)).toMatch(/« variant » et « option1 » disent la même chose/);
  });
  it('écrit les axes et les valeurs, puis ne récrit rien au réimport', () => {
    const { file, cleanup } = catalogue([tee('TEE-S-B', 'S', 'Bleu'), tee('TEE-S-R', 'S', 'Rouge')]);
    const oneAxis = catalogue([
      row({ sku: 'TEE-S-B', product: 'TEE', name: 'Tee', slug: 'tee', option1_name: 'Taille', option1: 'S' }),
    ]);
    try {
      const result = scenario({
        imports: [{ csv: file }, { csv: file }, { csv: oneAxis.file, options: { allowRemoveVariants: true } }],
        queries: { options: 'SELECT position, name FROM product_options ORDER BY position' },
      });
      expect(result.runs[0].issues).toEqual([]);
      expect(result.runs[1].statements).toBe(0);
      const [product] = result.catalogue;
      expect(product.variants.filter((v) => v.active === 1).map((v) => [v.label, v.option1, v.option2])).toEqual([['S', 'S', null]]);
      // Back to one axis: the second's name is cleared.
      expect(result.queries.options).toEqual([{ position: 1, name: 'Taille' }]);
    } finally {
      cleanup();
      oneAxis.cleanup();
    }
  });
  it('tient les limites et le libellé de la boutique', () => {
    expect(OPTION_TEXT_MAX).toBe(workerOptions.OPTION_TEXT_MAX);
    expect(MAX_COMBINATIONS).toBe(workerOptions.MAX_COMBINATIONS);
    for (const [a, b] of [['M', 'Bleu'], ['M', null], ['Écru', 'Lin lavé']]) {
      expect(variantLabel(a, b)).toBe(workerOptions.composeVariantLabel(a, b));
    }
  });
});
