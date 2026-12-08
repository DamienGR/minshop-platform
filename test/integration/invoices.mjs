/**
 * The numbered invoice (ADR 0036), issued at settlement, against a real D1
 * with every migration applied.
 *
 * The document and the numbers are units (src/features/invoices/); what only
 * a database shows is the part that spans the batch: the invoice written with
 * the order or not at all, its rank allocated by SQL under two settlements
 * that race, a redelivery that issues nothing, the specimens numbered apart,
 * the billing address carried by the reservation, and the triggers of
 * migration 0068 that refuse to change or delete what was issued — nor the
 * order an invoice names.
 *
 * Run: node --experimental-strip-types test/integration/invoices.mjs
 */
import assert from 'node:assert/strict';
import { Miniflare } from 'miniflare';
import { applyMigrations } from '../helpers/d1-schema.mjs';
import { reserveInventory } from '../../src/features/orders/reservations.ts';
import { recordPaidOrder, getOrderByPublicId } from '../../src/features/orders/db.ts';
import { vatTerms } from '../../src/features/legal/vat.ts';
import { calendarDate } from '../../src/features/i18n/format.ts';
import { documentDigest, parseDocument } from '../../src/features/invoices/document.ts';
import { listOrderInvoices, hasIssuedDocuments } from '../../src/features/invoices/db.ts';
import { generatePublicId, publicIdToken } from '../../src/features/ids/publicId.ts';

const mf = new Miniflare({
  modules: true,
  script: 'export default { fetch() { return new Response("ok") } }',
  compatibilityDate: '2026-07-20',
  d1Databases: ['DB'],
});

