import assert from 'node:assert/strict';
import { Miniflare } from 'miniflare';
import { applyMigrations } from '../helpers/d1-schema.mjs';
import { setWorkersEnv } from '../helpers/workers-env.mjs';

/**
 * A reduction and the history its struck price is read from (ticket #316,
 * migration 0075), against a real D1 with every migration applied.
 *
 * `sale.test.ts` pins the rule on a history given by hand; this suite pins who
 * writes the history (the writers for an INSERT, the triggers for a change),
 * the ticket's case read back through the storefront's own column, the price
 * the cart charges, and that a restore puts the history back as it was.
 *
 * Run with the workers loader: the modules import their siblings without an
 * extension, as the Worker bundle does.
 */

const mf = new Miniflare({
  modules: true,
  script: 'export default { fetch() { return new Response("ok") } }',
  compatibilityDate: '2026-07-20',
  d1Databases: ['DB'],
});

let failures = 0;
const check = async (name, fn) => {
  try {
    await fn();
    console.log(`  ✓ ${name}`);
  } catch (error) {
    failures++;
    console.error(`  ✗ ${name}\n    ${error.stack ?? error.message}`);
  }
};

try {
  const db = await mf.getD1Database('DB');
  await applyMigrations(db);
  setWorkersEnv({ DB: db });

  const { createProduct, updateProduct, getProduct } = await import('../../src/features/products/db.ts');
  const { createVariant, updateVariant, deleteVariant } = await import('../../src/features/products/variants.ts');
  const { saveProductSale, readPriceHistory } = await import('../../src/features/products/saleDb.ts');
  const { parsePriceHistory, soldPrice, shiftDay } = await import('../../src/features/products/sale.ts');
  const { calendarDate } = await import('../../src/features/i18n/format.ts');
  const { resolveCart } = await import('../../src/features/cart/cart.ts');

  const input = (fields = {}) => ({
    name: 'Confiture de figues',
    slug: 'confiture-de-figues',
    sku: 'CF',
    description: null,
    price_cents: 4000,
    currency: 'eur',
    image_key: null,
    stock: 5,
    active: 1,
    weight_grams: 300,
    requires_shipping: 1,
    gift_card: 0,
    tags: null,
    seo_title: null,
    seo_description: null,
    fields: null,
    net_quantity: null,
    net_unit: null,
    ...fields,
  });
  const history = async (productId) =>
    (await db.prepare('SELECT variant_id, price_cents FROM price_history WHERE product_id = ? ORDER BY id').bind(productId).all())
      .results;
  const sales = async (productId) =>
    (await db.prepare('SELECT percent, starts_on, ends_on FROM sale_history WHERE product_id = ? ORDER BY id').bind(productId).all())
      .results;

  console.log('Prix barré et historique des prix (ticket #316)');

  const productId = await createProduct(db, input());

  await check('a product created starts its history, a price changed adds to it, a save without change does not', async () => {
    assert.deepEqual(await history(productId), [{ variant_id: null, price_cents: 4000 }]);
    await updateProduct(db, productId, input());
    assert.equal((await history(productId)).length, 1, 'same price');
    await updateProduct(db, productId, input({ price_cents: 3500 }));
    assert.deepEqual((await history(productId)).at(-1), { variant_id: null, price_cents: 3500 });
  });

  await check('a variant does the same, and takes its history with it when removed', async () => {
    await createVariant(db, productId, { label: '500 g', price_cents: 6000, stock: 3, sku: 'CF-500' });
    const { id } = await db.prepare("SELECT id FROM product_variants WHERE sku = 'CF-500'").first();
    await updateVariant(db, id, { label: '500 g', price_cents: 6000, stock: 3, sku: 'CF-500' });
    await updateVariant(db, id, { label: '500 g', price_cents: 5500, stock: 3, sku: 'CF-500' });
    assert.deepEqual(
      (await history(productId)).filter((row) => row.variant_id === id).map((row) => row.price_cents),
      [6000, 5500],
    );
    await deleteVariant(db, id);
    assert.equal((await history(productId)).filter((row) => row.variant_id === id).length, 0);
  });

  await check('a reduction replaced after its first day is kept, one still to come is not', async () => {
    const today = calendarDate(new Date(), 'UTC');
    await saveProductSale(db, productId, { sale_percent: 10, sale_starts_on: shiftDay(today, 5), sale_ends_on: null });
    await saveProductSale(db, productId, { sale_percent: 15, sale_starts_on: shiftDay(today, 6), sale_ends_on: null });
    assert.deepEqual(await sales(productId), [], 'never practised');
    await saveProductSale(db, productId, { sale_percent: 15, sale_starts_on: shiftDay(today, -3), sale_ends_on: null });
    await saveProductSale(db, productId, { sale_percent: 20, sale_starts_on: shiftDay(today, -3), sale_ends_on: null });
    // Counted to tomorrow: the trigger knows the UTC day, not the shop's.
    assert.deepEqual(await sales(productId), [{ percent: 15, starts_on: shiftDay(today, -3), ends_on: shiftDay(today, 1) }]);
    // Saving the same reduction again writes nothing.
    await saveProductSale(db, productId, { sale_percent: 20, sale_starts_on: shiftDay(today, -3), sale_ends_on: null });
    assert.equal((await sales(productId)).length, 1);
  });

  await check('a reduction moves the page’s date for the sitemap', async () => {
    await db.prepare('UPDATE products SET updated_at = NULL WHERE id = ?').bind(productId).run();
    const product = await getProduct(db, productId);
    await saveProductSale(db, productId, { sale_percent: product.sale_percent, sale_starts_on: product.sale_starts_on, sale_ends_on: null });
    assert.equal((await getProduct(db, productId)).updated_at, null, 'same reduction');
    await saveProductSale(db, productId, { sale_percent: null, sale_starts_on: null, sale_ends_on: null });
    assert.ok((await getProduct(db, productId)).updated_at);
  });

  await check('the ticket’s case: 40 € then 35 € for ten days, −20 % is announced on 35 €, never on 40 €', async () => {
    const id = await createProduct(db, input({ slug: 'figues-2', sku: 'CF2' }));
    const today = calendarDate(new Date(), 'UTC');
    await db.prepare('UPDATE price_history SET since = ? WHERE product_id = ?').bind(`${shiftDay(today, -60)} 09:00:00`, id).run();
    await updateProduct(db, id, input({ slug: 'figues-2', sku: 'CF2', price_cents: 3500 }));
    await db
      .prepare('UPDATE price_history SET since = ? WHERE product_id = ? AND price_cents = 3500')
      .bind(`${shiftDay(today, -10)} 09:00:00`, id)
      .run();
    await saveProductSale(db, id, { sale_percent: 20, sale_starts_on: today, sale_ends_on: null });

    const product = await getProduct(db, id);
    const raw = await readPriceHistory(db, id);
    assert.ok(raw, 'the column reads a history while the reduction is in force');
    const sold = soldPrice(product, product.price_cents, null, parsePriceHistory(raw), { today, timeZone: 'UTC' });
    assert.deepEqual(sold, { cents: 2800, announcement: { compareAtCents: 3500, discountPercent: 20 } });
  });

  await check('the cart charges the reduced price, and the regular one once it has ended', async () => {
    const id = await createProduct(db, input({ slug: 'figues-3', sku: 'CF3' }));
    const { public_id: publicId } = await getProduct(db, id);
    const today = calendarDate(new Date(), 'UTC');
    await saveProductSale(db, id, { sale_percent: 25, sale_starts_on: today, sale_ends_on: today });
    assert.equal((await resolveCart(db, { [publicId]: 2 }, today)).subtotalCents, 6000);
    assert.equal((await resolveCart(db, { [publicId]: 2 }, shiftDay(today, 1))).subtotalCents, 8000);
    assert.equal((await resolveCart(db, { [publicId]: 2 }, shiftDay(today, -1))).subtotalCents, 8000);
  });

  await check('a restore puts the history back as it was, adding nothing', async () => {
    // What `shopctl restore` does: deletes, children first, then INSERTs in
    // the schema's order (shopctl/src/backup/schema.mjs).
    const tables = ['price_history', 'products', 'product_variants', 'sale_history'];
    const saved = {};
    for (const table of tables) saved[table] = (await db.prepare(`SELECT * FROM ${table} ORDER BY id`).all()).results;
    for (const table of [...tables].reverse()) await db.prepare(`DELETE FROM ${table}`).run();
    for (const table of tables) {
      for (const row of saved[table]) {
        const columns = Object.keys(row);
        await db
          .prepare(`INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`)
          .bind(...columns.map((column) => row[column]))
          .run();
      }
    }
    for (const table of tables) {
      assert.deepEqual((await db.prepare(`SELECT * FROM ${table} ORDER BY id`).all()).results, saved[table], table);
    }
  });
} finally {
  await mf.dispose();
}

if (failures > 0) {
  console.error(`\n${failures} sale-prices check(s) failed`);
  process.exit(1);
}
console.log('\nsale-prices: all checks passed');
