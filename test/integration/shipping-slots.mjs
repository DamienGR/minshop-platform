/**
 * A day and a slot for a pickup or a local delivery (ADR 0042), on the built
 * Worker.
 *
 * The calendar's rules are units (features/shipping/calendar.ts, slots.ts and
 * the calculator). What only the pipeline shows: that the merchant's document
 * is written as version 8; that /checkout asks the slot after the rate, lists
 * a slot full once its places are taken, and refuses a forged or past one
 * before anything is reserved; that two checkouts at once cannot both take a
 * slot's last place; that the order, its page and the admin carry the slot;
 * that the JSON checkout asks and judges `fulfillment_slot`; and that a card
 * payment to such a zone goes through /checkout, Stripe never offering the rate.
 *
 * Run: node --experimental-strip-types test/integration/shipping-slots.mjs
 * (after a build — `npm run verify` builds first.)
 */
import assert from 'node:assert/strict';
import { startBuiltWorker } from '../helpers/built-worker.mjs';
import { encryptSecret } from '../../src/features/secrets/crypto.ts';
import { hashPassword } from '../../src/features/auth/password.ts';
import { saveRuntimeShippingConfig } from '../../src/features/shipping/settings.ts';
import { reserveInventory } from '../../src/features/orders/reservations.ts';
import { slotDays } from '../../src/features/shipping/slots.ts';
import { slotStillFree } from '../../src/features/shipping/slotStore.ts';
import { t } from '../../src/features/i18n/index.ts';

const ORIGIN = 'https://store.test';
const SECRETS_KEK = 'shipping-slots-suite-key-encryption-key';
const AUTH_SECRET = 'shipping-slots-suite-auth-secret';
const PASSWORD = 'shipping-slots-suite-password';
const FORM = 'application/x-www-form-urlencoded';
const TIME_ZONE = 'Europe/Paris';
const PRODUCT = 'prod_crn0000001';
const ADDRESS = {
  email: 'acheteuse@exemple.fr',
  name: 'Camille Essai',
  line1: '2 place Champollion',
  city: 'Figeac',
  postal: '46100',
  country: 'FR',
};
const HOME = 'Colissimo à domicile';
const PICKUP = 'Retrait à l’atelier';
const LOCAL = 'Livraison à Figeac';
// Every day open in the morning, a day's notice: slots exist whatever the
// hour the suite runs at. One place each, so a slot fills on one order.
const CALENDAR = {
  leadHours: 24,
  slotMinutes: 60,
  week: Array.from({ length: 7 }, () => ['09:00-12:00']),
  closed: [],
  horizonDays: 14,
  perSlot: 1,
};
// The local delivery takes no limit: its slots never fill.
const UNLIMITED = { ...CALENDAR, perSlot: null };

/** Every Checkout Session the Worker asked Stripe for, as posted. */
const stripeSessions = [];

