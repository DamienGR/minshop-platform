/**
 * A photo is stored without the place it was taken (ticket #291), by every
 * route that receives one, on the built Worker.
 *
 * The cleaning is a unit (features/media/metadata.ts) and `uploadMedia()` runs
 * it; what only the pipeline shows is that each of the four screens that take
 * a photo — a new product, the product form, its gallery, Médias — ends in an
 * object that carries no position, read back from the bucket the storefront
 * serves, and that a photo that cannot be read through is refused before
 * anything is stored.
 *
 * And the photos stored before (lot 2): Médias counts them, then stores each
 * again without its metadata under a new key, the storefront following.
 *
 * Run: node --experimental-strip-types test/integration/media-metadata.mjs
 * (after a build — `npm run verify` builds first.)
 */
import assert from 'node:assert/strict';
import { startBuiltWorker } from '../helpers/built-worker.mjs';
import { hashPassword } from '../../src/features/auth/password.ts';
import { t, tn } from '../../src/features/i18n/index.ts';
import {
  TELLTALES,
  brokenImages,
  containsText,
  jpegOrientation,
  phoneJpeg,
  phonePng,
  phoneWebp,
} from '../helpers/image-metadata.mjs';

const ORIGIN = 'https://store.test';
const PASSWORD = 'media-metadata-suite-admin-password';
const PRODUCT = 'prod_gps0000001';

const worker = await startBuiltWorker({
  vars: { CANONICAL_ORIGIN: ORIGIN, AUTH_SECRET: 'media-metadata-suite-auth-secret' },
});

let failures = 0;
const check = async (name, fn) => {
  try {
    await fn();
    console.log(`  ✓ ${name}`);
  } catch (err) {
    failures++;
    console.error(`  ✗ ${name}\n    ${err.message}`);
  }
};

