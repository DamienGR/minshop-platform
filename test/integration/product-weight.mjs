/**
 * The desk's product routes read a weight in the store's unit, and judge it
 * against the zones saved in Admin → Livraison (ticket #297), on the built
 * Worker against a real D1.
 *
 * The middleware loads the settings for documents only: an /api/ request
 * carries none, and the two routes used to fall back to grams and to the
 * build's zones. The editor showed a 1 200 g product as « 1.2 » in a kg
 * store, the route read « 1.2 » as grams and refused it, so the form could no
 * longer be saved; « 1 » was stored as 1 g. What only the pipeline shows is
 * that the page and the route agree on the unit: each case opens the editor
 * first, then posts what it showed, as a merchant does.
 *
 * Run: node --experimental-strip-types test/integration/product-weight.mjs
 * (after a build — `npm run verify` builds first.)
 */
import assert from 'node:assert/strict';
import { startBuiltWorker } from '../helpers/built-worker.mjs';
import { t } from '../../src/features/i18n/index.ts';
import { hashPassword } from '../../src/features/auth/password.ts';
import { saveRuntimeShippingConfig } from '../../src/features/shipping/settings.ts';

const ORIGIN = 'https://store.test';
const PASSWORD = 'product-weight-suite-admin-password';
const FORM = 'application/x-www-form-urlencoded';
const PLAIN = 'prod_wgt0000001';
const DECLINED = 'prod_wgt0000002';
const VARIANT = 'var_wgt0000001';