const SELLER = {
  name: 'Marie Durand',
  legalForm: 'EI',
  capital: null,
  address: { line1: '12 rue des Lilas', line2: null, postal: '35000', city: 'Rennes', country: 'FR' },
  siren: '123456782',
  registration: 'RNE',
  vatNumber: null,
};
const TIME_ZONE = 'Europe/Paris';
const CONTEXT = {
  seller: SELLER,
  tradeName: 'Atelier des Lilas',
  prefix: 'F',
  specimen: false,
  timeZone: TIME_ZONE,
  exemptionMention: 'TVA non applicable, art. 293 B du CGI',
};
const YEAR = calendarDate(new Date(), TIME_ZONE).slice(0, 4);
const HOME = { name: 'Jean Martin', line1: '3 place du Marché', line2: null, city: 'Nantes', state: null, postal: '44000', country: 'FR' };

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
  const db = await mf.getD1Database('DB');
  await applyMigrations(db);
  await db
    .prepare(
      `INSERT INTO products (public_id, name, slug, description, price_cents, currency, stock, active)
       VALUES ('prd_0000000001', 'Bol en grès', 'bol', '', 2400, 'eur', 100, 1)`,
    )
    .run();
  const product = await db.prepare("SELECT id FROM products WHERE slug = 'bol'").first();

  let sequence = 0;
  /** A checkout held, then paid: what every rail does, without the provider. */
  async function sell({ invoicing = CONTEXT, vat = vatTerms({ vatRateBps: 2000, vatExemption: null }), billAddress = null, method = 'stripe' } = {}) {
    const n = ++sequence;
    const publicId = generatePublicId('order');
    const items = [{ productId: product.id, variantId: null, name: 'Bol en grès', priceCents: 2400, quantity: 2 }];
    assert.ok(await reserveInventory(db, publicId, items, 1800, method, undefined, undefined, null, vat, null, HOME));
    if (billAddress) {
      await db.prepare('UPDATE checkout_reservations SET bill_address = ? WHERE public_id = ?').bind(JSON.stringify(billAddress), publicId).run();
    }
    const order = {
      providerSessionId: `sess_invoice_${n}`,
      publicId,
      reservationId: publicId,
      email: 'jean@example.com',
      amountTotalCents: 5390,
      shippingCents: 590,
      shippingLabel: 'Colissimo',
      deliveryMethod: 'shipping',
      currency: 'eur',
      paymentMethod: method,
      items,
      invoicing,
    };
    return { publicId, order, id: await recordPaidOrder(db, order) };
  }

  await check('a paid order gets its invoice in the same batch, numbered from 1 in its year', async () => {
    assert.equal(await hasIssuedDocuments(db), false);
    const { id, publicId } = await sell();
    const [invoice] = await listOrderInvoices(db, id);
    assert.equal(invoice.number, `F-${YEAR}-000001`);
    assert.equal(invoice.series, `F-${YEAR}`);
    assert.equal(invoice.seq, 1);
    assert.equal(invoice.kind, 'invoice');
    assert.equal(invoice.specimen, 0);
    assert.deepEqual(
      { total: invoice.total_cents, net: invoice.net_cents, vat: invoice.vat_cents, rate: invoice.vat_rate_bps },
      { total: 5390, net: 4492, vat: 898, rate: 2000 },
    );
    const order = await db.prepare('SELECT vat_amount_cents FROM orders WHERE id = ?').bind(id).first();
    assert.equal(invoice.vat_cents, order.vat_amount_cents, 'the invoice says the order’s VAT');
    assert.equal(invoice.digest, await documentDigest(invoice.document));
    const document = parseDocument(invoice.document);
    assert.equal(document.seller.siren, '123456782');
    assert.equal(document.order.reference, publicIdToken(publicId, 'order'));
    assert.ok(document.order.reference);
    assert.equal(document.issueDate, invoice.issue_date);
    assert.equal(document.buyer.name, 'Jean Martin');
    assert.equal(document.lines[0].designation, 'Bol en grès');
    assert.equal(await hasIssuedDocuments(db), true);
  });

  await check('a redelivered settlement issues nothing more', async () => {
    const { order, id } = await sell();
    assert.equal(await recordPaidOrder(db, order), null);
    assert.equal((await listOrderInvoices(db, id)).length, 1);
  });

  await check('two settlements that race take two numbers that follow', async () => {
    const before = await db.prepare(`SELECT MAX(seq) AS seq FROM invoices WHERE series = ?`).bind(`F-${YEAR}`).first();
    const [a, b, c] = await Promise.all([sell(), sell(), sell()]);
    const numbers = [];
    for (const sale of [a, b, c]) numbers.push((await listOrderInvoices(db, sale.id))[0].seq);
    assert.deepEqual(numbers.sort((x, y) => x - y), [before.seq + 1, before.seq + 2, before.seq + 3]);
    const { results } = await db.prepare('SELECT seq FROM invoices WHERE series = ? ORDER BY seq').bind(`F-${YEAR}`).all();
    assert.deepEqual(results.map((row) => row.seq), results.map((_, index) => index + 1), 'no gap, no duplicate');
  });

  await check('an order settled without a context, or without known VAT, gets no invoice', async () => {
    const off = await sell({ invoicing: null });
    assert.ok(off.id);
    assert.equal((await listOrderInvoices(db, off.id)).length, 0);
    const unknown = await sell({ vat: vatTerms({ vatRateBps: 0, vatExemption: null }) });
    assert.equal((await listOrderInvoices(db, unknown.id)).length, 0);
  });

  await check('a specimen is numbered in its own series, and takes no real number', async () => {
    const real = await db.prepare('SELECT COUNT(*) AS n FROM invoices WHERE specimen = 0').first();
    const { id } = await sell({ invoicing: { ...CONTEXT, specimen: true } });
    const [invoice] = await listOrderInvoices(db, id);
    assert.equal(invoice.number, `TEST-F-${YEAR}-000001`);
    assert.equal(invoice.specimen, 1);
    assert.equal(parseDocument(invoice.document).specimen, true);
    assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM invoices WHERE specimen = 0').first()).n, real.n);
  });

  await check('under the franchise, the invoice carries no VAT and the mention', async () => {
    const { id } = await sell({ vat: vatTerms({ vatRateBps: 2000, vatExemption: 'franchise' }) });
    const [invoice] = await listOrderInvoices(db, id);
    assert.deepEqual({ vat: invoice.vat_cents, rate: invoice.vat_rate_bps, exemption: invoice.vat_exemption }, { vat: 0, rate: 0, exemption: 'franchise' });
    assert.deepEqual(parseDocument(invoice.document).mentions, ['TVA non applicable, art. 293 B du CGI']);
  });

  await check('the billing address rides the reservation to the order and the invoice, then the reservation forgets it', async () => {
    const billing = { name: 'Jeanne Martin', line1: '1 rue Haute', line2: null, city: 'Paris', state: null, postal: '75001', country: 'FR' };
    const { publicId, id } = await sell({ billAddress: billing });
    const order = await getOrderByPublicId(db, publicId);
    assert.deepEqual(JSON.parse(order.bill_address), billing);
    const document = parseDocument((await listOrderInvoices(db, id))[0].document);
    assert.equal(document.buyer.name, 'Jeanne Martin');
    assert.equal(document.buyer.address.city, 'Paris');
    assert.equal(document.buyer.delivery.city, 'Nantes');
    const held = await db.prepare('SELECT bill_address, ship_address FROM checkout_reservations WHERE public_id = ?').bind(publicId).first();
    assert.deepEqual({ ...held }, { bill_address: null, ship_address: null });
  });

  await check('Stripe’s billing address is used when the reservation carries none', async () => {
    const n = ++sequence;
    const publicId = generatePublicId('order');
    const items = [{ productId: product.id, variantId: null, name: 'Bol en grès', priceCents: 2400, quantity: 1 }];
    assert.ok(await reserveInventory(db, publicId, items, 1800, 'stripe', undefined, undefined, null, vatTerms({ vatRateBps: 2000, vatExemption: null })));
    const id = await recordPaidOrder(db, {
      providerSessionId: `sess_invoice_${n}`,
      publicId,
      reservationId: publicId,
      email: 'paul@example.com',
      amountTotalCents: 2400,
      currency: 'eur',
      paymentMethod: 'stripe',
      shippingAddress: null,
      billingAddress: { name: 'Paul Retrait', line1: '8 rue Basse', line2: null, city: 'Lyon', state: null, postal: '69001', country: 'FR' },
      items,
      invoicing: CONTEXT,
    });
    const document = parseDocument((await listOrderInvoices(db, id))[0].document);
    assert.equal(document.buyer.name, 'Paul Retrait');
    assert.equal(document.buyer.delivery, null);
  });

  await check('an issued invoice cannot be changed nor deleted; only its archive date is written, once', async () => {
    const invoice = await db.prepare('SELECT id FROM invoices ORDER BY id LIMIT 1').first();
    await assert.rejects(db.prepare('UPDATE invoices SET total_cents = 1 WHERE id = ?').bind(invoice.id).run(), /cannot be changed/);
    await assert.rejects(db.prepare("UPDATE invoices SET document = '{}' WHERE id = ?").bind(invoice.id).run(), /cannot be changed/);
    await assert.rejects(db.prepare('DELETE FROM invoices WHERE id = ?').bind(invoice.id).run(), /cannot be deleted/);
    await db.prepare("UPDATE invoices SET archived_at = datetime('now') WHERE id = ?").bind(invoice.id).run();
    await assert.rejects(db.prepare("UPDATE invoices SET archived_at = datetime('now') WHERE id = ?").bind(invoice.id).run(), /cannot be changed/);
    await assert.rejects(db.prepare('UPDATE invoices SET archived_at = NULL WHERE id = ?').bind(invoice.id).run(), /cannot be changed/);
  });

  await check('the order an invoice names cannot be deleted', async () => {
    const invoice = await db.prepare('SELECT order_id FROM invoices ORDER BY id LIMIT 1').first();
    await assert.rejects(db.prepare('DELETE FROM orders WHERE id = ?').bind(invoice.order_id).run(), /FOREIGN KEY/i);
  });
} finally {
  await mf.dispose();
}

if (failures > 0) {
  console.error(`✗ invoices: ${failures} check(s) failed`);
  process.exit(1);
}
console.log('✓ invoices: issued with the order, numbered without gap under a race, specimens apart, billing address carried, immutable once issued');
