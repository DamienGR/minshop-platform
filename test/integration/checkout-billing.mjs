/**
 * The billing address at /checkout (ADR 0036), on the built Worker.
 *
 * While the shop issues invoices, the rails whose own page asks no billing
 * address (the bank transfer here; Lightning and OpenNode take the same form)
 * ask it on /checkout: a delivered basket is billed to its delivery address
 * unless the buyer ticks « Adresse de facturation différente », and a basket
 * that ships nothing comes to /checkout for the billing address alone, whose
 * step places the order. What only the pipeline shows is that the address
 * rides the reservation to the order and onto its invoice, and that a shop
 * whose invoicing is not in service asks nothing.
 *
 * Run: node --experimental-strip-types test/integration/checkout-billing.mjs
 * (after a build — `npm run verify` builds first.)
 */
import assert from 'node:assert/strict';
import { startBuiltWorker } from '../helpers/built-worker.mjs';
import { t } from '../../src/features/i18n/index.ts';
import { hashPassword } from '../../src/features/auth/password.ts';
import { paymentRailAction } from '../../src/features/payments/labels.ts';

const ORIGIN = 'https://store.test';
const SECRETS_KEK = 'checkout-billing-suite-key-encryption-key';
const AUTH_SECRET = 'checkout-billing-suite-auth-secret';
const PASSWORD = 'checkout-billing-suite-password';
const FORM = 'application/x-www-form-urlencoded';
const PARCEL = 'prod_fct0000001';
const SERVICE = 'prod_fct0000002';
const SELLER = {
  name: 'Marie Durand',
  legalForm: 'EI',
  capital: null,
  address: { line1: '12 rue des Lilas', line2: null, postal: '35000', city: 'Rennes', country: 'FR' },
  siren: '123456782',
  registration: 'RNE',
  vatNumber: null,
};
const ADDRESS = {
  email: 'acheteuse@exemple.fr',
  name: 'Camille Essai',
  line1: '3 quai Ceineray',
  city: 'Nantes',
  postal: '44000',
  country: 'FR',
};
const BILLING = {
  bill_name: 'Essai et Fils SARL',
  bill_line1: '8 rue de la Paix',
  bill_line2: 'Bâtiment B',
  bill_postal: '75002',
  bill_city: 'Paris',
  bill_country: 'FR',
};

