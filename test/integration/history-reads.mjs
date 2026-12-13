import assert from 'node:assert/strict';
import { Miniflare } from 'miniflare';
import { applyMigrations } from '../helpers/d1-schema.mjs';
import { sweepAbandonedGuestAccess } from '../../src/features/orders/guestAccess.ts';
import { listOrderItems, listOrderItemsWithImages } from '../../src/features/orders/db.ts';
import { listAllProducts } from '../../src/features/products/db.ts';
import { listLabelsNeedingAttention } from '../../src/features/shipping/labelStore.ts';
import { listAwaitedTransfers } from '../../src/features/payments/bankTransferStore.ts';
import {
  checkDiscountCode,
  countDiscountUses,
  discountStillHolds,
  listDiscountCodes,
} from '../../src/features/discounts/db.ts';
import {
  getDocumentByNumber,
  getOrderDocument,
  listDocumentsPage,
  listOrderDocuments,
} from '../../src/features/invoices/db.ts';
import { archivePendingInvoices, orderInvoiceAttachment } from '../../src/features/invoices/files.ts';
import { slotStillFree, takenSlots } from '../../src/features/shipping/slotStore.ts';
import { parseCsvRecords } from '../../shopctl/src/catalog/csv.mjs';
import { buildCatalogue } from '../../shopctl/src/catalog/contract.mjs';
import { resolveCatalogueImages } from '../../shopctl/src/catalog/media.mjs';
import { planImport } from '../../shopctl/src/catalog/plan.mjs';

/**
 * What a call READS once a shop has a history behind it.
 *
 * D1 bills every row a query scans, not every row it returns, and on the Free
 * plan it refuses every query past five million a day — every page included,
 * since every page reads its settings. A missing index does not show in a test
 * that asserts results: the answer is right, only the scan is the whole table.
 * So this suite asserts the scan. `meta.rows_read` is the counter D1 bills, and
 * Miniflare reports the same one (both are SQLite under a Durable Object).
 *
 * The bounds are an order of magnitude under the cost they replace — that is
 * the regression they catch — not tuned to today's plan.
 */
const ORDERS = 2000;
const PRODUCTS = 100;
const VARIANTS = 1000;

const mf = new Miniflare({
  modules: true,
  script: 'export default { fetch() { return new Response("ok") } }',
  compatibilityDate: '2026-07-20',
  d1Databases: ['DB'],
});

/** The same binding, counting what it reads. */
function metered(db) {
  let read = 0;
  const add = (result) => {
    read += result?.meta?.rows_read ?? 0;
    return result;
  };
  const statement = (inner) => ({
    inner,
    bind: (...args) => statement(inner.bind(...args)),
    all: async () => add(await inner.all()),
    run: async () => add(await inner.run()),
    raw: async (options) => inner.raw(options),
    first: async (column) => {
      const { results } = add(await inner.all());
      const row = results?.[0] ?? null;
      return row && column !== undefined ? row[column] : row;
    },
  });
  return {
    binding: {
      prepare: (sql) => statement(db.prepare(sql)),
      batch: async (statements) => (await db.batch(statements.map((s) => s.inner))).map(add),
    },
    take() {
      const n = read;
      read = 0;
      return n;
    },
  };
}

