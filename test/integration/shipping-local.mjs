/**
 * A rate limited to postal codes (ticket #317), on the built Worker.
 *
 * The rule is a unit of its own (features/shipping/postalCodes.ts and the
 * calculator). What only the pipeline shows: that /checkout offers the rate to
 * an address that matches and to no other; that a forged choice is refused
 * before anything is reserved; that the JSON checkout judges its ship_to the
 * same way; and that a card to such a zone goes through /checkout, Stripe then
 * getting the chosen rate alone, and the typed address reaching the order.
 *
 * Run: node --experimental-strip-types test/integration/shipping-local.mjs
 * (after a build — `npm run verify` builds first.)
 */
import assert from 'node:assert/strict';
import { startBuiltWorker } from '../helpers/built-worker.mjs';
import { encryptSecret } from '../../src/features/secrets/crypto.ts';
import { hashPassword } from '../../src/features/auth/password.ts';
import { saveRuntimeShippingConfig } from '../../src/features/shipping/settings.ts';
import { t } from '../../src/features/i18n/index.ts';

const ORIGIN = 'https://store.test';
const SECRETS_KEK = 'shipping-local-suite-key-encryption-key';
const WEBHOOK_SECRET = 'whsec_shipping_local';
const AUTH_SECRET = 'shipping-local-suite-auth-secret';
const PASSWORD = 'shipping-local-suite-password';
const FORM = 'application/x-www-form-urlencoded';
const PRODUCT = 'prod_rte0000001';
const FIGEAC = {
  email: 'acheteur@exemple.fr',
  name: 'Dominique Essai',
  line1: '2 place Champollion',
  city: 'Figeac',
  postal: '46100',
  country: 'FR',
};
const TOULOUSE = { ...FIGEAC, line1: '1 place du Capitole', city: 'Toulouse', postal: '31000' };
const HOME = 'Colissimo à domicile';
const LOCAL = 'Livraison à Figeac et alentours';
const BRUSSELS = 'Livraison à Bruxelles';

/** Every Checkout Session the Worker asked Stripe for, as posted. */
const stripeSessions = [];
/** A posted session's one rate field, `shipping_options[0][shipping_rate_data]…`. */
const rateField = (session, name) => session.get(`shipping_options[0][shipping_rate_data]${name}`);

const worker = await startBuiltWorker({
  vars: { CANONICAL_ORIGIN: ORIGIN, SECRETS_KEK, AUTH_SECRET },
  async outbound(request) {
    const url = new URL(request.url);
    if (url.hostname === 'api.stripe.com' && url.pathname === '/v1/checkout/sessions') {
      stripeSessions.push(new URLSearchParams(await request.text()));
      const id = `cs_test_local${stripeSessions.length}`;
      return Response.json({ id, object: 'checkout.session', url: `https://checkout.stripe.com/c/pay/${id}` });
    }
    // The rate a session made, read back at settlement: what the shop posted.
    const rate = url.hostname === 'api.stripe.com' && url.pathname.match(/^\/v1\/shipping_rates\/shr_local(\d+)$/);
    if (rate) {
      const posted = stripeSessions[Number(rate[1]) - 1];
      const metadata = Object.fromEntries(
        [...posted]
          .filter(([key]) => key.startsWith('shipping_options[0][shipping_rate_data][metadata]['))
          .map(([key, value]) => [key.slice('shipping_options[0][shipping_rate_data][metadata]['.length, -1), value]),
      );
      return Response.json({
        id: `shr_local${rate[1]}`,
        object: 'shipping_rate',
        display_name: rateField(posted, '[display_name]'),
        metadata,
      });
    }
    return new Response('unexpected outbound call', { status: 502 });
  },
});