const worker = await startBuiltWorker({
  vars: { CANONICAL_ORIGIN: ORIGIN, SECRETS_KEK, AUTH_SECRET },
  async outbound(request) {
    const url = new URL(request.url);
    if (url.hostname === 'api.stripe.com' && url.pathname === '/v1/checkout/sessions') {
      stripeSessions.push(new URLSearchParams(await request.text()));
      const id = `cs_test_slots${stripeSessions.length}`;
      return Response.json({ id, object: 'checkout.session', url: `https://checkout.stripe.com/c/pay/${id}` });
    }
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
  const secret = async (name, value) => setting(`enc:${name}`, await encryptSecret(SECRETS_KEK, value));
  await setting('setup_complete', '1');
  await setting('admin_password_hash', await hashPassword(PASSWORD));
  await setting('time_zone', TIME_ZONE);
  await db
    .prepare(
      `INSERT INTO products (public_id, name, slug, description, price_cents, currency, stock, active)
       VALUES (?, 'Bol en grès', 'bol-en-gres', '', 3500, 'eur', 50, 1)`,
    )
    .bind(PRODUCT)
    .run();
  const productId = (await db.prepare('SELECT id FROM products WHERE public_id = ?').bind(PRODUCT).first()).id;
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
          { label: PICKUP, pricing: { type: 'pickup', amountCents: 0 }, calendar: CALENDAR },
          { label: LOCAL, pricing: { type: 'flat', amountCents: 500 }, postalCodes: ['46'], calendar: UNLIMITED },
        ],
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
  assert.equal(JSON.parse(stored.value).schema, 8, 'a document with a calendar is not written as version 8');

  // The slots the shop offers now, as the Worker computes them.
  const freeSlots = () =>
    slotDays(CALENDAR, { now: Date.now(), timeZone: TIME_ZONE, taken: new Map() }).flatMap((d) => d.slots.map((s) => s.key));
  const [first, second, third, fourth] = freeSlots();
  assert.ok(fourth, 'the calendar offers too few slots for the suite');

  const post = (path, fields, cookie) =>
    fetch(path, {
      method: 'POST',
      headers: { origin: ORIGIN, 'content-type': FORM, ...(cookie && { cookie }) },
      body: new URLSearchParams(fields).toString(),
    });
  const postJson = (body) =>
    fetch('/api/checkout', {
      method: 'POST',
      headers: { origin: ORIGIN, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  const counts = async () => ({
    pending: (await db.prepare('SELECT COUNT(*) AS n FROM pending_payments').first()).n,
    reservations: (await db.prepare('SELECT COUNT(*) AS n FROM checkout_reservations').first()).n,
  });
  // Astro escapes the straight apostrophe; the catalog's typographic one is text.
  const escaped = (text) => text.replaceAll("'", '&#39;');
  const slotRadios = (html) =>
    [...html.matchAll(/<input type="radio" name="fulfillment_slot" value="([^"]+)"([^>]*)>/g)].map((m) => ({
      key: m[1],
      disabled: /\bdisabled\b/.test(m[2]),
    }));
  const lastReservation = () =>
    db
      .prepare(
        'SELECT public_id, fulfillment_rate, fulfillment_date, fulfillment_slot FROM checkout_reservations ORDER BY created_at DESC, rowid DESC LIMIT 1',
      )
      .first();
  const [firstDay, firstRange] = [first.slice(0, 10), first.slice(11)];

  console.log('À /checkout, par le rail démo');

  let orderPage = '';

  await check('the demo takes the first free slot, and the order carries it', async () => {
    const placed = await post('/checkout', { method: 'demo', product_id: PRODUCT, ...ADDRESS, shipping_label: PICKUP });
    assert.equal(placed.status, 303, `the order was not placed: ${placed.status}`);
    const pay = await post(new URL(placed.headers.get('location'), ORIGIN).pathname, { outcome: 'approve' });
    assert.equal(pay.status, 303, `the demo payment did not settle: ${pay.status}`);
    orderPage = new URL(pay.headers.get('location'), ORIGIN).pathname;
    const order = await db
      .prepare('SELECT fulfillment_rate, fulfillment_date, fulfillment_slot, delivery_method FROM orders ORDER BY id DESC LIMIT 1')
      .first();
    assert.deepEqual(
      { ...order },
      { fulfillment_rate: PICKUP, fulfillment_date: firstDay, fulfillment_slot: firstRange, delivery_method: 'pickup' },
    );
  });

  await check('the order page says when to come', async () => {
    const html = await (await fetch(orderPage)).text();
    assert.ok(html.includes('data-fulfillment-slot'), 'the order page shows no slot');
    assert.ok(html.includes('Retrait prévu'), 'the slot is not said as a pickup');
  });

  console.log('L’étape du créneau, par virement');

  // A transfer's /checkout shows the steps the demo rail skips. It closes the
  // demo rail, so it comes after the demo order.
  await setting('bank_transfer_holder', 'Atelier Essai SARL');
  await setting('bank_transfer_iban', 'FR7630006000011234567890189');
  const transfer = (fields) => post('/checkout', { method: 'bank_transfer', product_id: PRODUCT, ...ADDRESS, ...fields });

  await check('the rate step says which rates ask a slot', async () => {
    const html = await (await transfer({})).text();
    assert.ok(html.includes(escaped(t('checkout.slot.rateHint'))), 'no rate says it asks a slot');
  });

  await check('choosing the rate leads to its slots, the one taken listed full', async () => {
    const before = await counts();
    const html = await (await transfer({ shipping_label: PICKUP })).text();
    assert.ok(html.includes('data-slot-step'), 'no slot step');
    const radios = slotRadios(html);
    assert.deepEqual(radios.find((r) => r.key === first), { key: first, disabled: true }, 'the taken slot is not full');
    assert.deepEqual(radios.find((r) => r.key === second), { key: second, disabled: false });
    assert.deepEqual(await counts(), before, 'the slot step reserved something');
  });

  await check('a taken, forged or past slot is refused before any reservation', async () => {
    const before = await counts();
    for (const [slot, message] of [
      [first, 'checkout.error.slot.full'],
      ['2026-13-40 09:00-10:00', 'checkout.error.slot.unknown'],
      ['2020-01-01 09:00-10:00', 'checkout.error.slot.past'],
      [`${firstDay} 09:30-10:30`, 'checkout.error.slot.closed'],
    ]) {
      const html = await (await transfer({ shipping_label: PICKUP, slot_step: '1', fulfillment_slot: slot })).text();
      assert.ok(html.includes(escaped(t(message))), `${slot}: ${message} was not shown`);
      assert.ok(html.includes('data-slot-step'), `${slot}: the slot step is not shown again`);
    }
    const none = await (await transfer({ shipping_label: PICKUP, slot_step: '1' })).text();
    assert.ok(none.includes(escaped(t('checkout.error.slot.unknown'))), 'a step posted without a slot is not refused');
    assert.deepEqual(await counts(), before, 'something was reserved');
  });

  await check('a free slot places the order, and the reservation holds it', async () => {
    const placed = await transfer({ shipping_label: PICKUP, slot_step: '1', fulfillment_slot: second });
    assert.equal(placed.status, 303, `the order was not placed: ${placed.status}`);
    assert.deepEqual(
      { ...(await lastReservation()), public_id: undefined },
      { public_id: undefined, fulfillment_rate: PICKUP, fulfillment_date: second.slice(0, 10), fulfillment_slot: second.slice(11) },
    );
  });

  await check('an unpaid transfer keeps the place: the slot is full for the next buyer', async () => {
    const html = await (await transfer({ shipping_label: PICKUP })).text();
    assert.deepEqual(slotRadios(html).find((r) => r.key === second), { key: second, disabled: true });
  });

  await check('a rate without a limit never fills', async () => {
    const html = await (await transfer({ shipping_label: LOCAL })).text();
    assert.ok(slotRadios(html).every((r) => !r.disabled), 'a slot of the unlimited rate shows full');
    // The places are counted per rate: the pickup's taken slot is free here.
    assert.deepEqual(slotRadios(html).find((r) => r.key === first), { key: first, disabled: false });
  });

  console.log('Deux commandes à la fois');

  await check('two checkouts at once cannot both take a slot’s last place', async () => {
    const item = { productId, name: 'Bol en grès', priceCents: 3500, quantity: 1 };
    const slot = { rate: PICKUP, day: third.slice(0, 10), range: third.slice(11), perSlot: 1 };
    const hold = (id) =>
      reserveInventory(db, id, [item], 600, 'demo', undefined, undefined, null, null, null, null, null, null, null, null, slot);
    const results = await Promise.all([hold(crypto.randomUUID()), hold(crypto.randomUUID())]);
    assert.deepEqual(results.sort(), [false, true]);
    assert.equal(await slotStillFree(db, slot), false);
    // The stock the refused one would have held is still on the shelf.
    const stock = (await db.prepare('SELECT stock FROM products WHERE id = ?').bind(productId).first()).stock;
    const held = (await db.prepare("SELECT COUNT(*) AS n FROM checkout_reservations WHERE status IN ('active', 'payment_pending')").first()).n;
    assert.equal(stock + held, 50 - 1, 'the refused reservation took stock');
  });

  console.log('Par l’API JSON');

  const items = [{ product_id: PRODUCT, quantity: 1 }];

  await check('a rate with a calendar asks fulfillment_slot, and lists the free ones', async () => {
    const before = await counts();
    const refused = await postJson({ items, method: 'bank_transfer', ship_to: ADDRESS, shipping_label: PICKUP });
    assert.equal(refused.status, 400);
    const body = await refused.json();
    assert.equal(body.reason, 'fulfillment_slot');
    assert.ok(body.fulfillment_slots.includes(fourth), 'a free slot is not listed');
    assert.ok(!body.fulfillment_slots.includes(first), 'a full slot is listed');
    assert.deepEqual(await counts(), before);
  });

  await check('a full slot is answered 409, a forged one 400', async () => {
    const full = await postJson({ items, method: 'bank_transfer', ship_to: ADDRESS, shipping_label: PICKUP, fulfillment_slot: first });
    assert.equal(full.status, 409);
    assert.equal((await full.json()).slot_refusal, 'full');
    const forged = await postJson({
      items,
      method: 'bank_transfer',
      ship_to: ADDRESS,
      shipping_label: PICKUP,
      fulfillment_slot: 'demain matin',
    });
    assert.equal(forged.status, 400);
    assert.equal((await forged.json()).slot_refusal, 'unknown');
  });

  await check('a free slot is held with the reservation', async () => {
    const placed = await postJson({ items, method: 'bank_transfer', ship_to: ADDRESS, shipping_label: PICKUP, fulfillment_slot: fourth });
    assert.equal(placed.status, 200, await placed.clone().text());
    const row = await lastReservation();
    assert.equal(row.fulfillment_date, fourth.slice(0, 10));
    assert.equal(row.fulfillment_slot, fourth.slice(11));
  });

  console.log('Par carte');

  await secret('stripe_secret_key', 'sk_test_shipping_slots');
  await secret('stripe_webhook_secret', 'whsec_shipping_slots');

  await check('a card payment to a zone with a calendar goes through /checkout first', async () => {
    const sent = await post('/api/checkout', { method: 'stripe', product_id: PRODUCT, country: 'FR' });
    assert.equal(sent.status, 303);
    const location = new URL(sent.headers.get('location'), ORIGIN);
    assert.equal(location.pathname, '/checkout');
    assert.equal(stripeSessions.length, 0, 'Stripe was asked before the slot was known');
  });

  await check('Stripe’s hosted quote by JSON never offers the rate', async () => {
    const placed = await postJson({ items, method: 'stripe', ship_country: 'FR' });
    assert.equal(placed.status, 200, await placed.clone().text());
    const session = stripeSessions.at(-1);
    const names = [...session].filter(([key]) => key.endsWith('[display_name]')).map(([, value]) => value);
    assert.deepEqual(names, [HOME]);
  });

  console.log('Admin → Commandes');

  await check('the order list shows the slot column and filters the day', async () => {
    const login = await post('/admin/login', { password: PASSWORD });
    assert.equal(login.status, 303, 'the admin login failed');
    const cookie = (login.headers.get('set-cookie') ?? '').split(';')[0];
    const html = await (await fetch('/admin/orders', { headers: { cookie } })).text();
    assert.ok(html.includes(escaped(t('admin.orders.list.col.slot'))), 'no slot column');
    assert.ok(html.includes(escaped(t('admin.orders.slot.tomorrow'))), 'no slot filter');
    const upcoming = await (await fetch('/admin/orders?slot=upcoming', { headers: { cookie } })).text();
    assert.equal(upcoming.match(/data-label="Créneau"/g)?.length ?? 0, 1, 'the upcoming filter does not list the one paid order with a slot');
    const detail = await db.prepare('SELECT public_id FROM orders ORDER BY id DESC LIMIT 1').first();
    const page = await (await fetch(`/admin/orders/${detail.public_id}`, { headers: { cookie } })).text();
    assert.ok(page.includes('data-fulfillment-slot'), 'the order page shows no slot');
  });
} finally {
  await worker.dispose();
}

if (failures > 0) {
  console.error(`\n${failures} shipping-slots check(s) failed`);
  process.exit(1);
}
console.log('\nshipping-slots: all checks passed');