try {
  const { db, fetch } = worker;
  const bucket = await worker.bucket();
  await db.prepare("INSERT INTO settings (key, value) VALUES ('setup_complete', '1')").run();
  await db
    .prepare("INSERT INTO settings (key, value) VALUES ('admin_password_hash', ?)")
    .bind(await hashPassword(PASSWORD))
    .run();
  await db
    .prepare(
      `INSERT INTO products (public_id, name, slug, description, price_cents, currency, stock, active)
       VALUES (?, 'Vase', 'vase', '', 3200, 'eur', 3, 1)`,
    )
    .bind(PRODUCT)
    .run();

  const login = await fetch('/admin/login', {
    method: 'POST',
    headers: { origin: ORIGIN, 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ password: PASSWORD }).toString(),
  });
  assert.equal(login.status, 303, 'the admin login failed');
  const session = (login.headers.get('set-cookie') ?? '').split(';')[0];

  /**
   * A multipart post, as the admin's forms send one. Encoded here, boundary
   * and all: miniflare's dispatch does not set the header for a FormData body.
   */
  const post = async (path, fields) => {
    const form = new FormData();
    for (const [name, value] of fields) form.append(name, value);
    const encoded = new Request(ORIGIN, { method: 'POST', body: form });
    return fetch(path, {
      method: 'POST',
      headers: { origin: ORIGIN, cookie: session, 'content-type': encoded.headers.get('content-type') },
      body: await encoded.arrayBuffer(),
    });
  };
  const photo = (bytes, name, type = 'image/jpeg') => new File([bytes], name, { type });
  const productFields = (name, slug) => [
    ['name', name],
    ['slug', slug],
    ['price', '32'],
    ['stock', '3'],
    ['currency', 'eur'],
    ['active', 'on'],
    ['requires_shipping', 'on'],
  ];

  /** Rows added to Médias since `afterId`, with the object each one names. */
  const storedSince = async (afterId) => {
    const { results } = await db
      .prepare('SELECT id, image_key, size_bytes, width, height FROM media WHERE id > ? ORDER BY id')
      .bind(afterId)
      .all();
    return Promise.all(
      results.map(async (row) => {
        const object = await bucket.get(row.image_key);
        assert.ok(object, `no object under ${row.image_key}`);
        return { ...row, bytes: new Uint8Array(await object.arrayBuffer()) };
      }),
    );
  };
  const lastMediaId = async () => (await db.prepare('SELECT COALESCE(MAX(id), 0) AS id FROM media').first()).id;

  /** The witness photo, as stored: no position, no XMP or IPTC, upright, its profile kept. */
  const assertCleaned = (stored, what) => {
    for (const word of TELLTALES) assert.ok(!containsText(stored.bytes, word), `${what}: « ${word} » was stored`);
    assert.equal(jpegOrientation(stored.bytes), 6, `${what}: the orientation was lost`);
    assert.ok(containsText(stored.bytes, 'ICC_PROFILE'), `${what}: the colour profile was dropped`);
    assert.equal(stored.size_bytes, stored.bytes.byteLength, `${what}: the row does not weigh the object`);
    assert.deepEqual([stored.width, stored.height], [16, 8], `${what}: dimensions`);
  };

  console.log('Les quatre routes qui reçoivent une photo');

  await check('a new product’s photo', async () => {
    const before = await lastMediaId();
    const created = await post('/api/admin/products', [
      ...productFields('Bol', 'bol'),
      ['image', photo(phoneJpeg({ orientation: 6 }), 'IMG_0001.jpg')],
    ]);
    assert.equal(created.status, 303);
    assert.equal(new URL(created.headers.get('location'), ORIGIN).pathname, '/admin/products', created.headers.get('location'));
    const stored = await storedSince(before);
    assert.equal(stored.length, 1);
    assertCleaned(stored[0], 'new product');
  });

  await check('the product form’s photo', async () => {
    const before = await lastMediaId();
    const saved = await post(`/api/admin/products/${PRODUCT}`, [
      ...productFields('Vase', 'vase'),
      ['stock_seen', '3'],
      ['image', photo(phoneJpeg({ orientation: 6 }), 'IMG_0002.jpg')],
    ]);
    assert.equal(saved.status, 303);
    assert.equal(new URL(saved.headers.get('location'), ORIGIN).pathname, '/admin/products', saved.headers.get('location'));
    const stored = await storedSince(before);
    assert.equal(stored.length, 1);
    assertCleaned(stored[0], 'product form');
  });

  await check('the gallery’s photos', async () => {
    const before = await lastMediaId();
    const added = await post(`/api/admin/products/${PRODUCT}/images`, [
      ['_action', 'add'],
      ['images', photo(phoneJpeg({ orientation: 6 }), 'IMG_0003.jpg')],
      ['images', photo(phoneJpeg({ orientation: 6 }), 'IMG_0004.jpg')],
    ]);
    assert.equal(added.status, 303);
    assert.ok(!new URL(added.headers.get('location'), ORIGIN).searchParams.has('error'), added.headers.get('location'));
    const stored = await storedSince(before);
    assert.equal(stored.length, 2);
    for (const one of stored) assertCleaned(one, 'gallery');
  });

  await check('Médias, a JPEG, a PNG and a WebP at once', async () => {
    const before = await lastMediaId();
    const uploaded = await post('/api/admin/media', [
      ['files', photo(phoneJpeg({ orientation: 6 }), 'IMG_0005.jpg')],
      ['files', photo(phonePng(), 'capture.png', 'image/png')],
      ['files', photo(phoneWebp(), 'photo.webp', 'image/webp')],
    ]);
    assert.equal(uploaded.status, 303);
    assert.equal(new URL(uploaded.headers.get('location'), ORIGIN).pathname, '/admin/media');
    const [jpeg, png, webp] = await storedSince(before);
    assertCleaned(jpeg, 'Médias');
    for (const [what, stored, markers] of [['PNG', png, ['eXIf', 'iTXt', 'tEXt']], ['WebP', webp, ['EXIF', 'XMP ']]]) {
      for (const word of [...markers, ...TELLTALES]) assert.ok(!containsText(stored.bytes, word), `${what}: « ${word} » was stored`);
      assert.deepEqual([stored.width, stored.height], [16, 8], `${what}: dimensions`);
    }
  });

  console.log('Une photo illisible');

  await check('is refused by Médias with nothing stored, the batch included', async () => {
    const before = await lastMediaId();
    const truncated = brokenImages()['JPEG cut in its scan'];
    const refused = await post('/api/admin/media', [
      ['files', photo(phoneJpeg(), 'bonne.jpg')],
      ['files', photo(truncated, 'tronquee.jpg')],
    ]);
    assert.equal(refused.status, 303);
    const to = new URL(refused.headers.get('location'), ORIGIN);
    assert.equal(to.searchParams.get('error'), t('admin.media.error.type'));
    assert.deepEqual(await storedSince(before), []);
  });

  await check('is refused by the gallery, by the product form and at creation', async () => {
    const before = await lastMediaId();
    for (const [what, bytes] of Object.entries(brokenImages()).filter(([what]) => what.startsWith('JPEG'))) {
      const gallery = await post(`/api/admin/products/${PRODUCT}/images`, [['_action', 'add'], ['images', photo(bytes, 'x.jpg')]]);
      assert.equal(new URL(gallery.headers.get('location'), ORIGIN).searchParams.get('error'), t('admin.media.error.type'), what);
      const form = await post(`/api/admin/products/${PRODUCT}`, [...productFields('Vase', 'vase'), ['stock_seen', '3'], ['image', photo(bytes, 'x.jpg')]]);
      assert.equal(new URL(form.headers.get('location'), ORIGIN).searchParams.get('error'), t('admin.media.error.type'), what);
      const creation = await post('/api/admin/products', [...productFields('Tasse', 'tasse'), ['image', photo(bytes, 'x.jpg')]]);
      assert.equal(new URL(creation.headers.get('location'), ORIGIN).searchParams.get('error'), t('admin.media.error.type'), what);
    }
    assert.deepEqual(await storedSince(before), []);
  });

  console.log('Les photos rangées avant (lot 2)');

  await check('Médias counts them, then stores them again without it, under a new key', async () => {
    // A photo as an upload stored it before ticket #291: the object as it came.
    const oldKey = 'media/0a1b2c3d4e5f60718293.jpg';
    const original = phoneJpeg({ orientation: 6 });
    await bucket.put(oldKey, original, { httpMetadata: { contentType: 'image/jpeg' } });
    const row = await db
      .prepare(
        `INSERT INTO media (image_key, original_name, mime_type, size_bytes, width, height, public_id)
         VALUES (?1, 'IMG_0100.jpg', 'image/jpeg', ?2, 16, 8, 'med_gps0000000000000001') RETURNING id`,
      )
      .bind(oldKey, original.byteLength)
      .first();
    await db.prepare('UPDATE products SET image_key = ?1 WHERE public_id = ?2').bind(oldKey, PRODUCT).run();
    const served = await fetch(`/images/${oldKey}`);
    assert.equal(served.status, 200);
    assert.ok(containsText(new Uint8Array(await served.arrayBuffer()), 'GPSLatitude'), 'the witness is served with its place');

    const page = async () => (await fetch('/admin/media', { headers: { cookie: session } })).text();
    const form = (fields) =>
      fetch('/api/admin/media/metadata', {
        method: 'POST',
        headers: { origin: ORIGIN, cookie: session, 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams(fields).toString(),
      });
    const report = (response) => {
      assert.equal(response.status, 303);
      const to = new URL(response.headers.get('location'), ORIGIN);
      assert.equal(to.pathname, '/admin/media');
      return Object.fromEntries(to.searchParams);
    };

    // Only the photo stored before is offered: the uploads above were stored clean.
    let html = await page();
    assert.ok(html.includes(t('admin.media.metadata.check')), 'no « Vérifier les photos »');
    assert.ok(html.includes(tn('admin.media.metadata.unchecked.one', 'admin.media.metadata.unchecked.other', 1)));

    const checked = report(await form({ pass: 'check' }));
    assert.equal(checked.metadata, 'done');
    assert.equal(checked.pass, 'check');
    assert.equal(checked.checked, '1');
    assert.equal(checked.located, '1');
    assert.equal((await db.prepare('SELECT metadata FROM media WHERE id = ?1').bind(row.id).first()).metadata, 'location');
    assert.ok(await bucket.get(oldKey), 'the check changes no file');

    html = await page();
    assert.ok(html.includes(t('admin.media.metadata.clean')), 'no « Retirer ces informations »');
    assert.ok(html.includes(tn('admin.media.metadata.found.location.one', 'admin.media.metadata.found.location.other', 1)));

    const cleaned = report(await form({ pass: 'clean' }));
    assert.equal(cleaned.metadata, 'done');
    assert.equal(cleaned.cleaned, '1');

    const moved = await db.prepare('SELECT image_key, source_key, metadata, size_bytes FROM media WHERE id = ?1').bind(row.id).first();
    assert.notEqual(moved.image_key, oldKey);
    assert.equal(moved.source_key, oldKey);
    assert.equal(moved.metadata, 'clean');
    const product = await db.prepare('SELECT image_key FROM products WHERE public_id = ?1').bind(PRODUCT).first();
    assert.equal(product.image_key, moved.image_key);
    assert.equal(await bucket.get(oldKey), null, 'the old file is deleted');
    const stored = new Uint8Array(await (await bucket.get(moved.image_key)).arrayBuffer());
    assertCleaned({ ...moved, width: 16, height: 8, bytes: stored }, 'lot 2');

    const fresh = await fetch(`/images/${moved.image_key}`);
    assert.equal(fresh.status, 200);
    assert.equal(containsText(new Uint8Array(await fresh.arrayBuffer()), 'GPSLatitude'), false);

    // Nothing left to offer.
    html = await page();
    assert.ok(!html.includes(t('admin.media.metadata.heading')), 'the frame stays after everything was cleaned');
  });

  await check('a post that names no pass is refused', async () => {
    const response = await fetch('/api/admin/media/metadata', {
      method: 'POST',
      headers: { origin: ORIGIN, cookie: session, 'content-type': 'application/x-www-form-urlencoded' },
      body: 'pass=everything',
    });
    assert.equal(response.status, 303);
    assert.equal(new URL(response.headers.get('location'), ORIGIN).searchParams.get('error'), t('admin.media.error.unknownAction'));
  });
} finally {
  await worker.dispose();
}

if (failures > 0) {
  console.error(`\n${failures} check(s) failed`);
  process.exit(1);
}
console.log('\nUne photo est rangée sans le lieu où elle a été prise, quelle que soit la route.');
