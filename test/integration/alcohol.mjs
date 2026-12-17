/**
 * The sale of alcohol (ticket #311, ADR 0039), on the built Worker.
 *
 * The rule is a unit (features/legal/alcohol.ts); what only the pipeline
 * shows is that one build switch puts every obligation where it belongs: the
 * health message on every storefront page, the banner on the home page and
 * the pages that lead to payment, the age box on the cart, Buy now and
 * /checkout, a refusal before any stock is held on every way into a sale
 * (/checkout, a card payment straight from the cart, the JSON checkout), and
 * the moment the buyer certified it on the paid order and its export. And
 * that a shop selling no alcohol shows none of it.
 *
 * Run: node --experimental-strip-types test/integration/alcohol.mjs
 * (after a build — `npm run verify` builds first.)
 */
import assert from 'node:assert/strict';
import { startBuiltWorker } from '../helpers/built-worker.mjs';
import { encryptSecret } from '../../src/features/secrets/crypto.ts';
import { t } from '../../src/features/i18n/index.ts';
import { hashPassword } from '../../src/features/auth/password.ts';

const ORIGIN = 'https://store.test';
const SECRETS_KEK = 'alcohol-suite-key-encryption-key';
const AUTH_SECRET = 'alcohol-suite-auth-secret';
const PASSWORD = 'alcohol-suite-admin-password';
const FORM = 'application/x-www-form-urlencoded';
const PRODUCT = 'prod_cdr0000001';
const ADDRESS = {
  email: 'acheteur@exemple.fr',
  name: 'Camille Essai',
  line1: '3 quai Ceineray',
  city: 'Nantes',
  postal: '44000',
  country: 'FR',
};
/** As an escaped page writes them: the catalog's apostrophes are typographic. */
const HEALTH = t('alcohol.healthMessage');
const BOX = /<input[^>]*name="confirm_age"[^>]*required/;
/** The banner the core draws (AlcoholBanner.astro): its marker, then its three levels. */
const BANNER = 'data-alcohol-banner';
const BANNER_LINES = ['alcohol.banner.ban', 'alcohol.banner.proof', 'alcohol.banner.law'].map((key) => t(key));
/** UTC to the second, as datetime() writes it. */
const MOMENT = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;

const stripeSessions = [];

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

/** A worker with one product in stock and an admin password, and its helpers. */
async function shop(vars) {
  const worker = await startBuiltWorker({
    vars: { CANONICAL_ORIGIN: ORIGIN, SECRETS_KEK, AUTH_SECRET, ...vars },
    async outbound(request) {
      const url = new URL(request.url);
      if (url.hostname === 'api.stripe.com' && url.pathname === '/v1/checkout/sessions') {
        stripeSessions.push(new URLSearchParams(await request.text()));
        const id = `cs_test_alcohol${stripeSessions.length}`;
        return Response.json({ id, object: 'checkout.session', url: `https://checkout.stripe.com/c/pay/${id}` });
      }
      return new Response('unexpected outbound call', { status: 502 });
    },
  });
  const { db, fetch } = worker;
  const setting = (key, value) =>
    db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').bind(key, value).run();
  await setting('setup_complete', '1');
  await setting('admin_password_hash', await hashPassword(PASSWORD));
  await db
    .prepare(
      `INSERT INTO products (public_id, name, slug, description, price_cents, currency, stock, active)
       VALUES (?, 'Cidre brut', 'cidre-brut', '', 650, 'eur', 50, 1)`,
    )
    .bind(PRODUCT)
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
  const text = async (path) => (await get(path)).text();
  assert.equal((await post('/api/cart', { _action: 'add', product_id: PRODUCT })).status, 303);
  return { worker, db, fetch, setting, post, get, text };
}