try {
  const raw = await mf.getD1Database('DB');
  await applyMigrations(raw);
  const { binding: db, take } = metered(raw);

  // A month-old history: products, paid orders with one line each, their guest
  // credentials and settled reservations, and the variants an import matches on.
  const seed = [
    `INSERT INTO products (name, slug, price_cents, active)
       SELECT 'Produit ' || i, 'produit-' || i, 1000, 1 FROM n WHERE i <= ${PRODUCTS}`,
    `INSERT INTO orders (public_id, email, amount_total_cents, status, created_at)
       SELECT printf('ord_h%09d', i), 'c' || (i % 50) || '@exemple.fr', 1000, 'paid', datetime('now', '-30 days')
         FROM n WHERE i <= ${ORDERS}`,
    `INSERT INTO order_items (order_id, product_id, name, price_cents, quantity)
       SELECT i, (i % ${PRODUCTS}) + 1, 'Produit', 1000, 1 FROM n WHERE i <= ${ORDERS}`,
    `INSERT INTO order_guest_access (order_public_id, access_token, created_at)
       SELECT printf('ord_h%09d', i), printf('otk_h%09d', i), datetime('now', '-30 days') FROM n WHERE i <= ${ORDERS}`,
    `INSERT INTO checkout_reservations (public_id, items, payment_method, status, expires_at, terminal_at)
       SELECT printf('ord_h%09d', i), '[]', 'stripe', 'settled', datetime('now', '-30 days'), datetime('now', '-30 days')
         FROM n WHERE i <= ${ORDERS}`,
    `INSERT INTO product_variants (product_id, label, price_cents, stock, sku, position)
       SELECT (i % ${PRODUCTS}) + 1, 'T' || i, 1000, 5, 'HV-' || i, i FROM n WHERE i <= ${VARIANTS}`,
    `INSERT INTO shipping_labels (order_id, status, shipment_id, vendor)
       SELECT i, 'purchased', printf('ord_h%09d-ref', i), 'boxtal' FROM n WHERE i <= ${ORDERS}`,
    // Every order paid through a pending row (Lightning, transfers recorded).
    `INSERT INTO pending_payments (public_id, payment_hash, backend, amount_total_cents, currency, status, created_at)
       SELECT printf('ord_h%09d', i), printf('hash_h%09d', i),
              CASE WHEN i % 4 = 0 THEN 'bank_transfer' ELSE 'phoenixd' END,
              1000, 'eur', 'settled', datetime('now', '-30 days')
         FROM n WHERE i <= ${ORDERS}`,
  ];
  for (const sql of seed) {
    await raw.prepare(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${ORDERS}) ${sql}`).run();
  }
  // Two rows the sweep must still find among that history.
  await raw
    .prepare("INSERT INTO order_guest_access (order_public_id, access_token, created_at) VALUES ('ord_horphan', 'otk_horphan', datetime('now', '-20 days'))")
    .run();
  await raw
    .prepare("INSERT INTO order_guest_access (order_public_id, access_token, created_at) VALUES ('ord_hexpired', 'otk_hexpired', datetime('now', '-20 days'))")
    .run();
  await raw
    .prepare("INSERT INTO checkout_reservations (public_id, items, payment_method, status, expires_at, terminal_at) VALUES ('ord_hexpired', '[]', 'demo', 'expired', datetime('now', '-20 days'), datetime('now', '-20 days'))")
    .run();

  // ── The guest-access sweep: bounded per call, caught up, then nearly free ──
  let calls = 0;
  let worst = 0;
  for (; calls < 200; calls++) {
    await sweepAbandonedGuestAccess(db);
    const spent = take();
    worst = Math.max(worst, spent);
    const cursors = await raw.prepare('SELECT COUNT(*) AS n FROM sweep_cursors').first('n');
    const orphanGone = !(await raw.prepare("SELECT 1 FROM order_guest_access WHERE order_public_id = 'ord_horphan'").first());
    const hidden = await raw.prepare("SELECT hidden_at FROM order_guest_access WHERE order_public_id = 'ord_hexpired'").first('hidden_at');
    if (cursors === 2 && orphanGone && hidden) break;
  }
  assert.ok(calls < 200, 'the sweep reached both rows behind two thousand orders');
  assert.ok(worst < 600, `one sweep call reads at most a scan's worth (${worst} rows), not the history (${2 * ORDERS})`);
  for (let i = 0; i < 2 * Math.ceil(ORDERS / 50); i++) await sweepAbandonedGuestAccess(db);
  take();
  await sweepAbandonedGuestAccess(db);
  const idle = take();
  assert.ok(idle < 20, `once caught up, a sweep reads ${idle} rows`);
  console.log(`  ✓ sweep: ${worst} rows per call at most, ${idle} once caught up (was ${2 * ORDERS} every call)`);

  // ── The orders list's label banner: the purchases to settle, not every label ──
  await raw.prepare(`UPDATE shipping_labels SET status = 'uncertain' WHERE order_id = ${ORDERS / 2}`).run();
  const toSettle = await listLabelsNeedingAttention(db);
  const banner = take();
  assert.deepEqual(toSettle.map((label) => label.order_id), [ORDERS / 2]);
  assert.ok(banner < 10, `the label banner reads ${banner} rows, not every label bought`);
  console.log(`  ✓ labels to settle: ${banner} rows (a scan would be ${ORDERS})`);

  // ── The transfers awaited (ADR 0023): the open ones, not every pending row ──
  for (const i of [1, 2, 3]) {
    await raw
      .prepare(
        `INSERT INTO pending_payments (public_id, payment_hash, backend, amount_total_cents, currency, status)
         VALUES (?, ?, 'bank_transfer', 1000, 'eur', 'pending')`,
      )
      .bind(`ord_hwait${i}`, `bank_transfer_ord_hwait${i}`)
      .run();
  }
  const awaited = await listAwaitedTransfers(db);
  const transfers = take();
  assert.deepEqual(awaited.map((p) => p.public_id), ['ord_hwait1', 'ord_hwait2', 'ord_hwait3']);
  assert.ok(transfers < 10, `the transfers awaited read ${transfers} rows, not every payment recorded`);
  console.log(`  ✓ transfers awaited: ${transfers} rows (a scan would be ${ORDERS})`);

  // ── One order's lines ──
  await listOrderItems(db, ORDERS / 2);
  const lines = take();
  await listOrderItemsWithImages(db, ORDERS / 2);
  const withImages = take();
  assert.ok(lines < 10 && withImages < 10, `one order's lines read ${lines} / ${withImages} rows, not every line sold`);
  console.log(`  ✓ order lines: ${lines} / ${withImages} rows (was ${ORDERS})`);

  // ── The admin product list and its "sold" column ──
  const page = await listAllProducts(db, 25, 0, 'created_at DESC');
  const listed = take();
  assert.equal(page.length, 25);
  assert.equal(page.reduce((n, p) => n + p.sold, 0), 25 * (ORDERS / PRODUCTS), 'sold counts are unchanged');
  assert.ok(listed < (PRODUCTS * ORDERS) / 10, `the admin list reads ${listed} rows, not products × lines`);
  console.log(`  ✓ admin product list: ${listed} rows (was ${PRODUCTS * ORDERS})`);

  // ── A discount code's uses (ADR 0033): its own orders and holds, not the history ──
  await raw
    .prepare(
      `INSERT INTO discount_codes (public_id, code, kind, value, max_uses)
       VALUES ('dsc_hcode1', 'FIDELE', 'percent', 10, 5), ('dsc_hcode2', 'CADEAU', 'amount', 2000, 1)`,
    )
    .run();
  const fidele = await raw.prepare("SELECT id FROM discount_codes WHERE code = 'FIDELE'").first('id');
  await raw.prepare(`UPDATE orders SET discount_code_id = ?, discount_code = 'FIDELE' WHERE id IN (3, 30, 300)`).bind(fidele).run();
  await raw
    .prepare(`UPDATE checkout_reservations SET discount_code_id = ?, discount_code = 'FIDELE', status = 'active' WHERE public_id = 'ord_h000000007'`)
    .bind(fidele)
    .run();
  assert.equal(await countDiscountUses(db, fidele), 4);
  const counted = take();
  assert.equal(await discountStillHolds(db, fidele), true);
  const held = take();
  const judged = await checkDiscountCode(db, 'fidele', { subtotalCents: 5000, currency: 'eur', timeZone: 'Europe/Paris' });
  assert.equal(judged?.ok, true);
  const checked = take();
  const codes = await listDiscountCodes(db);
  const codesListed = take();
  assert.deepEqual(codes.map((c) => [c.code, c.used, c.held]), [['CADEAU', 0, 0], ['FIDELE', 3, 1]]);
  for (const [what, n] of [['count', counted], ['still holds', held], ['check', checked], ['admin list', codesListed]]) {
    assert.ok(n < 20, `a code's ${what} reads ${n} rows, not every order and reservation (${2 * ORDERS})`);
  }
  console.log(`  ✓ discount uses: ${counted} / ${held} / ${checked} / ${codesListed} rows (a scan would be ${2 * ORDERS})`);

  // ── A slot's places (ADR 0042): its own orders and holds, not the history ──
  await raw
    .prepare(
      `UPDATE orders SET fulfillment_rate = 'Retrait', fulfillment_date = '2026-12-24', fulfillment_slot = '10:00-11:00'
        WHERE id IN (5, 50, 500)`,
    )
    .run();
  await raw
    .prepare(
      `UPDATE checkout_reservations SET fulfillment_rate = 'Retrait', fulfillment_date = '2026-12-24', fulfillment_slot = '10:00-11:00', status = 'active'
        WHERE public_id = 'ord_h000000009'`,
    )
    .run();
  const slot = { rate: 'Retrait', day: '2026-12-24', range: '10:00-11:00', perSlot: 4 };
  assert.equal(await slotStillFree(db, slot), false);
  const slotHeld = take();
  const week = await takenSlots(db, 'Retrait', '2026-12-20', '2027-01-03');
  const weekRead = take();
  assert.deepEqual([...week], [['2026-12-24 10:00-11:00', 4]]);
  for (const [what, n] of [['places', slotHeld], ['window', weekRead]]) {
    assert.ok(n < 20, `a slot's ${what} reads ${n} rows, not every order and reservation (${2 * ORDERS})`);
  }
  console.log(`  ✓ slot places: ${slotHeld} / ${weekRead} rows (a scan would be ${2 * ORDERS})`);
  // ── Invoices (ADR 0036): one per order, all archived but the last two ──
  await raw
    .prepare(
      `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${ORDERS})
       INSERT INTO invoices (kind, series, seq, number, order_id, issued_at, issue_date, currency, total_cents, net_cents, vat_cents, document, digest, archived_at)
       SELECT 'invoice', 'F-2026', i, printf('F-2026-%06d', i), i, '2026-11-08T10:00:00.000Z', '2026-11-08', 'eur', 1000, 833, 167, '{}', 'x',
              CASE WHEN i > ${ORDERS - 2} THEN NULL ELSE datetime('now') END
         FROM n`,
    )
    .run();
  await listOrderDocuments(db, ORDERS / 2);
  const orderDocuments = take();
  await orderInvoiceAttachment(db, ORDERS / 2);
  const attachment = take();
  await getOrderDocument(db, ORDERS / 2, `F-2026-${String(ORDERS / 2).padStart(6, '0')}`);
  const byOrder = take();
  assert.ok(await getDocumentByNumber(db, 'F-2026-000007'));
  const byNumber = take();
  const nothingStored = { put: async () => {}, get: async () => null, delete: async () => {} };
  await archivePendingInvoices(db, nothingStored);
  const sweep = take();
  for (const [what, n] of [['order’s documents', orderDocuments], ['attachment', attachment], ['order and number', byOrder], ['number', byNumber], ['archive sweep', sweep]]) {
    assert.ok(n < 20, `the ${what} lookup reads ${n} rows, not every invoice (${ORDERS})`);
  }
  const firstPage = await listDocumentsPage(db, null, 50);
  const listedFirst = take();
  await listDocumentsPage(db, firstPage[49].id, 50);
  const listedNext = take();
  assert.equal(firstPage.length, 51);
  assert.ok(listedFirst < 200 && listedNext < 200, `a page of Admin → Factures reads ${listedFirst} / ${listedNext} rows, not ${ORDERS}`);
  console.log(`  ✓ invoices: ${orderDocuments} / ${attachment} / ${byOrder} / ${byNumber} / ${sweep} rows, a page ${listedFirst} / ${listedNext} (a scan would be ${ORDERS})`);

  // ── A catalogue import matching variants by SKU ──
  const csv = [
    'sku;product;name;slug;description;variant_group;variant;price;stock;weight_grams;requires_shipping;active;categories;images',
    'NV-S;NV;Produit importé;;Une description.;Taille;S;20,00;3;100;oui;oui;;',
    'NV-M;NV;;;;;M;20,00;3;100;;;;',
    'NV-L;NV;;;;;L;20,00;3;100;;;;',
  ].join('\n');
  const built = buildCatalogue(parseCsvRecords(`${csv}\n`), { currency: 'EUR' });
  assert.deepEqual(built.issues, []);
  const desired = resolveCatalogueImages(built.products, { root: process.cwd() }).products;
  const empty = { products: [], variants: [], categories: [], productCategories: [], productImages: [], media: [] };
  const plan = planImport(desired, empty, { currency: 'EUR' });
  assert.deepEqual(plan.refusals, []);
  await db.batch(plan.statements.map((sql) => db.prepare(sql)));
  const imported = take();
  assert.equal(await raw.prepare("SELECT COUNT(*) AS n FROM product_variants WHERE sku LIKE 'NV-%'").first('n'), 3);
  assert.ok(imported < VARIANTS, `importing three variants reads ${imported} rows, not every variant per variant`);
  console.log(`  ✓ import: ${imported} rows for three variants (was ${3 * VARIANTS} and more)`);

  console.log('history-reads integration: all assertions passed');
} finally {
  await mf.dispose();
}