const worker = await startBuiltWorker({
  vars: { CANONICAL_ORIGIN: ORIGIN, SECRETS_KEK, AUTH_SECRET, INVOICING: 'on' },
  async outbound() {
    return new Response('unexpected outbound call', { status: 502 });
  },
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
  await setting('bank_transfer_holder', 'Atelier Essai SARL');
  await setting('bank_transfer_iban', 'FR7630006000011234567890189');
  await setting('invoice_seller', JSON.stringify(SELLER));
  await db
    .prepare(
      `INSERT INTO products (public_id, name, slug, description, price_cents, currency, stock, active, weight_grams, requires_shipping)
       VALUES (?, 'Bol en grès', 'bol-en-gres', '', 4200, 'eur', 20, 1, 400, 1),
              (?, 'Atelier modelage', 'atelier-modelage', '', 6500, 'eur', 20, 1, NULL, 0)`,
    )
    .bind(PARCEL, SERVICE)
    .run();

  // The cart is a cookie: keep what the Worker sets, send it back.
  const jar = new Map();
  const keep = (response) => {
    for (const header of response.headers.getSetCookie()) {
      const [pair] = header.split(';');
      const at = pair.indexOf('=');
      jar.set(pair.slice(0, at), pair.slice(at + 1));
    }
    return response;
  };
  const cookie = () => [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
  const post = async (path, fields) =>
    keep(
      await fetch(path, {
        method: 'POST',
        headers: { origin: ORIGIN, 'content-type': FORM, cookie: cookie() },
        body: new URLSearchParams(fields).toString(),
      }),
    );
  const get = async (path) => keep(await fetch(path, { headers: { cookie: cookie() } }));
  const path = (response) => new URL(response.headers.get('location'), ORIGIN).pathname;
  /** Where a redirect sends the buyer, fetched as the browser would. */
  const follow = (response) => {
    const to = new URL(response.headers.get('location'), ORIGIN);
    return get(to.pathname + to.search);
  };

  const login = await fetch('/admin/login', {
    method: 'POST',
    headers: { origin: ORIGIN, 'content-type': FORM },
    body: new URLSearchParams({ password: PASSWORD }).toString(),
  });
  assert.equal(login.status, 303, 'the admin login failed');
  const session = (login.headers.get('set-cookie') ?? '').split(';')[0];
  const received = (publicId) =>
    fetch('/api/admin/bank-transfers', {
      method: 'POST',
      headers: { origin: ORIGIN, 'content-type': FORM, cookie: session },
      body: new URLSearchParams({ _action: 'received', transfer: publicId }).toString(),
    });

  /** A fresh basket of one product, handed to the transfer. */
  const basket = async (product) => {
    jar.clear();
    assert.equal((await post('/api/cart', { _action: 'add', product_id: product })).status, 303);
    return post('/api/checkout', { method: 'bank_transfer' });
  };
  const lastPending = () =>
    db.prepare("SELECT * FROM pending_payments WHERE backend = 'bank_transfer' ORDER BY id DESC LIMIT 1").first();
  const reservationOf = (publicId) =>
    db.prepare('SELECT bill_address, ship_address FROM checkout_reservations WHERE public_id = ?').bind(publicId).first();
  /** « Virement reçu », then the order and its invoice's document. */
  const settle = async (publicId) => {
    assert.equal((await received(publicId)).status, 303, 'the transfer was not recorded');
    const order = await db
      .prepare('SELECT id, ship_address, bill_address FROM orders WHERE provider_session_id = ?')
      .bind(`bank_transfer_${publicId}`)
      .first();
    assert.ok(order, 'no order was written');
    const invoice = await db.prepare("SELECT document FROM invoices WHERE order_id = ? AND kind = 'invoice'").bind(order.id).first();
    assert.ok(invoice, 'the order has no invoice');
    return { order, document: JSON.parse(invoice.document) };
  };

  console.log('Un colis');

  await check('the address step offers the box, its fields under it', async () => {
    const start = await basket(PARCEL);
    assert.equal(path(start), '/checkout');
    const html = await (await follow(start)).text();
    assert.ok(html.includes('data-checkout-billing'), 'no billing box');
    assert.ok(html.includes(t('checkout.billing.other')), 'the box is not named');
    assert.match(html, /<input[^>]*type="checkbox"[^>]*name="bill_other"/);
    assert.ok(!html.includes('data-checkout-billing-only'), 'a parcel was taken for a basket that ships nothing');
  });

  await check('a ticked box with an incomplete address stops on the address step', async () => {
    const html = await (
      await post('/checkout', { method: 'bank_transfer', ...ADDRESS, bill_other: 'on', ...BILLING, bill_city: '' })
    ).text();
    assert.ok(html.includes(t('checkout.error.billing')), 'the incomplete billing address was taken');
    assert.ok(!html.includes('name="shipping_label"'), 'the rates were offered');
  });

  await check('the billing address rides the steps, the reservation, the order and its invoice', async () => {
    const fields = { method: 'bank_transfer', ...ADDRESS, bill_other: 'on', ...BILLING };
    const rates = await post('/checkout', fields);
    assert.equal(rates.status, 200);
    const html = await rates.text();
    assert.ok(html.includes('name="bill_name" value="Essai et Fils SARL"'), 'the billing address is not carried to the rate step');
    assert.ok(html.includes('Facturer à'), 'the rate step does not say where the invoice goes');
    const label = html.match(/name="shipping_label" value="([^"]+)"/)?.[1];
    assert.ok(label, 'no shipping rate was offered');
    const placed = await post('/checkout', { ...fields, shipping_label: label.replaceAll('&amp;', '&') });
    assert.equal(placed.status, 303, `the order was not placed: ${placed.status}`);
    assert.match(path(placed), /^\/pay\/otk_/);
    const pending = await lastPending();
    const held = await reservationOf(pending.public_id);
    const billed = JSON.parse(held.bill_address);
    assert.equal(billed.name, 'Essai et Fils SARL');
    assert.equal(billed.line2, 'Bâtiment B');
    assert.equal(billed.city, 'Paris');
    assert.equal(JSON.parse(pending.ship_address).city, 'Nantes', 'the parcel lost its own address');

    const { order, document } = await settle(pending.public_id);
    assert.equal(JSON.parse(order.bill_address).name, 'Essai et Fils SARL');
    assert.equal(JSON.parse(order.ship_address).city, 'Nantes');
    assert.equal(document.buyer.name, 'Essai et Fils SARL');
    assert.equal(document.buyer.address.city, 'Paris');
    assert.equal(document.buyer.delivery?.city, 'Nantes', 'the invoice does not name where the parcel went');
    const after = await reservationOf(pending.public_id);
    assert.equal(after.bill_address, null, 'the settled reservation kept the billing address');
  });

  await check('fields typed under an unticked box are not kept', async () => {
    await basket(PARCEL);
    const fields = { method: 'bank_transfer', ...ADDRESS, ...BILLING };
    const html = await (await post('/checkout', fields)).text();
    assert.ok(!html.includes('name="bill_name"'), 'an unticked billing address was carried');
    const label = html.match(/name="shipping_label" value="([^"]+)"/)?.[1];
    const placed = await post('/checkout', { ...fields, shipping_label: label.replaceAll('&amp;', '&') });
    assert.equal(placed.status, 303);
    const held = await reservationOf((await lastPending()).public_id);
    assert.equal(held.bill_address, null);
  });

  console.log('Rien à livrer');

  await check('the cart sends the basket to /checkout, which asks the billing address alone', async () => {
    const start = await basket(SERVICE);
    assert.equal(path(start), '/checkout', `the cart went to ${path(start)}`);
    const html = await (await follow(start)).text();
    assert.ok(html.includes('data-checkout-billing-only'), 'the step does not say what the address is for');
    assert.ok(!html.includes('data-checkout-billing>'), 'the box is offered with nothing to deliver');
    assert.ok(html.includes(paymentRailAction('bank_transfer')), 'the step does not place the order');
  });

  await check('the address step places the order, billed to the address typed, with no delivery', async () => {
    const placed = await post('/checkout', { method: 'bank_transfer', ...ADDRESS, country: 'BE' });
    assert.equal(placed.status, 303, `the order was not placed: ${placed.status}`);
    assert.match(path(placed), /^\/pay\/otk_/);
    const pending = await lastPending();
    assert.equal(pending.email, ADDRESS.email, 'the transfer has no e-mail to send its page to');
    assert.equal(pending.shipping_cents, 0);
    assert.equal(pending.ship_address, null);
    const held = await reservationOf(pending.public_id);
    assert.equal(JSON.parse(held.bill_address).country, 'BE', 'a country the shop does not ship to was refused');

    const { order, document } = await settle(pending.public_id);
    assert.equal(order.ship_address, null);
    assert.equal(JSON.parse(order.bill_address).name, ADDRESS.name);
    assert.equal(document.buyer.name, ADDRESS.name);
    assert.equal(document.buyer.address.line1, ADDRESS.line1);
    assert.equal(document.buyer.delivery, null);
  });

  await check('an incomplete address stops there', async () => {
    await basket(SERVICE);
    const html = await (await post('/checkout', { method: 'bank_transfer', ...ADDRESS, line1: '' })).text();
    assert.ok(html.includes(t('checkout.error.line1')));
  });

  console.log('Facturation hors service');

  await db.prepare("DELETE FROM settings WHERE key = 'invoice_seller'").run();

  await check('a basket that ships nothing goes straight to the transfer', async () => {
    const start = await basket(SERVICE);
    assert.match(path(start), /^\/pay\/otk_/, `the cart went to ${path(start)}`);
  });

  await check('a parcel’s address step offers no billing box', async () => {
    const start = await basket(PARCEL);
    const html = await (await follow(start)).text();
    assert.ok(!html.includes('data-checkout-billing'), 'the box is offered without invoicing');
  });

  await check('no buyer’s address reached a log line', async () => {
    for (const value of [ADDRESS.email, BILLING.bill_name, ADDRESS.line1]) {
      assert.ok(!worker.logs().includes(value), `${value} was logged`);
    }
  });
} finally {
  await worker.dispose();
}

if (failures > 0) {
  console.error(`\n${failures} check(s) failed`);
  process.exit(1);
}
console.log('\nL’adresse de facturation va de /checkout à la facture, et seulement quand la boutique facture.');
