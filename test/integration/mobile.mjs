/**
 * The admin's « Mobile » section (ADR 0037, ticket #290), on the built Worker
 * against a real D1.
 *
 * The pure halves have their unit suites (photo, tray, form, manifest,
 * stockAdjust). What only the pipeline shows: a photo the phone sent to the
 * library becomes a product's, created inactive with its variants and their
 * photos; a photo joins an existing product and its variant; and the two stock
 * gestures, run while a real reservation takes a unit, never give a sold unit
 * back — the order a merchant and a buyer actually meet in. The stock gesture
 * is also run directly, with a purger that records, to show the product page
 * is purged when the level a shopper sees changes, and only then.
 *
 * Run: node --experimental-strip-types test/integration/mobile.mjs
 * (after a build — `npm run verify` builds first.)
 */
import assert from 'node:assert/strict';
import { startBuiltWorker } from '../helpers/built-worker.mjs';
import { phoneJpeg, TELLTALES, containsText } from '../helpers/image-metadata.mjs';
import { t } from '../../src/features/i18n/index.ts';
import { releaseInventoryReservation, reserveInventory } from '../../src/features/orders/reservations.ts';
import { applyStockGesture } from '../../src/features/mobile/stock.ts';
import { hashPassword } from '../../src/features/auth/password.ts';

const ORIGIN = 'https://store.test';
const PASSWORD = 'mobile-suite-admin-password';
const FORM = 'application/x-www-form-urlencoded';
const STORE_NAME = 'Atelier Lune';

const worker = await startBuiltWorker({
  vars: { CANONICAL_ORIGIN: ORIGIN, AUTH_SECRET: 'mobile-suite-auth-secret' },
});

let failures = 0;
const check = async (name, fn) => {
  try {
    await fn();
    console.log(`  ✓ ${name}`);
  } catch (err) {
    failures++;
    console.error(`  ✗ ${name}\n    ${err.stack ?? err.message}`);
  }
};

