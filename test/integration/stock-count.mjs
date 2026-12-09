/**
 * A product form saved after a sale never writes the sale back (ticket #292),
 * on the built Worker against a real D1.
 *
 * The rule is `countStock()` (features/products/stockCount.ts): a stock the
 * merchant did not change is not written, a changed one only if it still holds
 * the value the form showed. What only the pipeline shows is that the editor
 * really sends the values it showed, that the route counts the product's stock
 * and each variant's, and that a refused count still saves the rest of the
 * form and comes back with the stock as it now is. Each case opens the editor
 * first, then lets a real reservation take a unit, then saves: the order a
 * merchant and a buyer actually meet in.
 *
 * Run: node --experimental-strip-types test/integration/stock-count.mjs
 * (after a build — `npm run verify` builds first.)
 */
import assert from 'node:assert/strict';
import { startBuiltWorker } from '../helpers/built-worker.mjs';
import { t } from '../../src/features/i18n/index.ts';
import { releaseInventoryReservation, reserveInventory } from '../../src/features/orders/reservations.ts';
import { hashPassword } from '../../src/features/auth/password.ts';

const ORIGIN = 'https://store.test';
const PASSWORD = 'stock-count-suite-admin-password';
const FORM = 'application/x-www-form-urlencoded';
const PLAIN = 'prod_stk0000001';
const DECLINED = 'prod_stk0000002';
const VARIANTS = { rouge: 'var_stk0000001', bleu: 'var_stk0000002', vert: 'var_stk0000003' };

