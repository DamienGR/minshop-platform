/**
 * The photo of each line of an order: the variant's, when the variant sold has
 * one (ticket #299), on the built Worker against a real D1.
 *
 * A variant may name one of its product's gallery photos (migration 0018); the
 * storefront shows it when the buyer picks the variant. The order's two
 * e-mails, the buyer's receipt and the merchant's notice, showed the product's
 * primary photo instead, and the order page of the admin showed none. What
 * only the pipeline shows is that the photo the outbox sends and the photo the
 * admin draws are the variant's, for both messages, and that every line that
 * cannot have one — no variant, a variant without a photo, a variant or a
 * photo that does not belong to the line's product, a variant since removed, a
 * product since removed — keeps what it had.
 *
 * Run: node --experimental-strip-types --import ./test/helpers/register-workers-loader.mjs test/integration/order-line-image.mjs
 * (after a build — `npm run verify` builds first.)
 */
import assert from 'node:assert/strict';
import { startBuiltWorker } from '../helpers/built-worker.mjs';
import { setWorkersEnv } from '../helpers/workers-env.mjs';
import { hashPassword } from '../../src/features/auth/password.ts';

const ORIGIN = 'https://store.test';
const SECRETS_KEK = 'order-line-image-suite-key-encryption-key';
const AUTH_SECRET = 'order-line-image-suite-auth-secret';
const PASSWORD = 'order-line-image-suite-admin-password';
const FORM = 'application/x-www-form-urlencoded';
const ORDER = 'ord_vtx0000001';
const NOTIFY_TO = 'atelier@exemple.fr';

const SOCK = 'media/chaussette.jpg';
const SOCK_RED = 'media/chaussette-rouge.jpg';
const HAT = 'media/bonnet.jpg';

/**
 * The order's lines, in the order they were sold, and the photo each must show.
 * `variant` names a variant seeded below; null for a line without one.
 */
const LINES = [
  { name: 'Chaussette de Noël — Rouge', product: 'sock', variant: 'red', expected: SOCK_RED, why: 'a variant with its own photo shows it' },
  { name: 'Chaussette de Noël — Verte', product: 'sock', variant: 'green', expected: SOCK, why: 'a variant without a photo shows the product’s' },
  { name: 'Bonnet', product: 'hat', variant: null, expected: HAT, why: 'a line without a variant shows the product’s' },
  { name: 'Bonnet — Taille unique', product: 'hat', variant: 'foreignPhoto', expected: HAT, why: 'a photo of another product is never shown' },
  { name: 'Bonnet — Rouge', product: 'hat', variant: 'red', expected: HAT, why: 'a variant of another product is never read' },
  { name: 'Chaussette de Noël — Bleue', product: 'sock', variant: 'removed', expected: SOCK, why: 'a variant since removed falls back to the product’s' },
  { name: 'Écharpe', product: null, variant: null, expected: null, why: 'a product since removed shows the placeholder' },
];