const worker = await startBuiltWorker({
  vars: { CANONICAL_ORIGIN: ORIGIN, AUTH_SECRET: 'product-weight-suite-auth-secret' },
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
  const setting = (key, value) =>
    db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').bind(key, value).run();
  await setting('setup_complete', '1');
  await setting('admin_password_hash', await hashPassword(PASSWORD));
  // The store weighs in kilograms: Réglages → « Unité de poids ».
  await setting('weight_unit', 'kg');
  await db
    .prepare(
      `INSERT INTO products (public_id, name, slug, description, price_cents, currency, stock, active, weight_grams)
       VALUES (?1, 'Pot en grès', 'pot-en-gres', 'Un pot.', 4500, 'eur', 3, 1, 1200),
              (?2, 'Plaid', 'plaid', 'Un plaid.', 6000, 'eur', 0, 1, 800)`,
    )
    .bind(PLAIN, DECLINED)
    .run();
  const declinedId = (await db.prepare('SELECT id FROM products WHERE public_id = ?').bind(DECLINED).first()).id;
  await db
    .prepare(
      `INSERT INTO product_variants (public_id, product_id, label, price_cents, stock, position, weight_grams)
       VALUES (?1, ?2, 'Grand', 6000, 4, 0, 1500)`,
    )
    .bind(VARIANT, declinedId)
    .run();

  const login = await fetch('/admin/login', {
    method: 'POST',
    headers: { origin: ORIGIN, 'content-type': FORM },
    body: new URLSearchParams({ password: PASSWORD }).toString(),
  });
  assert.equal(login.status, 303, 'the admin login failed');
  const session = (login.headers.get('set-cookie') ?? '').split(';')[0];
  const adminPost = (path, body) =>
    fetch(path, { method: 'POST', headers: { origin: ORIGIN, 'content-type': FORM, cookie: session }, body: body.toString() });
  const location = (response) => new URL(response.headers.get('location') ?? '', ORIGIN);

  /** The editor as a merchant opens it: every value it shows, by field name. */
  const openEditor = async (publicId) => {
    const html = await (await fetch(`/admin/products/${publicId}/edit`, { headers: { cookie: session } })).text();
    // Astro writes an empty value as a bare `value` attribute: read as ''.
    const inputs = [...html.matchAll(/<input\b[^>]*>/g)].map(([tag]) => ({
      name: /\bname="([^"]*)"/.exec(tag)?.[1],
      value: /\bvalue="([^"]*)"/.exec(tag)?.[1] ?? '',
    }));
    const values = (name) => inputs.filter((input) => input.name === name).map((input) => input.value);
    return {
      weight: values('weight')[0],
      stockSeen: values('stock_seen')[0],
      variantIds: values('v_id'),
      variantWeights: values('v_weight'),
      variantStocksSeen: values('v_stock_seen'),
    };
  };
  const weightOf = async (publicId) =>
    (await db.prepare('SELECT weight_grams FROM products WHERE public_id = ?').bind(publicId).first())?.weight_grams;
  const variantWeight = async () =>
    (await db.prepare('SELECT weight_grams FROM product_variants WHERE public_id = ?').bind(VARIANT).first()).weight_grams;

  /** The plain product's form, as the editor posts it. */
  const plainForm = (shown, fields = {}) =>
    new URLSearchParams({
      name: 'Pot en grès',
      slug: 'pot-en-gres',
      price: '45',
      currency: 'eur',
      active: 'on',
      requires_shipping: 'on',
      description: 'Un pot.',
      stock: '3',
      stock_seen: shown.stockSeen,
      weight: shown.weight,
      ...fields,
    });
  /** The product with a variant, its one row as the editor aligns it. */
  const declinedForm = (shown, variantWeightTyped) => {
    const form = new URLSearchParams({
      name: 'Plaid',
      slug: 'plaid',
      price: '60',
      currency: 'eur',
      active: 'on',
      requires_shipping: 'on',
      description: 'Un plaid.',
      stock: '0',
      stock_seen: shown.stockSeen,
      weight: shown.weight,
      variant_group_label: 'Taille',
    });
    for (const [name, value] of [
      ['v_id', VARIANT],
      ['v_label', 'Grand'],
      ['v_price', '60'],
      ['v_stock', '4'],
      ['v_stock_seen', shown.variantStocksSeen[0]],
      ['v_sku', ''],
      ['v_image', ''],
      ['v_weight', variantWeightTyped ?? shown.variantWeights[0]],
    ]) {
      form.append(name, value);
    }
    return form;
  };
  /** A new product, as /admin/products/new posts it. */
  const newForm = (name, fields = {}) =>
    new URLSearchParams({
      name,
      price: '12',
      currency: 'eur',
      active: 'on',
      requires_shipping: 'on',
      description: '',
      stock: '1',
      ...fields,
    });

  console.log('Une boutique réglée en kilogrammes');

  await check('the editor shows 1 200 g as « 1.2 »', async () => {
    const shown = await openEditor(PLAIN);
    assert.equal(shown.weight, '1.2');
  });

  await check('the form saved as it opened keeps 1 200 g', async () => {
    const shown = await openEditor(PLAIN);
    const saved = await adminPost(`/api/admin/products/${PLAIN}`, plainForm(shown, { description: 'Un pot tourné.' }));
    assert.equal(location(saved).pathname, '/admin/products', saved.headers.get('location'));
    assert.equal(await weightOf(PLAIN), 1200);
  });

  await check('« 1 » typed is stored as 1 000 g', async () => {
    const shown = await openEditor(PLAIN);
    const saved = await adminPost(`/api/admin/products/${PLAIN}`, plainForm(shown, { weight: '1' }));
    assert.equal(location(saved).pathname, '/admin/products', saved.headers.get('location'));
    assert.equal(await weightOf(PLAIN), 1000);
    assert.equal((await openEditor(PLAIN)).weight, '1');
  });

  await check('a fourth decimal is refused in kilograms (the unit’s precision)', async () => {
    const shown = await openEditor(PLAIN);
    const saved = await adminPost(`/api/admin/products/${PLAIN}`, plainForm(shown, { weight: '1.2345' }));
    const to = location(saved);
    assert.equal(to.pathname, `/admin/products/${PLAIN}/edit`);
    assert.equal(to.searchParams.get('error'), t('admin.products.error.weightPrecision', { unite: 'kg' }));
    assert.equal(await weightOf(PLAIN), 1000);
  });

  await check('a variant’s weight is read in kilograms too', async () => {
    const shown = await openEditor(DECLINED);
    assert.equal(shown.weight, '0.8');
    assert.equal(shown.variantIds[0], VARIANT);
    assert.equal(shown.variantWeights[0], '1.5');
    const kept = await adminPost(`/api/admin/products/${DECLINED}`, declinedForm(shown));
    assert.equal(location(kept).pathname, '/admin/products', kept.headers.get('location'));
    assert.equal(await variantWeight(), 1500);
    assert.equal(await weightOf(DECLINED), 800);
    const typed = await adminPost(`/api/admin/products/${DECLINED}`, declinedForm(await openEditor(DECLINED), '2'));
    assert.equal(location(typed).pathname, '/admin/products', typed.headers.get('location'));
    assert.equal(await variantWeight(), 2000);
  });

  await check('a new product typed « 0.35 » is created at 350 g', async () => {
    const created = await adminPost('/api/admin/products', newForm('Tasse', { weight: '0.35' }));
    assert.equal(location(created).pathname, '/admin/products', created.headers.get('location'));
    const row = await db.prepare("SELECT weight_grams FROM products WHERE name = 'Tasse'").first();
    assert.equal(row?.weight_grams, 350);
  });

  console.log('La quantité nette, d’où la boutique tire le prix au kilo (ticket #310)');

  await check('a new product keeps the net quantity typed with its unit', async () => {
    const created = await adminPost('/api/admin/products', newForm('Confiture', { net_quantity: '190', net_unit: 'g' }));
    assert.equal(location(created).pathname, '/admin/products', created.headers.get('location'));
    const row = await db.prepare("SELECT net_quantity, net_unit FROM products WHERE name = 'Confiture'").first();
    assert.deepEqual({ ...row }, { net_quantity: 190, net_unit: 'g' });
  });

  await check('a variant takes its own, keeps it from an older form, and refuses half a pair', async () => {
    const netOf = async () =>
      ({ ...(await db.prepare('SELECT net_quantity, net_unit FROM product_variants WHERE public_id = ?').bind(VARIANT).first()) });
    const withNet = (form, quantity, unit) => {
      form.append('v_net_quantity', quantity);
      form.append('v_net_unit', unit);
      return form;
    };
    const typed = await adminPost(`/api/admin/products/${DECLINED}`, withNet(declinedForm(await openEditor(DECLINED)), '350', 'g'));
    assert.equal(location(typed).pathname, '/admin/products', typed.headers.get('location'));
    assert.deepEqual(await netOf(), { net_quantity: 350, net_unit: 'g' });

    // A form opened before the field existed sends none: the pair stays.
    const older = await adminPost(`/api/admin/products/${DECLINED}`, declinedForm(await openEditor(DECLINED)));
    assert.equal(location(older).pathname, '/admin/products', older.headers.get('location'));
    assert.deepEqual(await netOf(), { net_quantity: 350, net_unit: 'g' });

    const half = await adminPost(`/api/admin/products/${DECLINED}`, withNet(declinedForm(await openEditor(DECLINED)), '500', ''));
    const to = location(half);
    assert.equal(to.pathname, `/admin/products/${DECLINED}/edit`);
    assert.match(to.searchParams.get('error') ?? '', /unité de la quantité nette/);
    assert.deepEqual(await netOf(), { net_quantity: 350, net_unit: 'g' });
  });

  await check('the product page says the variant’s price per kilo', async () => {
    const html = await (await fetch('/products/plaid')).text();
    // 60,00 € for 350 g.
    assert.match(html, /data-unit-price="171,43 €\/kg"/);
    assert.match(html, /data-net-quantity="350 g"/);
  });

  console.log('Des zones au poids enregistrées dans l’admin');

  await check('the build’s zones (flat rates) leave the weight optional', async () => {
    const created = await adminPost('/api/admin/products', newForm('Coupelle'));
    assert.equal(location(created).pathname, '/admin/products', created.headers.get('location'));
  });

  const saved = await saveRuntimeShippingConfig(db, 0, {
    enabled: true,
    packageWeightGrams: 0,
    zones: [
      {
        name: 'France',
        countries: ['FR'],
        freeOverCents: null,
        rates: [
          {
            label: 'Colissimo',
            pricing: { type: 'weight', bands: [{ upToGrams: 2000, amountCents: 790 }, { upToGrams: null, amountCents: 1290 }] },
          },
        ],
      },
    ],
  });
  assert.equal(saved.ok, true, JSON.stringify(saved));

  await check('a zone priced by weight, saved in Admin → Livraison only, makes the weight required at creation', async () => {
    const refused = await adminPost('/api/admin/products', newForm('Saladier'));
    const to = location(refused);
    assert.equal(to.pathname, '/admin/products/new');
    assert.equal(to.searchParams.get('error'), t('admin.products.error.weightRequired'));
    assert.equal(await db.prepare("SELECT id FROM products WHERE name = 'Saladier'").first(), null);
    const created = await adminPost('/api/admin/products', newForm('Saladier', { weight: '2' }));
    assert.equal(location(created).pathname, '/admin/products', created.headers.get('location'));
    const row = await db.prepare("SELECT weight_grams FROM products WHERE name = 'Saladier'").first();
    assert.equal(row?.weight_grams, 2000);
  });

  await check('… and at a save that blanks it; an inactive product may still go without', async () => {
    const shown = await openEditor(PLAIN);
    const refused = await adminPost(`/api/admin/products/${PLAIN}`, plainForm(shown, { weight: '' }));
    const to = location(refused);
    assert.equal(to.pathname, `/admin/products/${PLAIN}/edit`);
    assert.equal(to.searchParams.get('error'), t('admin.products.error.weightRequired'));
    assert.equal(await weightOf(PLAIN), 1000);
    const draft = plainForm(await openEditor(PLAIN), { weight: '' });
    draft.delete('active');
    const kept = await adminPost(`/api/admin/products/${PLAIN}`, draft);
    assert.equal(location(kept).pathname, '/admin/products', kept.headers.get('location'));
    assert.equal(await weightOf(PLAIN), null);
  });
} finally {
  await worker.dispose();
}

if (failures > 0) {
  console.error(`\n${failures} check(s) failed`);
  process.exit(1);
}
console.log('\nLa fiche produit lit le poids dans l’unité de la boutique, et selon ses zones de livraison.');