try {
  const { db, fetch } = worker;
  await db.prepare("INSERT INTO settings (key, value) VALUES ('setup_complete', '1')").run();
  await db.prepare("INSERT INTO settings (key, value) VALUES ('store_name', ?)").bind(STORE_NAME).run();
  await db
    .prepare("INSERT INTO settings (key, value) VALUES ('admin_password_hash', ?)")
    .bind(await hashPassword(PASSWORD))
    .run();

  const login = await fetch('/admin/login', {
    method: 'POST',
    headers: { origin: ORIGIN, 'content-type': FORM },
    body: new URLSearchParams({ password: PASSWORD }).toString(),
  });
  assert.equal(login.status, 303, 'the admin login failed');
  const session = (login.headers.get('set-cookie') ?? '').split(';')[0];

  /** A form post as the phone's page sends it. */
  const post = (path, fields, { json = false } = {}) => {
    const body = new URLSearchParams();
    for (const [name, value] of fields) body.append(name, value);
    return fetch(path, {
      method: 'POST',
      headers: { origin: ORIGIN, 'content-type': FORM, cookie: session, ...(json ? { accept: 'application/json' } : {}) },
      body: body.toString(),
    });
  };
  const get = (path) => fetch(path, { headers: { cookie: session } });
  const location = (response) => new URL(response.headers.get('location') ?? '', ORIGIN);

  /** One photo to the library, as the phone's script sends it: JSON back. */
  const upload = async (name, bytes = phoneJpeg()) => {
    const form = new FormData();
    form.append('files', new File([bytes], name, { type: 'image/jpeg' }));
    const encoded = new Request('https://encode.invalid/', { method: 'POST', body: form });
    const response = await fetch('/api/admin/media', {
      method: 'POST',
      headers: {
        origin: ORIGIN,
        cookie: session,
        accept: 'application/json',
        'content-type': encoded.headers.get('content-type'),
      },
      body: await encoded.arrayBuffer(),
    });
    assert.equal(response.status, 200, `the upload of ${name} failed`);
    const [media] = (await response.json()).media;
    assert.match(media.id, /^med_/);
    return media;
  };

  const product = (publicId) => db.prepare('SELECT * FROM products WHERE public_id = ?').bind(publicId).first();
  const gallery = async (productId) =>
    (await db.prepare('SELECT id, image_key FROM product_images WHERE product_id = ? ORDER BY position, id').bind(productId).all()).results;
  const variants = async (productId) =>
    (await db.prepare('SELECT * FROM product_variants WHERE product_id = ? ORDER BY position, id').bind(productId).all()).results;
  const countProducts = async () => (await db.prepare('SELECT COUNT(*) AS n FROM products').first()).n;
  const createdId = (response) => {
    assert.equal(response.status, 303, `expected a redirect, got ${response.status}`);
    const to = location(response);
    const match = /^\/admin\/mobile\/products\/(prod_[0-9a-z]+)$/.exec(to.pathname);
    assert.ok(match, `the create went to ${to.pathname}${to.search}`);
    return match[1];
  };

  const first = await upload('IMG_0001.jpg');
  const second = await upload('IMG_0002.jpg');

  let plain;
  await check('« Nouveau produit » creates the product inactive, its photos in order, the first the main one', async () => {
    const created = await post('/api/admin/mobile/products', [
      ['name', 'Bol émaillé'],
      ['price', '24,90'],
      ['stock', '5'],
      ['photo', first.id],
      ['photo', second.id],
    ]);
    plain = createdId(created);
    assert.equal(location(created).searchParams.get('created'), '1');
    const row = await product(plain);
    assert.equal(row.active, 0, 'a phone product is created inactive');
    assert.equal(row.price_cents, 2490);
    assert.equal(row.stock, 5);
    assert.equal(row.requires_shipping, 1);
    assert.equal(row.weight_grams, null, 'its weight waits for the computer');
    assert.equal(row.slug, 'bol-emaille');
    assert.deepEqual((await gallery(row.id)).map((image) => image.image_key), [first.imageKey, second.imageKey]);
    assert.equal(row.image_key, first.imageKey, 'the first photo is the main one');
  });

  let declined;
  await check('a product with variants: each with its stock, its price and its own photo in the gallery', async () => {
    const third = await upload('IMG_0003.jpg');
    const created = await post('/api/admin/mobile/products', [
      ['name', 'Écharpe'],
      ['price', '30'],
      ['has_variants', 'on'],
      ['variant_label', 'Couleur'],
      ['photo', first.id],
      ['v_label', 'Rouge'], ['v_stock', '4'], ['v_price', ''], ['v_photo', first.id],
      ['v_label', ''], ['v_stock', ''], ['v_price', ''], ['v_photo', ''],
      ['v_label', 'Bleu'], ['v_stock', '1'], ['v_price', '32,50'], ['v_photo', third.id],
    ]);
    declined = createdId(created);
    const row = await product(declined);
    assert.equal(row.active, 0);
    assert.equal(row.variant_label, 'Couleur');
    assert.equal(row.stock, 0, 'the variants carry the stock');
    const images = await gallery(row.id);
    assert.deepEqual(images.map((image) => image.image_key), [first.imageKey, third.imageKey], 'a variant’s photo joins the gallery');
    const rows = await variants(row.id);
    assert.deepEqual(
      rows.map((v) => [v.label, v.stock, v.price_cents, v.image_id]),
      [
        ['Rouge', 4, 3000, images[0].id],
        ['Bleu', 1, 3250, images[1].id],
      ],
    );
  });

  await check('a refused product is not created, and the phone is told why', async () => {
    const before = await countProducts();
    const missing = await post('/api/admin/mobile/products', [['name', ''], ['price', '3']]);
    assert.equal(missing.status, 303);
    assert.equal(location(missing).pathname, '/admin/mobile/new');
    assert.equal(location(missing).searchParams.get('error'), t('admin.products.error.nameRequired'));
    const asked = await post('/api/admin/mobile/products', [['name', 'Tasse'], ['price', 'trois']], { json: true });
    assert.equal(asked.status, 400);
    assert.deepEqual(await asked.json(), { error: t('admin.products.error.price') });
    // A photo deleted from the library in between: nothing is created.
    const gone = await post('/api/admin/mobile/products', [['name', 'Tasse'], ['price', '3'], ['photo', 'med_0000000zzz']]);
    assert.equal(location(gone).searchParams.get('error'), t('admin.media.error.gone'));
    assert.equal(await countProducts(), before);
  });

  await check('a photo joins an existing product and becomes its variant’s; sent twice, it is not an error', async () => {
    const fourth = await upload('IMG_0004.jpg');
    const row = await product(declined);
    const [, blue] = await variants(row.id);
    const fields = [['_action', 'attach'], ['photo', fourth.id], ['variant', blue.public_id]];
    const attached = await post(`/api/admin/mobile/products/${declined}`, fields);
    assert.equal(attached.status, 303);
    assert.equal(location(attached).pathname, `/admin/mobile/products/${declined}`);
    assert.equal(location(attached).searchParams.get('ok'), t('admin.mobile.product.attached.one', { count: 1 }));
    const images = await gallery(row.id);
    const added = images.find((image) => image.image_key === fourth.imageKey);
    assert.ok(added, 'the photo is not in the gallery');
    assert.equal((await variants(row.id))[1].image_id, added.id, 'the variant does not show the new photo');
    const again = await post(`/api/admin/mobile/products/${declined}`, fields, { json: true });
    assert.equal(again.status, 200);
    assert.deepEqual(await again.json(), { added: 0 });
    assert.equal((await gallery(row.id)).length, images.length);
  });

  await check('a variant of another product is refused, and nothing is attached', async () => {
    const fifth = await upload('IMG_0005.jpg');
    const other = await variants((await product(declined)).id);
    const refused = await post(`/api/admin/mobile/products/${plain}`, [['_action', 'attach'], ['photo', fifth.id], ['variant', other[0].public_id]]);
    assert.equal(location(refused).searchParams.get('error'), t('admin.mobile.error.variantGone'));
    assert.ok(!(await gallery((await product(plain)).id)).some((image) => image.image_key === fifth.imageKey));
  });

  await check('« En faire la principale » changes the main photo', async () => {
    const row = await product(plain);
    const secondRow = await db
      .prepare('SELECT public_id FROM product_images WHERE product_id = ? AND image_key = ?')
      .bind(row.id, second.imageKey)
      .first();
    const made = await post(`/api/admin/mobile/products/${plain}`, [['_action', 'primary'], ['image_id', secondRow.public_id]]);
    assert.equal(location(made).searchParams.get('ok'), t('admin.mobile.product.primaryDone'));
    assert.equal((await product(plain)).image_key, second.imageKey);
  });

  await check('« Mettre en vente », then « Retirer de la vente »', async () => {
    const on = await post(`/api/admin/mobile/products/${plain}`, [['_action', 'active'], ['active', '1']]);
    assert.equal(location(on).searchParams.get('ok'), t('admin.mobile.status.activated'));
    assert.equal((await product(plain)).active, 1);
    const off = await post(`/api/admin/mobile/products/${plain}`, [['_action', 'active'], ['active', '0']]);
    assert.equal(location(off).searchParams.get('ok'), t('admin.mobile.status.deactivated'));
    assert.equal((await product(plain)).active, 0);
  });

  /** A buyer's cart takes `quantity`: the hold checkout puts on the stock. */
  const reserve = async (item) => {
    const id = crypto.randomUUID();
    assert.equal(await reserveInventory(db, id, [{ name: 'Article', priceCents: 1, ...item }], 600, 'demo'), true);
    return id;
  };
  const stock = (fields, json = false) => post(`/api/admin/mobile/products/${plain}/stock`, fields, { json });
  const stockOf = async () => (await product(plain)).stock;

  // On sale, as a product whose stock moves with its sales.
  await post(`/api/admin/mobile/products/${plain}`, [['_action', 'active'], ['active', '1']]);

  await check('« ajuster » adds a difference: a unit a cart took meanwhile stays taken', async () => {
    const plainId = (await product(plain)).id;
    assert.equal(await stockOf(), 5);
    // The page shows 5; a cart takes one; the merchant receives two.
    const hold = await reserve({ productId: plainId, quantity: 1 });
    assert.equal(await stockOf(), 4);
    const adjusted = await stock([['mode', 'adjust'], ['delta', '+2']]);
    assert.equal(location(adjusted).searchParams.get('ok'), t('admin.mobile.stock.adjusted', { nom: 'Bol émaillé', stock: 6 }));
    assert.equal(await stockOf(), 6, 'a figure was written instead of a difference');
    assert.equal(await releaseInventoryReservation(db, hold), true);
    assert.equal(await stockOf(), 7, 'the release did not give its unit back once');
    // The minus sign a French keyboard types, and the floor at zero.
    await stock([['mode', 'adjust'], ['delta', '−2']]);
    assert.equal(await stockOf(), 5);
    const json = await stock([['mode', 'adjust'], ['delta', '-99']], true);
    assert.deepEqual(await json.json(), { status: 'adjusted', stock: 0 });
    const zero = await stock([['mode', 'adjust'], ['delta', '0']]);
    assert.equal(location(zero).searchParams.get('error'), t('admin.mobile.error.adjustment'));
    await stock([['mode', 'adjust'], ['delta', '5']]);
  });

  await check('« compter » writes the figure only if the stock is still the one shown', async () => {
    const plainId = (await product(plain)).id;
    assert.equal(await stockOf(), 5);
    const counted = await stock([['mode', 'count'], ['shown', '5'], ['counted', '8']]);
    assert.equal(location(counted).searchParams.get('ok'), t('admin.mobile.stock.written', { nom: 'Bol émaillé', stock: 8 }));
    assert.equal(await stockOf(), 8);
    // The page shows 8; a sale takes one; the merchant counts 8 on the shelf.
    const hold = await reserve({ productId: plainId, quantity: 1 });
    const refused = await stock([['mode', 'count'], ['shown', '8'], ['counted', '10']]);
    assert.equal(
      location(refused).searchParams.get('error'),
      t('admin.mobile.error.stockChanged', { nom: 'Bol émaillé', stock: 7 }),
    );
    assert.equal(location(refused).hash, '#stock');
    assert.equal(await stockOf(), 7, 'a refused count wrote its figure');
    const conflict = await stock([['mode', 'count'], ['shown', '8'], ['counted', '10']], true);
    assert.equal(conflict.status, 409);
    assert.deepEqual(await conflict.json(), { error: t('admin.mobile.error.stockChanged', { nom: 'Bol émaillé', stock: 7 }), status: 'conflict', stock: 7 });
    // The figure shown again: an unchanged count keeps the sale.
    const same = await stock([['mode', 'count'], ['shown', '7'], ['counted', '7']]);
    assert.equal(location(same).searchParams.get('ok'), t('admin.mobile.stock.unchanged', { nom: 'Bol émaillé' }));
    assert.equal(await releaseInventoryReservation(db, hold), true);
    assert.equal(await stockOf(), 8);
  });

  await check('a variant’s stock is its own; a product with variants has no stock of its own to set', async () => {
    const row = await product(declined);
    const [red, blue] = await variants(row.id);
    const hold = await reserve({ productId: row.id, variantId: red.id, quantity: 1 });
    const refused = await post(`/api/admin/mobile/products/${declined}/stock`, [
      ['variant', red.public_id], ['mode', 'count'], ['shown', '4'], ['counted', '6'],
    ]);
    assert.equal(
      location(refused).searchParams.get('error'),
      t('admin.mobile.error.stockChanged', { nom: 'Écharpe — Rouge', stock: 3 }),
    );
    await post(`/api/admin/mobile/products/${declined}/stock`, [['variant', red.public_id], ['mode', 'adjust'], ['delta', '+3']]);
    const after = await variants(row.id);
    assert.equal(after[0].stock, 6);
    assert.equal(after[1].stock, blue.stock, 'another variant moved');
    assert.equal(await releaseInventoryReservation(db, hold), true);
    assert.equal((await variants(row.id))[0].stock, 7);
    const own = await post(`/api/admin/mobile/products/${declined}/stock`, [['mode', 'adjust'], ['delta', '+1']]);
    assert.equal(location(own).searchParams.get('error'), t('admin.mobile.error.chooseVariant'));
    assert.equal((await product(declined)).stock, 0);
  });

  await check('the product page is purged when a shopper’s view of its stock changes, and only then', async () => {
    const row = await product(plain);
    const target = { row: { kind: 'product', id: row.id }, productPublicId: plain };
    const purged = [];
    const purge = async (ids) => void purged.push(...ids);
    await db.prepare('UPDATE products SET stock = 20 WHERE id = ?').bind(row.id).run();
    // 20 → 15: in stock either way.
    assert.deepEqual(await applyStockGesture(db, target, { mode: 'adjust', delta: -5 }, purge), { status: 'adjusted', before: 20, stock: 15 });
    assert.deepEqual(purged, []);
    // 15 → 3: low stock now.
    await applyStockGesture(db, target, { mode: 'count', shown: 15, counted: 3 }, purge);
    assert.deepEqual(purged, [plain]);
    // 3 → 0 by a sale-sized step, then a refused count purges nothing.
    await applyStockGesture(db, target, { mode: 'adjust', delta: -10 }, purge);
    assert.deepEqual(purged, [plain, plain]);
    assert.deepEqual(await applyStockGesture(db, target, { mode: 'count', shown: 3, counted: 9 }, purge), { status: 'conflict', current: 0 });
    assert.deepEqual(purged, [plain, plain]);
    // A variant: sold out to available.
    const [, blue] = await variants((await product(declined)).id);
    await db.prepare('UPDATE product_variants SET stock = 0 WHERE id = ?').bind(blue.id).run();
    const variantTarget = { row: { kind: 'variant', id: blue.id }, productPublicId: declined };
    await applyStockGesture(db, variantTarget, { mode: 'adjust', delta: 2 }, purge);
    await applyStockGesture(db, variantTarget, { mode: 'adjust', delta: 3 }, purge);
    assert.deepEqual(purged, [plain, plain, declined]);
    // A row gone in between.
    assert.deepEqual(await applyStockGesture(db, { row: { kind: 'variant', id: 999_999 }, productPublicId: declined }, { mode: 'adjust', delta: 1 }, purge), { status: 'gone' });
  });

  await check('the section’s pages answer, the product’s naming the photos its gallery holds', async () => {
    const home = await get('/admin/mobile');
    assert.equal(home.status, 200);
    const homeHtml = await home.text();
    // « À compléter »: the inactive product, not the one on sale.
    assert.ok(homeHtml.includes(`/admin/mobile/products/${declined}`), 'the drafts list lacks the inactive product');
    assert.ok(!homeHtml.includes(`/admin/mobile/products/${plain}`), 'the drafts list holds a product on sale');
    assert.ok(homeHtml.includes('rel="manifest" href="/admin.webmanifest"'), 'the admin does not link the manifest');
    assert.equal((await get('/admin/mobile/new')).status, 200);
    const search = await (await get('/admin/mobile/products?q=echarpe')).text();
    assert.ok(!search.includes('Bol émaillé'), 'the search did not filter');
    const found = await (await get(`/admin/mobile/products?q=${encodeURIComponent('Écharpe')}`)).text();
    assert.ok(found.includes(`/admin/mobile/products/${declined}`));
    const page = await (await get(`/admin/mobile/products/${declined}`)).text();
    const keys = JSON.parse(/data-gallery-keys="([^"]*)"/.exec(page)[1].replaceAll('&quot;', '"'));
    assert.ok(keys.includes(first.imageKey));
    assert.ok(page.includes(`action="/api/admin/mobile/products/${declined}/stock"`));
    const unknown = await get('/admin/mobile/products/prod_0000000zzz');
    assert.equal(unknown.status, 303);
  });

  await check('the manifest answers anonymously, with the shop’s name and nothing else', async () => {
    const response = await fetch('/admin.webmanifest');
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /application\/manifest\+json/);
    const manifest = await response.json();
    assert.equal(manifest.name, STORE_NAME);
    assert.equal(manifest.start_url, '/admin/mobile');
    assert.equal(manifest.scope, '/admin/');
    for (const icon of manifest.icons) {
      const image = await fetch(icon.src);
      assert.equal(image.status, 200, icon.src);
      assert.equal(image.headers.get('content-type'), 'image/png');
    }
  });

  await check('a photo the phone sent is stored without its position', async () => {
    const stored = await (await worker.bucket()).get(first.imageKey);
    const bytes = new Uint8Array(await stored.arrayBuffer());
    for (const telltale of TELLTALES) assert.ok(!containsText(bytes, telltale), `${telltale} survived`);
  });
} finally {
  await worker.dispose();
}

if (failures > 0) {
  console.error(`\n${failures} check(s) failed`);
  process.exit(1);
}
console.log('\nLa section Mobile crée, rattache et compte sans faire revenir une unité vendue.');