const worker = await startBuiltWorker({
  vars: { CANONICAL_ORIGIN: ORIGIN, SECRETS_KEK, AUTH_SECRET },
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

/** The product photos an HTML document draws (or their placeholder), in document order. */
const photos = (html) =>
  [...html.matchAll(/<img\b[^>]*?\bsrc="([^"]*)"/g)]
    .map((m) => m[1].replaceAll('&amp;', '&'))
    .filter((src) => src.includes('/images/') || src.endsWith('/placeholder.png'));

try {
  const { db, fetch } = worker;
  // Filled BEFORE the outbox loads: it reads `env` for the secrets.
  setWorkersEnv({ DB: db, SECRETS_KEK });
  const { listOrderItemsWithImages } = await import('../../src/features/orders/db.ts');
  const { deliverOrderNotifications } = await import('../../src/features/email/outbox.ts');
  const { getStoreSettings, setSetting } = await import('../../src/features/settings/db.ts');
  const { setSecret } = await import('../../src/features/secrets/store.ts');

  await setSetting(db, 'setup_complete', '1');
  await setSetting(db, 'admin_password_hash', await hashPassword(PASSWORD));

  // ── The catalogue: a product with a photo per variant, and one without ──
  const product = async (publicId, name, slug, imageKey) =>
    (
      await db
        .prepare(
          `INSERT INTO products (public_id, name, slug, description, price_cents, currency, stock, active, image_key)
           VALUES (?, ?, ?, '', 1500, 'eur', 10, 1, ?) RETURNING id`,
        )
        .bind(publicId, name, slug, imageKey)
        .first()
    ).id;
  const photo = async (productId, imageKey, position) =>
    (
      await db
        .prepare('INSERT INTO product_images (product_id, image_key, position) VALUES (?, ?, ?) RETURNING id')
        .bind(productId, imageKey, position)
        .first()
    ).id;
  const variant = async (productId, label, imageId) =>
    (
      await db
        .prepare(
          `INSERT INTO product_variants (product_id, label, price_cents, stock, image_id, position)
           VALUES (?, ?, 1500, 5, ?, 0) RETURNING id`,
        )
        .bind(productId, label, imageId)
        .first()
    ).id;

  const sock = await product('prod_vtx0000001', 'Chaussette de Noël', 'chaussette-de-noel', SOCK);
  const hat = await product('prod_vtx0000002', 'Bonnet', 'bonnet', HAT);
  await photo(sock, SOCK, 0);
  const sockRedPhoto = await photo(sock, SOCK_RED, 1);
  await photo(hat, HAT, 0);
  const variants = {
    red: await variant(sock, 'Rouge', sockRedPhoto),
    green: await variant(sock, 'Verte', null),
    // A row no admin form can write: the image guard is what keeps it out.
    foreignPhoto: await variant(hat, 'Taille unique', sockRedPhoto),
    removed: await variant(sock, 'Bleue', sockRedPhoto),
  };
  await db.prepare('DELETE FROM product_variants WHERE id = ?').bind(variants.removed).run();
  const products = { sock, hat };

  // ── The order, paid by card, both messages waiting in the outbox ──
  const orderId = (
    await db
      .prepare(
        `INSERT INTO orders (public_id, email, amount_total_cents, currency, status, payment_method)
         VALUES (?, 'acheteuse@exemple.fr', ?, 'eur', 'paid', 'stripe') RETURNING id`,
      )
      .bind(ORDER, 1500 * LINES.length)
      .first()
  ).id;
  for (const line of LINES) {
    await db
      .prepare('INSERT INTO order_items (order_id, product_id, variant_id, name, price_cents, quantity) VALUES (?, ?, ?, ?, 1500, 1)')
      .bind(orderId, line.product ? products[line.product] : null, line.variant ? variants[line.variant] : null, line.name)
      .run();
  }
  await db
    .prepare("INSERT INTO order_notifications (order_id, kind) VALUES (?, 'customer-receipt'), (?, 'owner-notification')")
    .bind(orderId, orderId)
    .run();

  console.log('The lines read back');

  await check('each line carries the photo of what was sold', async () => {
    const items = await listOrderItemsWithImages(db, orderId);
    assert.deepEqual(
      items.map((item) => [item.name, item.image_key]),
      LINES.map((line) => [line.name, line.expected]),
    );
  });

  console.log('The two e-mails');

  await setSecret(db, 'resend_api_key', 're_double');
  await setSetting(db, 'email_notify_to', NOTIFY_TO);
  const sent = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input.url;
    if (url.startsWith('https://api.resend.com')) {
      sent.push(JSON.parse(init.body));
      return Response.json({ id: `re_${sent.length}` });
    }
    throw new Error(`unexpected outbound request: ${url}`);
  };
  try {
    await deliverOrderNotifications(db, orderId, ORIGIN, await getStoreSettings(db));
  } finally {
    globalThis.fetch = realFetch;
  }
  /** The absolute URL an e-mail asks for: the photo's, or the placeholder. */
  const emailed = (key) => `${ORIGIN}${key ? `/images/${key}` : '/placeholder.png'}`;
  const expectedInEmail = LINES.map((line) => emailed(line.expected));

  await check('both messages were sent', async () => {
    const states = (
      await db.prepare('SELECT kind, state FROM order_notifications WHERE order_id = ? ORDER BY kind').bind(orderId).all()
    ).results;
    assert.deepEqual(
      states.map((row) => [row.kind, row.state]),
      [
        ['customer-receipt', 'sent'],
        ['owner-notification', 'sent'],
      ],
    );
    assert.equal(sent.length, 2);
  });

  await check('the buyer’s receipt shows the variant’s photo', async () => {
    const receipt = sent.find((message) => message.to.includes('acheteuse@exemple.fr'));
    assert.ok(receipt, 'no receipt was sent');
    assert.deepEqual(photos(receipt.html), expectedInEmail);
  });

  await check('the merchant’s notice shows the variant’s photo', async () => {
    const notice = sent.find((message) => message.to.includes(NOTIFY_TO));
    assert.ok(notice, 'no notice was sent');
    assert.deepEqual(photos(notice.html), expectedInEmail);
  });

  console.log('The order page of the admin');

  const login = await fetch('/admin/login', {
    method: 'POST',
    headers: { origin: ORIGIN, 'content-type': FORM },
    body: new URLSearchParams({ password: PASSWORD }).toString(),
  });
  const session = (login.headers.get('set-cookie') ?? '').split(';')[0];

  await check('« Articles » draws each line with its photo', async () => {
    assert.equal(login.status, 303, 'the admin login failed');
    const page = await fetch(`/admin/orders/${ORDER}`, { headers: { cookie: session } });
    assert.equal(page.status, 200);
    const html = await page.text();
    assert.deepEqual(
      photos(html),
      LINES.map((line) => (line.expected ? `/images/${line.expected}` : '/placeholder.png')),
    );
  });
} finally {
  await worker.dispose();
}

if (failures > 0) {
  console.error(`\n${failures} order line image check(s) failed.`);
  process.exit(1);
}
console.log('\nOrder line images: all checks passed.');