const selling = await shop({ ALCOHOL: 'on' });
try {
  const { db, fetch, setting, post, get, text } = selling;
  const reservations = async () => (await db.prepare('SELECT COUNT(*) AS n FROM checkout_reservations').first()).n;
  const lastReservation = () =>
    db
      .prepare('SELECT public_id, age_confirmed_at FROM checkout_reservations ORDER BY created_at DESC, rowid DESC LIMIT 1')
      .first();
  const postJson = (body) =>
    fetch('/api/checkout', {
      method: 'POST',
      headers: { origin: ORIGIN, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });

  console.log('Une boutique qui vend de l’alcool');

  await check('every storefront page prints the health message', async () => {
    for (const path of ['/', '/products/cidre-brut', '/cart', '/search?q=cidre']) {
      assert.ok((await text(path)).includes(HEALTH), `${path} has no health message`);
    }
  });

  await check('the banner stands on the home page and the pages that lead to payment, not elsewhere', async () => {
    for (const path of ['/', '/cart', `/express?product_id=${PRODUCT}`]) {
      assert.ok((await text(path)).includes(BANNER), `${path} has no banner`);
    }
    // Drawn by the core, in text, under the theme's footer: no file to serve.
    const home = await text('/');
    const at = home.indexOf(BANNER);
    assert.ok(at > home.lastIndexOf('</footer>'), 'the banner is not under the footer');
    let from = at;
    for (const line of BANNER_LINES) {
      const found = home.indexOf(line, from);
      assert.ok(found > from, `the banner does not say « ${line} » in its place`);
      from = found;
    }
    assert.doesNotMatch(home.slice(at, from), /<img/, 'the banner is an image');
    assert.ok(!(await text('/products/cidre-brut')).includes(BANNER), 'the product page carries the banner');
  });

  await check('the cart and Buy now ask the buyer to certify being of age', async () => {
    assert.match(await text('/cart'), BOX);
    assert.match(await text(`/express?product_id=${PRODUCT}`), BOX);
    const discovery = await (await fetch('/api/checkout')).json();
    assert.equal(discovery.age_confirmation, true);
  });

  await check('/checkout refuses an order without the box, before any stock is held', async () => {
    const before = await reservations();
    const started = await post('/api/checkout', { method: 'demo', source: 'cart' });
    assert.equal(started.status, 303, `expected a redirect to /checkout, got ${started.status}`);
    const next = started.headers.get('location');
    assert.ok(!next.includes('confirm_age'), next);
    const page = await get(next);
    assert.equal(page.status, 200, 'the demo rail placed an order without the box');
    const html = await page.text();
    assert.ok(html.includes(t('checkout.error.age')), '/checkout does not say why');
    assert.match(html, BOX);
    assert.ok(html.includes(BANNER), '/checkout has no banner');
    assert.equal(await reservations(), before, 'a refused order held stock');
  });

  await check('the box ticked on the cart reaches the paid order, with its moment', async () => {
    const started = await post('/api/checkout', { method: 'demo', source: 'cart', confirm_age: 'on' });
    const next = started.headers.get('location');
    assert.ok(next.includes('confirm_age=1'), `the pre-tick did not ride to /checkout: ${next}`);
    const placed = await get(next);
    assert.equal(placed.status, 303, `the order was not placed: ${placed.status}`);
    const payPath = new URL(placed.headers.get('location'), ORIGIN).pathname;
    assert.ok((await text(payPath)).includes(BANNER), 'the payment page has no banner');
    const reservation = await lastReservation();
    assert.match(reservation.age_confirmed_at ?? '', MOMENT);
    const pay = await post(payPath, { outcome: 'approve' });
    assert.equal(pay.status, 303, `the demo payment did not settle: ${pay.status}`);
    const order = await db.prepare('SELECT age_confirmed_at FROM orders ORDER BY id DESC LIMIT 1').first();
    assert.equal(order.age_confirmed_at, reservation.age_confirmed_at);
  });

  await check('the JSON checkout reads `confirm_age`, and refuses without it', async () => {
    const before = await reservations();
    const order = { items: [{ product_id: PRODUCT, quantity: 1 }], method: 'demo', ship_to: ADDRESS };
    const refused = await postJson(order);
    assert.equal(refused.status, 400);
    assert.deepEqual(await refused.json(), { error: t('checkout.error.age'), reason: 'age_confirmation' });
    assert.equal(await reservations(), before, 'a refused order held stock');
    // "false" is a refusal, not a consent.
    assert.equal((await postJson({ ...order, confirm_age: 'false' })).status, 400);
    const placed = await postJson({ ...order, confirm_age: true });
    assert.equal(placed.status, 200, await placed.clone().text());
    assert.match((await lastReservation()).age_confirmed_at ?? '', MOMENT);
  });

  await check('a card payment straight from the cart is refused without it, and Stripe never asked', async () => {
    await setting('enc:stripe_secret_key', await encryptSecret(SECRETS_KEK, 'sk_test_alcohol'));
    await setting('enc:stripe_webhook_secret', await encryptSecret(SECRETS_KEK, 'whsec_alcohol'));
    const before = await reservations();
    const refused = await post('/api/checkout', { method: 'stripe', source: 'cart', country: 'FR' });
    assert.equal(refused.status, 303);
    const to = new URL(refused.headers.get('location'), ORIGIN);
    assert.equal(to.pathname, '/cart', to.href);
    assert.equal(to.searchParams.get('error'), t('checkout.error.age'));
    assert.equal(await reservations(), before, 'a refused order held stock');
    assert.equal(stripeSessions.length, 0, 'Stripe was asked for a session');

    const started = await post('/api/checkout', { method: 'stripe', source: 'cart', country: 'FR', confirm_age: 'on' });
    assert.equal(started.status, 303, `the card checkout did not start: ${started.status}`);
    assert.equal(stripeSessions.length, 1);
    assert.match((await lastReservation()).age_confirmed_at ?? '', MOMENT);
  });

  await check('the order export carries the moment the buyer certified it', async () => {
    const login = await fetch('/admin/login', {
      method: 'POST',
      headers: { origin: ORIGIN, 'content-type': FORM },
      body: new URLSearchParams({ password: PASSWORD }).toString(),
    });
    assert.equal(login.status, 303, 'the admin login failed');
    const session = (login.headers.get('set-cookie') ?? '').split(';')[0];
    const csv = await (await fetch('/admin/orders/export.csv', { headers: { cookie: session } })).text();
    const [header, row] = csv.trim().split('\r\n');
    const columns = header.split(',');
    const at = columns.indexOf('Age confirmed at');
    assert.ok(at > 0, 'no « Age confirmed at » column');
    // Counted from the end: a quoted address earlier in the row may hold commas.
    assert.match(row.split(',').at(at - columns.length), MOMENT);
  });

  await check('a home pointed at a product still carries the banner, and the product’s own address does not', async () => {
    const { id } = await db.prepare('SELECT id FROM products WHERE public_id = ?').bind(PRODUCT).first();
    await setting('home_page', `product:${id}`);
    const home = await text('/');
    assert.ok(home.includes('Cidre brut'), 'the home is not the product');
    assert.ok(home.includes(BANNER), 'the rewritten home has no banner');
    assert.ok(!(await text('/products/cidre-brut')).includes(BANNER), 'the product page carries the banner');
  });
} finally {
  await selling.worker.dispose();
}

const plain = await shop({});
try {
  console.log('Une boutique qui n’en vend pas');

  await check('shows no health message, no banner, no age box, and asks for none', async () => {
    for (const path of ['/', '/cart', `/express?product_id=${PRODUCT}`]) {
      const html = await plain.text(path);
      assert.ok(!html.includes(HEALTH), `${path} prints the health message`);
      assert.ok(!html.includes('data-alcohol-banner'), `${path} carries the banner`);
      assert.doesNotMatch(html, /name="confirm_age"/, `${path} asks for the age`);
    }
    assert.equal((await (await plain.fetch('/api/checkout')).json()).age_confirmation, false);
  });
} finally {
  await plain.worker.dispose();
}

if (failures > 0) {
  console.error(`\n${failures} check(s) failed`);
  process.exit(1);
}
console.log('\nLa vente d’alcool : la case, le refus, le message et le bandeau, là où la loi les veut.');