const worker = await startBuiltWorker({
  vars: { CANONICAL_ORIGIN: ORIGIN, AUTH_SECRET: 'stock-count-suite-auth-secret' },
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
  await db.prepare("INSERT INTO settings (key, value) VALUES ('setup_complete', '1')").run();
  await db
    .prepare("INSERT INTO settings (key, value) VALUES ('admin_password_hash', ?)")
    .bind(await hashPassword(PASSWORD))
    .run();
  await db
    .prepare(
      `INSERT INTO products (public_id, name, slug, description, price_cents, currency, stock, active)
       VALUES (?1, 'Bol émaillé', 'bol-emaille', 'Un bol.', 2400, 'eur', 5, 1),
              (?2, 'Écharpe', 'echarpe', 'Une écharpe.', 3000, 'eur', 0, 1)`,
    )
    .bind(PLAIN, DECLINED)
    .run();
  const rowId = async (publicId) =>
    (await db.prepare('SELECT id FROM products WHERE public_id = ?').bind(publicId).first()).id;
  const plainId = await rowId(PLAIN);
  const declinedId = await rowId(DECLINED);
  await db
    .prepare(
      `INSERT INTO product_variants (public_id, product_id, label, price_cents, stock, position)
       VALUES (?1, ?4, 'Rouge', 3000, 5, 0), (?2, ?4, 'Bleu', 3000, 5, 1), (?3, ?4, 'Vert', 3000, 2, 2)`,
    )
    .bind(VARIANTS.rouge, VARIANTS.bleu, VARIANTS.vert, declinedId)
    .run();
  const variantId = async (publicId) =>
    (await db.prepare('SELECT id FROM product_variants WHERE public_id = ?').bind(publicId).first()).id;

  const login = await fetch('/admin/login', {
    method: 'POST',
    headers: { origin: ORIGIN, 'content-type': FORM },
    body: new URLSearchParams({ password: PASSWORD }).toString(),
  });
  assert.equal(login.status, 303, 'the admin login failed');
  const session = (login.headers.get('set-cookie') ?? '').split(';')[0];
  const adminPost = (path, body) =>
    fetch(path, { method: 'POST', headers: { origin: ORIGIN, 'content-type': FORM, cookie: session }, body: body.toString() });

  /** The editor as a merchant opens it: every value it shows, by field name. */
  const openEditor = async (publicId) => {
    const html = await (await fetch(`/admin/products/${publicId}/edit`, { headers: { cookie: session } })).text();
    // Every input tag, in order. Astro writes an empty value as a bare
    // `value` attribute, so a row's '' is read as '' rather than skipped.
    const inputs = [...html.matchAll(/<input\b[^>]*>/g)].map(([tag]) => ({
      name: /\bname="([^"]*)"/.exec(tag)?.[1],
      value: /\bvalue="([^"]*)"/.exec(tag)?.[1] ?? '',
    }));
    const values = (name) => inputs.filter((input) => input.name === name).map((input) => input.value);
    return {
      stock: values('stock')[0],
      stockSeen: values('stock_seen')[0],
      variantIds: values('v_id'),
      variantStocks: values('v_stock'),
      variantStocksSeen: values('v_stock_seen'),
    };
  };
  const stockOf = async (publicId) =>
    (await db.prepare('SELECT stock FROM products WHERE public_id = ?').bind(publicId).first()).stock;
  const variantStock = async (publicId) =>
    (await db.prepare('SELECT stock FROM product_variants WHERE public_id = ?').bind(publicId).first()).stock;
  const description = async (publicId) =>
    (await db.prepare('SELECT description FROM products WHERE public_id = ?').bind(publicId).first()).description;

  /** A buyer's cart takes `quantity`: the hold checkout puts on the stock. */
  const reserve = async (item) => {
    const id = crypto.randomUUID();
    assert.equal(await reserveInventory(db, id, [{ name: 'Article', priceCents: 1, ...item }], 600, 'demo'), true);
    return id;
  };

  /** The plain product's form, as the editor posts it. */
  const plainForm = (shown, fields = {}) =>
    new URLSearchParams({
      name: 'Bol émaillé',
      slug: 'bol-emaille',
      price: '24',
      currency: 'eur',
      active: 'on',
      requires_shipping: 'on',
      description: 'Un bol.',
      stock: shown.stock,
      stock_seen: shown.stockSeen,
      ...fields,
    });
  /** The product with variants: one entry per variant row, as the editor aligns them. */
  const declinedForm = (shown, stocks = {}, fields = {}) => {
    const form = new URLSearchParams({
      name: 'Écharpe',
      slug: 'echarpe',
      price: '30',
      currency: 'eur',
      active: 'on',
      requires_shipping: 'on',
      description: 'Une écharpe.',
      stock: shown.stock,
      stock_seen: shown.stockSeen,
      variant_group_label: 'Couleur',
      ...fields,
    });
    const labels = { [VARIANTS.rouge]: 'Rouge', [VARIANTS.bleu]: 'Bleu', [VARIANTS.vert]: 'Vert' };
    shown.variantIds.forEach((id, i) => {
      form.append('v_id', id);
      form.append('v_label', labels[id] ?? '');
      form.append('v_price', '30');
      form.append('v_stock', String(stocks[id] ?? shown.variantStocks[i]));
      form.append('v_stock_seen', shown.variantStocksSeen[i]);
      form.append('v_sku', '');
      form.append('v_image', '');
      form.append('v_weight', '');
    });
    return form;
  };
  const location = (response) => new URL(response.headers.get('location'), ORIGIN);

  console.log('Le stock d’un produit');

  await check('the editor sends the stock it showed', async () => {
    const shown = await openEditor(PLAIN);
    assert.equal(shown.stock, '5');
    assert.equal(shown.stockSeen, '5');
  });

  await check('a save that changes the description leaves a sale’s unit sold, and the release brings it back', async () => {
    const shown = await openEditor(PLAIN);
    const hold = await reserve({ productId: plainId, quantity: 1 });
    assert.equal(await stockOf(PLAIN), 4);
    const saved = await adminPost(`/api/admin/products/${PLAIN}`, plainForm(shown, { description: 'Un bol émaillé à la main.' }));
    assert.equal(saved.status, 303);
    assert.equal(location(saved).pathname, '/admin/products', saved.headers.get('location'));
    assert.equal(await description(PLAIN), 'Un bol émaillé à la main.');
    assert.equal(await stockOf(PLAIN), 4, 'the save wrote back the stock it showed');
    assert.equal(await releaseInventoryReservation(db, hold), true);
    assert.equal(await stockOf(PLAIN), 5, 'the release did not give the unit back once');
  });

  await check('a stock typed after a sale is refused with the stock as it now is; the rest is saved', async () => {
    const shown = await openEditor(PLAIN);
    const hold = await reserve({ productId: plainId, quantity: 1 });
    const saved = await adminPost(`/api/admin/products/${PLAIN}`, plainForm(shown, { stock: '8', description: 'Un bol, huit en réserve.' }));
    assert.equal(saved.status, 303);
    const to = location(saved);
    assert.equal(to.pathname, `/admin/products/${PLAIN}/edit`);
    assert.equal(to.searchParams.get('error'), t('admin.products.error.stockChanged', { stock: 4 }));
    assert.equal(await stockOf(PLAIN), 4);
    assert.equal(await description(PLAIN), 'Un bol, huit en réserve.', 'the rest of the form was not saved');
    // The form comes back with the stock as it now is: saved again, it holds.
    const again = await openEditor(PLAIN);
    assert.equal(again.stockSeen, '4');
    const resaved = await adminPost(`/api/admin/products/${PLAIN}`, plainForm(again, { stock: '8', description: 'Un bol, huit en réserve.' }));
    assert.equal(location(resaved).pathname, '/admin/products');
    assert.equal(await stockOf(PLAIN), 8);
    assert.equal(await releaseInventoryReservation(db, hold), true);
    assert.equal(await stockOf(PLAIN), 9);
    await db.prepare('UPDATE products SET stock = 5 WHERE public_id = ?').bind(PLAIN).run();
  });

  await check('with nothing sold in between, the stock typed is written', async () => {
    const shown = await openEditor(PLAIN);
    const saved = await adminPost(`/api/admin/products/${PLAIN}`, plainForm(shown, { stock: '12' }));
    assert.equal(location(saved).pathname, '/admin/products');
    assert.equal(await stockOf(PLAIN), 12);
  });

  await check('a form that sends no shown stock (a page opened before the rule) writes the stock as before', async () => {
    const shown = await openEditor(PLAIN);
    const form = plainForm(shown, { stock: '7' });
    form.delete('stock_seen');
    const saved = await adminPost(`/api/admin/products/${PLAIN}`, form);
    assert.equal(location(saved).pathname, '/admin/products');
    assert.equal(await stockOf(PLAIN), 7);
  });

  console.log('Le stock d’une variante');

  await check('the editor sends each variant’s shown stock, and none for the blank row', async () => {
    const shown = await openEditor(DECLINED);
    assert.deepEqual(shown.variantIds, [VARIANTS.rouge, VARIANTS.bleu, VARIANTS.vert, '']);
    assert.deepEqual(shown.variantStocksSeen, ['5', '5', '2', '']);
    // The blank row is the editor's template for « Ajouter une variante »:
    // posted as is, it has no label and creates nothing.
    shown.variantIds.pop();
    shown.variantStocks.pop();
    shown.variantStocksSeen.pop();
  });

  const shownVariants = async () => {
    const shown = await openEditor(DECLINED);
    shown.variantIds.pop();
    shown.variantStocks.pop();
    shown.variantStocksSeen.pop();
    return shown;
  };

  await check('a save that changes the description leaves a variant’s sale sold, the others untouched', async () => {
    const shown = await shownVariants();
    const hold = await reserve({ productId: declinedId, variantId: await variantId(VARIANTS.bleu), quantity: 1 });
    assert.equal(await variantStock(VARIANTS.bleu), 4);
    const saved = await adminPost(`/api/admin/products/${DECLINED}`, declinedForm(shown, {}, { description: 'Une écharpe tricotée.' }));
    assert.equal(location(saved).pathname, '/admin/products', saved.headers.get('location'));
    assert.equal(await description(DECLINED), 'Une écharpe tricotée.');
    assert.deepEqual(
      [await variantStock(VARIANTS.rouge), await variantStock(VARIANTS.bleu), await variantStock(VARIANTS.vert)],
      [5, 4, 2],
    );
    assert.equal(await releaseInventoryReservation(db, hold), true);
    assert.equal(await variantStock(VARIANTS.bleu), 5);
  });

  await check('a variant’s stock typed after its sale is refused with its stock as it now is; the others are written', async () => {
    const shown = await shownVariants();
    const hold = await reserve({ productId: declinedId, variantId: await variantId(VARIANTS.bleu), quantity: 1 });
    const saved = await adminPost(
      `/api/admin/products/${DECLINED}`,
      declinedForm(shown, { [VARIANTS.bleu]: 8, [VARIANTS.vert]: 6 }, { description: 'Une écharpe en laine.' }),
    );
    const to = location(saved);
    assert.equal(to.pathname, `/admin/products/${DECLINED}/edit`);
    assert.equal(to.searchParams.get('error'), t('admin.products.error.variantStockChanged', { variante: 'Bleu', stock: 4 }));
    assert.equal(await description(DECLINED), 'Une écharpe en laine.');
    assert.deepEqual(
      [await variantStock(VARIANTS.rouge), await variantStock(VARIANTS.bleu), await variantStock(VARIANTS.vert)],
      [5, 4, 6],
    );
    assert.equal(await releaseInventoryReservation(db, hold), true);
    assert.equal(await variantStock(VARIANTS.bleu), 5);
  });

  await check('a new variant is created with the stock typed', async () => {
    const shown = await shownVariants();
    const form = declinedForm(shown);
    for (const [name, value] of [['v_id', ''], ['v_label', 'Jaune'], ['v_price', '30'], ['v_stock', '3'], ['v_stock_seen', ''], ['v_sku', ''], ['v_image', ''], ['v_weight', '']]) {
      form.append(name, value);
    }
    const saved = await adminPost(`/api/admin/products/${DECLINED}`, form);
    assert.equal(location(saved).pathname, '/admin/products', saved.headers.get('location'));
    const created = await db
      .prepare("SELECT stock FROM product_variants WHERE product_id = ? AND label = 'Jaune'")
      .bind(declinedId)
      .first();
    assert.equal(created?.stock, 3);
  });
} finally {
  await worker.dispose();
}

if (failures > 0) {
  console.error(`\n${failures} check(s) failed`);
  process.exit(1);
}
console.log('\nEnregistrer une fiche ne fait jamais revenir une unité vendue ou réservée.');
