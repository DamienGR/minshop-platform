import assert from 'node:assert/strict';
import { Miniflare } from 'miniflare';
import { applyMigrations } from '../helpers/d1-schema.mjs';
import { GIF_1X1 } from '../helpers/image-bytes.mjs';
import {
  JPEG_16X8,
  TELLTALES,
  brokenImages,
  containsText,
  exifOnlyJpeg,
  jpegOrientation,
  phoneJpeg,
  phonePng,
} from '../helpers/image-metadata.mjs';
import { readImageDimensions } from '../../src/features/media/dimensions.ts';
import { sniffImageMime } from '../../src/features/media/sniff.ts';
import {
  METADATA_BATCH,
  checkStoredMedia,
  cleanStoredMedia,
  countForPassAfter,
  emptyMetadataTally,
  listForPass,
  metadataSummary,
  tallyMetadata,
} from '../../src/features/media/metadataPass.ts';

/**
 * The photos stored before ticket #291 kept the place they were taken. Médias
 * reads them once and counts (`pass=check`), then stores each again without
 * its metadata (`pass=clean`), the way « Optimiser » moves a photo (invariant
 * 10): under a new key, every reference moved in one batch guarded on the
 * row, the old object deleted last, the first key kept in `source_key`.
 *
 * Against a real D1 with every migration applied (0069 included); the bucket is
 * in memory, with the calls it saw.
 *
 * Run: node --experimental-strip-types test/integration/media-metadata-pass.mjs
 */

const mf = new Miniflare({
  modules: true,
  script: 'export default { fetch() { return new Response("ok") } }',
  compatibilityDate: '2026-07-20',
  d1Databases: ['DB'],
});

let failures = 0;
const check = async (name, fn) => {
  try {
    await fn();
    console.log(`  ✓ ${name}`);
  } catch (error) {
    failures++;
    console.error(`  ✗ ${name}\n    ${error.stack ?? error.message}`);
  }
};

function memoryStorage() {
  const objects = new Map();
  const calls = { get: 0, put: 0, delete: 0 };
  return {
    objects,
    calls,
    async put(key, data, contentType) {
      calls.put++;
      objects.set(key, { bytes: new Uint8Array(data.slice(0)), contentType });
    },
    async get(key) {
      calls.get++;
      const object = objects.get(key);
      return object ? { body: new Blob([object.bytes]).stream(), contentType: object.contentType } : null;
    },
    async delete(key) {
      calls.delete++;
      objects.delete(key);
    },
  };
}

const hex = () => [...crypto.getRandomValues(new Uint8Array(10))].map((b) => b.toString(16).padStart(2, '0')).join('');
const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' };

const hasTelltale = (bytes) => TELLTALES.some((text) => containsText(bytes, text));

