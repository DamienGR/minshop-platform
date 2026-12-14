import assert from 'node:assert/strict';
import { Miniflare } from 'miniflare';
import { applyMigrations } from '../helpers/d1-schema.mjs';

/**
 * The date a product's or a category's page last changed (ticket #277,
 * migration 0067), against a real D1 with every migration applied.
 *
 * `sitemap.test.ts` pins how the sitemap reads the dates; this suite pins who
 * writes them: the triggers for an UPDATE or a DELETE that changes what a page
 * shows, and nothing for one that rewrites a value with itself, or for a stock
 * movement that leaves the page « en stock »; the code for an INSERT. And that
 * a restore, which puts rows back by INSERT, stamps nothing: its proof compares
 * each table with the archive (docs/agents/backup.md).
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

  const { createProduct, updateProduct, getProduct, addProductImage } = await import('../../src/features/products/db.ts');
  const { createVariant, updateVariant, deleteVariant } = await import('../../src/features/products/variants.ts');
  const { createCategory, updateCategory, getCategory, setProductCategories, saveProductOrder } = await import(
    '../../src/features/categories/db.ts'
  );

  const input = (fields = {}) => ({
    name: 'Sac banane',
    slug: 'sac-banane',
    sku: 'SB',
    description: 'Un sac.',
    price_cents: 4500,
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
  const category = (fields = {}) => ({
    name: 'Sacs',
    slug: 'sacs',
    parent_id: null,
    description: null,
    seo_title: null,
    seo_description: null,
    page_text: null,
    hidden: false,
    ...fields,
  });

  // A date is to the second: each check clears it first, then asks whether
  // the write under test set it again. Clearing it touches no trigger.
  const productId = await createProduct(db, input());
  const categoryId = await createCategory(db, category());
  const clear = () =>
    db.batch([
      db.prepare('UPDATE products SET updated_at = NULL'),
      db.prepare('UPDATE categories SET updated_at = NULL'),
    ]);
  const productDate = async () => (await getProduct(db, productId)).updated_at;
  const categoryDate = async () => (await getCategory(db, categoryId)).updated_at;
  const moves = async (write) => {
    await clear();
    await write();
    return { product: (await productDate()) !== null, category: (await categoryDate()) !== null };
  };

  console.log('Date de dernière modification (ticket #277)');

  await check('a product and a category have one from their creation', async () => {
    const id = await createProduct(db, input({ slug: 'autre', sku: 'AU' }));
    assert.match((await getProduct(db, id)).updated_at, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
    const cid = await createCategory(db, category({ slug: 'autres' }));
    assert.ok((await getCategory(db, cid)).updated_at);
  });

  await check('a save that changes nothing a visitor sees moves nothing', async () => {
    assert.deepEqual(await moves(() => updateProduct(db, productId, input())), { product: false, category: false });
    assert.deepEqual(await moves(() => updateCategory(db, categoryId, category())), { product: false, category: false });
  });

  await check('a change of text, price or photo moves the product’s date', async () => {
    // The technical sheet too (migration 0071, ticket #309), and the net
    // quantity the price per kilo is drawn from (migration 0072, ticket #310).
    for (const change of [
      { description: 'Un sac porté.' },
      { price_cents: 3900 },
      { image_key: 'products/a.webp' },
      { seo_title: 'Sac' },
      { fields: '{"dimensions":"32 cm"}' },
      { net_quantity: 190, net_unit: 'g' },
    ]) {
      assert.equal((await moves(() => updateProduct(db, productId, input(change)))).product, true, JSON.stringify(change));
    }
  });

  await check('stock moves it only between « en stock » and « épuisé »', async () => {
    const stock = (n) => db.prepare('UPDATE products SET stock = ? WHERE id = ?').bind(n, productId).run();
    await stock(5);
    assert.equal((await moves(() => stock(3))).product, false, '5 → 3');
    assert.equal((await moves(() => stock(0))).product, true, '3 → 0');
    assert.equal((await moves(() => stock(0))).product, false, '0 → 0');
    assert.equal((await moves(() => stock(2))).product, true, '0 → 2');
  });

  await check('a variant added, edited, sold out or removed moves its product’s date', async () => {
    assert.equal((await moves(() => createVariant(db, productId, { label: 'Papillons', price_cents: 3000, stock: 1, sku: 'SB-P' }))).product, true, 'added');
    const { id } = await db.prepare("SELECT id FROM product_variants WHERE sku = 'SB-P'").first();
    const variant = (fields = {}) => ({ label: 'Papillons', price_cents: 3000, stock: 1, sku: 'SB-P', ...fields });
    assert.equal((await moves(() => updateVariant(db, id, variant()))).product, false, 'same values');
    assert.equal((await moves(() => updateVariant(db, id, variant({ price_cents: 3300 })))).product, true, 'price');
    assert.equal((await moves(() => updateVariant(db, id, variant({ price_cents: 3300, stock: 0 })))).product, true, 'sold out');
    const net = { price_cents: 3300, stock: 0, net_quantity: 350, net_unit: 'g' };
    assert.equal((await moves(() => updateVariant(db, id, variant(net)))).product, true, 'net quantity');
    assert.equal((await moves(() => updateVariant(db, id, variant(net)))).product, false, 'same net quantity');
    assert.equal((await moves(() => deleteVariant(db, id))).product, true, 'removed');
  });

  await check('the search index stays whole when a write moves the date (migration 0003)', async () => {
    // The date's own UPDATE runs inside the one that changed the name. Plain
    // SQLite refused such a rename (catalog.test.mjs holds that case); here,
    // the same writes through D1 leave an index that finds the new name.
    await updateProduct(db, productId, input({ name: 'Banane brodée', description: 'Un sac brodé.' }));
    await db.prepare('UPDATE products SET stock = 0 WHERE id = ?').bind(productId).run();
    await db.prepare('UPDATE products SET stock = 5 WHERE id = ?').bind(productId).run();
    await db.prepare("INSERT INTO products_fts(products_fts) VALUES ('integrity-check')").run();
    const match = async (q) =>
      (await db.prepare('SELECT rowid FROM products_fts WHERE products_fts MATCH ?').bind(q).all()).results.length;
    assert.equal(await match('brodée'), 1, 'new name');
    assert.equal(await match('porté'), 0, 'old description');
    await updateProduct(db, productId, input());
    await db.prepare("INSERT INTO products_fts(products_fts) VALUES ('integrity-check')").run();
  });

  await check('a photo added to the gallery moves it', async () => {
    assert.equal((await moves(() => addProductImage(db, productId, 'products/b.webp'))).product, true);
  });

  await check('a category link moves both pages when it changes, and neither when it does not', async () => {
    assert.deepEqual(await moves(() => setProductCategories(db, productId, [categoryId])), { product: true, category: true });
    assert.deepEqual(await moves(() => setProductCategories(db, productId, [categoryId])), { product: false, category: false });
    assert.deepEqual(await moves(() => setProductCategories(db, productId, [])), { product: true, category: true });
    await setProductCategories(db, productId, [categoryId]);
  });

  await check('a category’s own text and its order of products move its date', async () => {
    assert.equal((await moves(() => updateCategory(db, categoryId, category({ page_text: '## Nos sacs' })))).category, true, 'page text');
    assert.equal((await moves(() => saveProductOrder(db, categoryId, [productId]))).category, true, 'order');
  });

  await check('a restore puts the rows back as they were, dates included', async () => {
    // What `shopctl restore` does: deletes, children first, then INSERTs,
    // parents first (shopctl/src/backup/dump.mjs).
    await db.prepare("UPDATE products SET updated_at = '2026-01-02 03:04:05' WHERE id = ?").bind(productId).run();
    await db.prepare("UPDATE categories SET updated_at = '2026-01-02 03:04:05' WHERE id = ?").bind(categoryId).run();
    const tables = ['categories', 'products', 'product_variants', 'product_images', 'product_categories', 'category_product_positions'];
    const saved = {};
    for (const table of tables) saved[table] = (await db.prepare(`SELECT * FROM ${table}`).all()).results;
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
      assert.deepEqual((await db.prepare(`SELECT * FROM ${table}`).all()).results, saved[table], table);
    }
  });
} finally {
  await mf.dispose();
}

if (failures > 0) {
  console.error(`\n${failures} lastmod check(s) failed`);
  process.exit(1);
}
console.log('\nlastmod: all checks passed');