/** Stripe's scheme: HMAC-SHA256 over `<timestamp>.<payload>`, hex, as v1. */
async function stripeSignature(payload) {
  const timestamp = Math.floor(Date.now() / 1000);
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(WEBHOOK_SECRET),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${timestamp}.${payload}`));
  const hex = [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `t=${timestamp},v1=${hex}`;
}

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
  const secret = async (name, value) => setting(`enc:${name}`, await encryptSecret(SECRETS_KEK, value));
  await setting('setup_complete', '1');
  await setting('admin_password_hash', await hashPassword(PASSWORD));
  await db
    .prepare(
      `INSERT INTO products (public_id, name, slug, description, price_cents, currency, stock, active)
       VALUES (?, 'Bouquet de saison', 'bouquet-de-saison', '', 3500, 'eur', 50, 1)`,
    )
    .bind(PRODUCT)
    .run();
  const saved = await saveRuntimeShippingConfig(db, 0, {
    enabled: true,
    packageWeightGrams: 0,
    zones: [
      {
        name: 'France',
        countries: ['FR'],
        freeOverCents: null,
        rates: [
          { label: HOME, pricing: { type: 'flat', amountCents: 690 } },
          { label: LOCAL, pricing: { type: 'flat', amountCents: 500 }, postalCodes: ['46', '12700'] },
        ],
      },
      {
        name: 'Belgique',
        countries: ['BE'],
        freeOverCents: null,
        rates: [{ label: BRUSSELS, pricing: { type: 'flat', amountCents: 400 }, postalCodes: ['1000'] }],
      },
      {
        name: 'Suisse',
        countries: ['CH'],
        freeOverCents: null,
        rates: [{ label: 'La Poste suisse', pricing: { type: 'flat', amountCents: 1500 } }],
      },
    ],
  });
  assert.equal(saved.ok, true, 'the shipping document was refused');
  const stored = await db.prepare("SELECT value FROM settings WHERE key = 'shipping_config'").first();
  assert.equal(JSON.parse(stored.value).schema, 7, 'a document with postal codes is not written as version 7');

  const post = (path, fields) =>
    fetch(path, {
      method: 'POST',
      headers: { origin: ORIGIN, 'content-type': FORM },
      body: new URLSearchParams(fields).toString(),
    });
  const postJson = (body) =>
    fetch('/api/checkout', {
      method: 'POST',
      headers: { origin: ORIGIN, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  const rateLabels = (html) => [...html.matchAll(/name="shipping_label" value="([^"]+)"/g)].map((m) => m[1]);
  const counts = async () => ({
    pending: (await db.prepare('SELECT COUNT(*) AS n FROM pending_payments').first()).n,
    reservations: (await db.prepare('SELECT COUNT(*) AS n FROM checkout_reservations').first()).n,
  });
  const escaped = (text) => text.replaceAll('’', '&#39;').replaceAll("'", '&#39;');

  console.log('Admin → Livraison');

  await check('the editor shows each rate’s codes, and the field on home rates alone', async () => {
    const login = await post('/admin/login', { password: PASSWORD });
    assert.equal(login.status, 303, 'the admin login failed');
    const cookie = (login.headers.get('set-cookie') ?? '').split(';')[0];
    const html = await (await fetch('/admin/shipping', { headers: { cookie } })).text();
    const fields = [...html.matchAll(/name="zone\[[^\]]+\]\[rate\]\[[^\]]+\]\[postal_codes\]"\s+value(?:="([^"]*)")?/g)].map((m) => m[1] ?? '');
    assert.deepEqual(fields, ['', '46, 12700', '1000', '']);
    assert.ok(html.includes(t('admin.shipping.rate.postalCodes')), 'the field is not labelled');
  });

  console.log('À /checkout, par le rail démo');

  await check('a forged choice of the local rate is refused before any reservation', async () => {
    const before = await counts();
    const refused = await post('/checkout', { method: 'demo', product_id: PRODUCT, ...TOULOUSE, shipping_label: LOCAL });
    assert.equal(refused.status, 200, 'the forged choice was placed');
    assert.ok((await refused.text()).includes(escaped(t('checkout.error.noShippingOption'))), 'no refusal was shown');
    assert.deepEqual(await counts(), before, 'something was reserved or left pending');
  });

  await check('an address no rate of the zone serves is told its postal code', async () => {
    const html = await (
      await post('/checkout', { method: 'demo', product_id: PRODUCT, ...FIGEAC, country: 'BE', city: 'Liège', postal: '4000' })
    ).text();
    assert.deepEqual(rateLabels(html), []);
    assert.ok(html.includes(escaped(t('checkout.error.noShippingToPostalCode', { code: '4000' }))), 'the postal code is not named');
  });

  await check('the local rate places an order at its price, the address typed', async () => {
    const placed = await post('/checkout', { method: 'demo', product_id: PRODUCT, ...FIGEAC, shipping_label: LOCAL });
    assert.equal(placed.status, 303, `the order was not placed: ${placed.status}`);
    const pending = await db
      .prepare('SELECT shipping_label, shipping_cents, ship_address FROM pending_payments ORDER BY rowid DESC LIMIT 1')
      .first();
    assert.equal(pending.shipping_label, LOCAL);
    assert.equal(pending.shipping_cents, 500);
    assert.equal(JSON.parse(pending.ship_address).postal, '46100');
  });

  console.log('Par l’API JSON');

  const items = [{ product_id: PRODUCT, quantity: 1 }];

  await check('a ship_to in a listed code may choose the local rate', async () => {
    const placed = await postJson({ items, method: 'demo', ship_to: FIGEAC, shipping_label: LOCAL });
    assert.equal(placed.status, 200, await placed.clone().text());
    const pending = await db.prepare('SELECT shipping_label, shipping_cents FROM pending_payments ORDER BY rowid DESC LIMIT 1').first();
    assert.deepEqual({ ...pending }, { shipping_label: LOCAL, shipping_cents: 500 });
  });

  await check('a ship_to elsewhere is refused it, and shown the rates it has', async () => {
    const refused = await postJson({ items, method: 'demo', ship_to: TOULOUSE, shipping_label: LOCAL });
    assert.equal(refused.status, 400);
    assert.deepEqual((await refused.json()).shipping_options.map((o) => o.label), [HOME]);
  });

  await check('a ship_to no rate serves is answered with its postal code', async () => {
    const refused = await postJson({
      items,
      method: 'demo',
      ship_to: { ...FIGEAC, country: 'BE', city: 'Liège', postal: '4000' },
    });
    assert.equal(refused.status, 422);
    assert.equal((await refused.json()).reason, 'postal_code');
  });

  console.log('Les tarifs proposés');

  // A transfer's /checkout shows the rate step the demo rail skips. It closes
  // the demo rail, so it comes after the demo orders.
  await setting('bank_transfer_holder', 'Fleurs Essai SARL');
  await setting('bank_transfer_iban', 'FR7630006000011234567890189');

  await check('an address in a listed code sees the local rate beside the others', async () => {
    const html = await (await post('/checkout', { method: 'bank_transfer', product_id: PRODUCT, ...FIGEAC })).text();
    assert.deepEqual(rateLabels(html), [HOME, LOCAL]);
    // A prefix of five digits serves that code alone.
    const millau = await (
      await post('/checkout', { method: 'bank_transfer', product_id: PRODUCT, ...FIGEAC, city: 'Millau', postal: '12 700' })
    ).text();
    assert.deepEqual(rateLabels(millau), [HOME, LOCAL], 'a code typed with a space is not matched');
  });

  await check('an address elsewhere in the zone does not see it', async () => {
    const html = await (await post('/checkout', { method: 'bank_transfer', product_id: PRODUCT, ...TOULOUSE })).text();
    assert.deepEqual(rateLabels(html), [HOME]);
    const rodez = await (
      await post('/checkout', { method: 'bank_transfer', product_id: PRODUCT, ...FIGEAC, city: 'Rodez', postal: '12000' })
    ).text();
    assert.deepEqual(rateLabels(rodez), [HOME]);
  });

  console.log('Par carte');

  await secret('stripe_secret_key', 'sk_test_shipping_local');
  await secret('stripe_webhook_secret', WEBHOOK_SECRET);
  const toStripe = (fields) => post('/api/checkout', { method: 'stripe', product_id: PRODUCT, ...fields });

  await check('a card payment to a zone with a local rate goes through /checkout first', async () => {
    const sent = await toStripe({ country: 'FR' });
    assert.equal(sent.status, 303);
    const location = new URL(sent.headers.get('location'), ORIGIN);
    assert.equal(location.pathname, '/checkout');
    assert.equal(location.searchParams.get('method'), 'stripe');
    assert.equal(stripeSessions.length, 0, 'Stripe was asked before the address was known');
  });

  await check('a zone without any still goes straight to Stripe', async () => {
    const sent = await toStripe({ country: 'CH' });
    assert.equal(sent.status, 303);
    assert.match(sent.headers.get('location'), /^https:\/\/checkout\.stripe\.com\//);
    assert.equal(rateField(stripeSessions.at(-1), '[display_name]'), 'La Poste suisse');
  });

  let cardSession = 0;

  await check('Stripe gets the chosen local rate alone, and asks no address again', async () => {
    const placed = await post('/checkout', { method: 'stripe', product_id: PRODUCT, ...FIGEAC, shipping_label: LOCAL });
    assert.equal(placed.status, 303, `the card order was not handed to Stripe: ${placed.status}`);
    assert.match(placed.headers.get('location'), /^https:\/\/checkout\.stripe\.com\//);
    cardSession = stripeSessions.length;
    const session = stripeSessions[cardSession - 1];
    assert.equal(rateField(session, '[display_name]'), LOCAL);
    assert.equal(rateField(session, '[fixed_amount][amount]'), '500');
    assert.equal(session.get('shipping_options[1][shipping_rate_data][display_name]'), null, 'another rate was offered');
    assert.equal(session.get('shipping_address_collection[allowed_countries][0]'), null, 'Stripe asks the address again');
  });

  await check('the paid session settles an order to the address typed at /checkout', async () => {
    const session = stripeSessions[cardSession - 1];
    const metadata = Object.fromEntries(
      [...session].filter(([key]) => key.startsWith('metadata[')).map(([key, value]) => [key.slice(9, -1), value]),
    );
    const payload = JSON.stringify({
      id: 'evt_shipping_local_1',
      object: 'event',
      type: 'checkout.session.completed',
      data: {
        object: {
          id: `cs_test_local${cardSession}`,
          object: 'checkout.session',
          currency: 'eur',
          payment_status: 'paid',
          payment_intent: 'pi_shipping_local_1',
          amount_total: 4000,
          customer_details: { email: FIGEAC.email, phone: null },
          metadata,
          total_details: { amount_shipping: 500, amount_discount: 0, amount_tax: 0 },
          shipping_cost: { amount_total: 500, shipping_rate: `shr_local${cardSession}` },
        },
      },
    });
    const delivered = await fetch('/api/webhook/stripe', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'stripe-signature': await stripeSignature(payload) },
      body: payload,
    });
    assert.equal(delivered.status, 200, `the webhook was refused: ${delivered.status}`);
    const order = await db
      .prepare('SELECT shipping_label, shipping_cents, delivery_method, ship_address FROM orders WHERE public_id = ?')
      .bind(metadata.public_id)
      .first();
    assert.ok(order, 'the paid session wrote no order');
    assert.equal(order.shipping_label, LOCAL);
    assert.equal(order.shipping_cents, 500);
    assert.equal(order.delivery_method, 'shipping');
    const address = JSON.parse(order.ship_address);
    assert.equal(address.postal, '46100');
    assert.equal(address.city, 'Figeac');
  });
} finally {
  await worker.dispose();
}

if (failures > 0) {
  console.error(`\n${failures} shipping-local check(s) failed`);
  process.exit(1);
}
console.log('\nshipping-local: all checks passed');