try {
  const db = await mf.getD1Database('DB');
  await applyMigrations(db);

  /** A photo stored before ticket #291: its object as it came, its row never read. */
  const store = async (storage, bytes, fields = {}) => {
    const type = sniffImageMime(bytes) ?? 'image/jpeg';
    const key = fields.key ?? `media/${hex()}.${EXT[type]}`;
    if (fields.object !== false) storage.objects.set(key, { bytes, contentType: type });
    const dimensions = readImageDimensions(bytes);
    return db
      .prepare(
        `INSERT INTO media (image_key, original_name, mime_type, size_bytes, width, height, public_id, source_key, metadata)
         VALUES (?1, 'photo.jpg', ?2, ?3, ?4, ?5, ?6, ?7, ?8) RETURNING *`,
      )
      .bind(
        key,
        type,
        bytes.byteLength,
        dimensions?.width ?? null,
        dimensions?.height ?? null,
        `med_${hex()}`,
        fields.sourceKey ?? null,
        fields.metadata ?? null,
      )
      .first();
  };
  const mediaRow = (id) => db.prepare('SELECT * FROM media WHERE id = ?1').bind(id).first();

  const reset = async () => {
    await db.batch(
      [
        'DELETE FROM page_media',
        'DELETE FROM pages',
        'DELETE FROM product_variants',
        'DELETE FROM product_images',
        'DELETE FROM product_categories',
        'DELETE FROM products',
        'DELETE FROM categories',
        'DELETE FROM media',
        "DELETE FROM settings WHERE key = 'logo_image_key'",
      ].map((sql) => db.prepare(sql)),
    );
  };

  /** A whole pass, request after request, as Médias runs it. */
  const runPass = async (storage, pass) => {
    let total = emptyMetadataTally();
    let after = 0;
    const results = [];
    for (;;) {
      const photos = await listForPass(db, pass, after, METADATA_BATCH);
      if (photos.length === 0) break;
      assert.ok(photos.length <= METADATA_BATCH);
      for (const photo of photos) {
        const result = pass === 'check' ? await checkStoredMedia(db, storage, photo) : await cleanStoredMedia(db, storage, photo);
        total = tallyMetadata(total, result);
        results.push(result);
        after = photo.id;
      }
      if ((await countForPassAfter(db, pass, after)) === 0) break;
    }
    return { total, results };
  };

  console.log('Retirer le lieu des photos déjà rangées (ticket #291, lot 2)');

  await check('the check reads every photo never read, records what it carries, and changes no file', async () => {
    await reset();
    const storage = memoryStorage();
    const located = await store(storage, phoneJpeg({ orientation: 6, gps: true }));
    const other = await store(storage, exifOnlyJpeg({ orientation: 6, gps: false }));
    const clean = await store(storage, JPEG_16X8);
    const gif = await store(storage, GIF_1X1);
    // Its eXIf block carries the place too.
    const png = await store(storage, phonePng());
    const unreadable = await store(storage, brokenImages()['JPEG cut in its scan']);
    const missing = await store(storage, JPEG_16X8, { object: false });
    // Outside `media/`: a page's body could name it inside another key.
    const legacy = await store(storage, phoneJpeg(), { key: 'legacy-photo.jpg' });
    // Stored since ticket #291: never read again.
    const recent = await store(storage, JPEG_16X8, { metadata: 'clean' });
    const keysBefore = [...storage.objects.keys()].sort();

    assert.deepEqual(await metadataSummary(db), { unchecked: 7, location: 0, other: 0, unreadable: 0 });

    const { total } = await runPass(storage, 'check');
    assert.deepEqual(total, { checked: 6, located: 2, other: 1, unreadable: 1, cleaned: 0, missed: 1 });

    const states = {};
    for (const [name, row] of Object.entries({ located, other, clean, gif, png, unreadable, missing, legacy, recent })) {
      states[name] = (await mediaRow(row.id)).metadata;
    }
    assert.deepEqual(states, {
      located: 'location',
      other: 'other',
      clean: 'clean',
      gif: 'clean',
      png: 'location',
      unreadable: 'unreadable',
      missing: null,
      legacy: null,
      recent: 'clean',
    });
    assert.deepEqual(await metadataSummary(db), { unchecked: 1, location: 2, other: 1, unreadable: 1 });

    // Reading changes nothing: same objects, same keys, nothing written.
    assert.deepEqual([...storage.objects.keys()].sort(), keysBefore);
    assert.equal(storage.calls.put, 0);
    assert.equal(storage.calls.delete, 0);
    assert.equal((await mediaRow(located.id)).image_key, located.image_key);

    // A photo read once is never offered to the check again; the missing one is.
    assert.equal((await checkStoredMedia(db, storage, await mediaRow(located.id))).status, 'skipped');
    assert.deepEqual(
      (await listForPass(db, 'check', 0, 100)).map((row) => row.id),
      [missing.id],
    );
  });

  await check('the cleaning stores each photo again without it, and every place that shows it follows', async () => {
    await reset();
    const storage = memoryStorage();
    const photo = await store(storage, phoneJpeg({ orientation: 6, gps: true }));
    const neighbour = await store(storage, JPEG_16X8);
    await runPass(storage, 'check');
    const oldKey = photo.image_key;
    assert.equal((await mediaRow(photo.id)).metadata, 'location');

    const product = await db
      .prepare(`INSERT INTO products (name, price_cents, image_key) VALUES ('Vase', 3200, ?1) RETURNING id`)
      .bind(oldKey)
      .first();
    const cover = await db
      .prepare(`INSERT INTO product_images (product_id, image_key, position, alt) VALUES (?1, ?2, 0, 'Vase bleu') RETURNING id`)
      .bind(product.id, oldKey)
      .first();
    await db
      .prepare(`INSERT INTO product_images (product_id, image_key, position) VALUES (?1, ?2, 1)`)
      .bind(product.id, neighbour.image_key)
      .run();
    const variant = await db
      .prepare(`INSERT INTO product_variants (product_id, label, price_cents, image_id) VALUES (?1, 'Bleu', 3200, ?2) RETURNING id`)
      .bind(product.id, cover.id)
      .first();
    const category = await db
      .prepare(`INSERT INTO categories (name, slug, image_key) VALUES ('Vases', 'vases', ?1) RETURNING id`)
      .bind(oldKey)
      .first();
    await db.prepare(`INSERT INTO settings (key, value) VALUES ('logo_image_key', ?1)`).bind(oldKey).run();
    const body = [`![Le vase](/images/${oldKey})`, `![Un autre](/images/${neighbour.image_key})`].join('\n\n');
    const zones = JSON.stringify({ intro: `![Atelier](/images/${oldKey} "gauche")` });
    const page = await db
      .prepare(`INSERT INTO pages (title, slug, body_markdown, zones) VALUES ('L’atelier', 'atelier', ?1, ?2) RETURNING id`)
      .bind(body, zones)
      .first();
    await db.prepare('INSERT INTO page_media (page_id, media_id) VALUES (?1, ?2)').bind(page.id, photo.id).run();

    const { total, results } = await runPass(storage, 'clean');
    assert.deepEqual(total, { checked: 0, located: 0, other: 0, unreadable: 0, cleaned: 1, missed: 0 });
    const [result] = results;
    assert.equal(result.status, 'cleaned');
    assert.equal(result.oldKey, oldKey);
    assert.match(result.newKey, /^media\/[0-9a-f]{20}\.jpg$/);
    const newKey = result.newKey;

    // The same media item, its first key kept for the catalogue importer.
    const moved = await mediaRow(photo.id);
    assert.equal(moved.public_id, photo.public_id);
    assert.equal(moved.image_key, newKey);
    assert.equal(moved.source_key, oldKey);
    assert.equal(moved.metadata, 'clean');
    assert.equal(moved.mime_type, 'image/jpeg');
    assert.equal(moved.width, photo.width);
    assert.equal(moved.height, photo.height);

    // The bucket: the new file without what it carried, still upright and in
    // its colours; the old file gone.
    assert.equal(storage.objects.has(oldKey), false);
    const stored = storage.objects.get(newKey);
    assert.equal(stored.contentType, 'image/jpeg');
    assert.equal(moved.size_bytes, stored.bytes.byteLength);
    assert.ok(stored.bytes.byteLength < photo.size_bytes);
    assert.equal(hasTelltale(stored.bytes), false, 'no position, XMP, IPTC, comment or second image');
    assert.equal(jpegOrientation(stored.bytes), 6);
    assert.ok(containsText(stored.bytes, 'ICC_PROFILE'));
    assert.deepEqual(readImageDimensions(stored.bytes), readImageDimensions(JPEG_16X8));

    // Every place that showed it, the neighbour untouched.
    assert.equal((await db.prepare('SELECT image_key FROM products WHERE id = ?1').bind(product.id).first()).image_key, newKey);
    const gallery = await db
      .prepare('SELECT id, image_key, alt FROM product_images WHERE product_id = ?1 ORDER BY position')
      .bind(product.id)
      .all();
    assert.deepEqual(
      gallery.results.map((image) => [image.id, image.image_key, image.alt]),
      [
        [cover.id, newKey, 'Vase bleu'],
        [gallery.results[1].id, neighbour.image_key, null],
      ],
    );
    assert.equal((await db.prepare('SELECT image_id FROM product_variants WHERE id = ?1').bind(variant.id).first()).image_id, cover.id);
    assert.equal((await db.prepare('SELECT image_key FROM categories WHERE id = ?1').bind(category.id).first()).image_key, newKey);
    assert.equal((await db.prepare(`SELECT value FROM settings WHERE key = 'logo_image_key'`).first()).value, newKey);
    const pageRow = await db.prepare('SELECT body_markdown, zones FROM pages WHERE id = ?1').bind(page.id).first();
    assert.equal(pageRow.body_markdown, body.replaceAll(oldKey, newKey));
    assert.equal(pageRow.zones, zones.replaceAll(oldKey, newKey));
    assert.deepEqual(
      (await db.prepare('SELECT media_id FROM page_media WHERE page_id = ?1').bind(page.id).all()).results.map((link) => link.media_id),
      [photo.id],
    );
    assert.equal(storage.objects.has(neighbour.image_key), true);

    // Nothing left to offer, and a second pass moves nothing.
    assert.deepEqual(await metadataSummary(db), { unchecked: 0, location: 0, other: 0, unreadable: 0 });
    const puts = storage.calls.put;
    assert.deepEqual((await runPass(storage, 'clean')).results, []);
    assert.equal(storage.calls.put, puts);
  });

  await check('a photo already optimized keeps its first key as the source', async () => {
    await reset();
    const storage = memoryStorage();
    const photo = await store(storage, phoneJpeg(), { sourceKey: 'media/0123456789abcdef0123.jpg', metadata: 'location' });
    const { results } = await runPass(storage, 'clean');
    assert.equal(results[0].status, 'cleaned');
    const moved = await mediaRow(photo.id);
    assert.equal(moved.source_key, 'media/0123456789abcdef0123.jpg');
    assert.equal(moved.image_key, results[0].newKey);
  });

  await check('a row deleted or moved meanwhile: nothing moves, and the new file does not stay behind', async () => {
    await reset();
    const storage = memoryStorage();
    const photo = await store(storage, phoneJpeg(), { metadata: 'location' });
    const listed = await listForPass(db, 'clean', 0, METADATA_BATCH);
    // Another pass got there first: the row is at another key now.
    await db.prepare(`UPDATE media SET image_key = 'media/ffffffffffffffffffff.jpg' WHERE id = ?1`).bind(photo.id).run();
    const result = await cleanStoredMedia(db, storage, listed[0]);
    assert.deepEqual(result, { status: 'failed', reason: 'conflict' });
    assert.deepEqual([...storage.objects.keys()], [photo.image_key], 'the old file kept, the new one deleted');
  });

  await check('a photo the cleaning cannot read is recorded as unreadable, and left as it is', async () => {
    await reset();
    const storage = memoryStorage();
    const broken = brokenImages()['JPEG whose segment runs past the file'];
    const photo = await store(storage, broken, { metadata: 'other' });
    const { total } = await runPass(storage, 'clean');
    assert.deepEqual(total, { checked: 0, located: 0, other: 0, unreadable: 1, cleaned: 0, missed: 0 });
    const row = await mediaRow(photo.id);
    assert.equal(row.metadata, 'unreadable');
    assert.equal(row.image_key, photo.image_key);
    assert.deepEqual(storage.objects.get(photo.image_key).bytes, broken);
    assert.deepEqual(await metadataSummary(db), { unchecked: 0, location: 0, other: 0, unreadable: 1 });
  });
} finally {
  await mf.dispose();
}

if (failures > 0) {
  console.error(`\n${failures} check(s) failed.`);
  process.exit(1);
}
console.log('\nAll checks passed.');
