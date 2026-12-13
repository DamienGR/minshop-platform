/**
 * Variants on two axes (ADR 0041, ticket #314), on a real D1.
 *
 * The rules are a unit (features/products/options.ts). What only the
 * database shows: that migration 0077 turns each product's variant group into
 * its first axis and each label into its value, without loss, so a product
 * with one axis reads as it did; that the data layer keeps the composed label,
 * the axes and `variant_label` in step, for this core and for an older one
 * rolled back to; and that naming an axis moves the product's date.
 *
 * Run: node --experimental-strip-types test/integration/variant-options.mjs
 */
import assert from 'node:assert/strict';
import { Miniflare } from 'miniflare';
import { applyMigrations } from '../helpers/d1-schema.mjs';
import {
  createVariant,
  listProductOptions,
  listVariants,
  optionNames,
  setProductOptions,
  setVariantLabel,
  updateVariant,
} from '../../src/features/products/variants.ts';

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
  } catch (err) {
    failures++;
    console.error(`  ✗ ${name}\n    ${err.message}`);
  }
};

try {
  const db = await mf.getD1Database('DB');
  await applyMigrations(db, { before: '0077' });

  // What a shop holds before the migration: a group with its name, a group
  // without one, a product without variants.
  const product = async (slug, variantLabel) => {
    await db
      .prepare(
        `INSERT INTO products (name, slug, description, price_cents, currency, stock, active, variant_label)
         VALUES (?, ?, '', 2400, 'eur', 0, 1, ?)`,
      )
      .bind(slug, slug, variantLabel)
      .run();
    return (await db.prepare('SELECT id FROM products WHERE slug = ?').bind(slug).first()).id;
  };
  const tee = await product('t-shirt', 'Taille');
  const soap = await product('savon', null);
  const plain = await product('carte', null);
  const variant = (productId, label, position) =>
    db
      .prepare('INSERT INTO product_variants (product_id, label, price_cents, stock, position) VALUES (?, ?, 2400, 3, ?)')
      .bind(productId, label, position)
      .run();
  await variant(tee, 'S', 0);
  await variant(tee, 'M', 1);
  await variant(soap, 'Lavande', 0);

  await applyMigrations(db, { from: '0077' });

  await check('a variant group becomes the first axis, each label its value', async () => {
    assert.deepEqual(await listProductOptions(db, tee), [{ product_id: tee, position: 1, name: 'Taille' }]);
    const rows = await listVariants(db, tee);
    assert.deepEqual(
      rows.map((v) => [v.label, v.option1, v.option2]),
      [
        ['S', 'S', null],
        ['M', 'M', null],
      ],
    );
  });

  await check('a group without a name keeps its values and no axis name, as before', async () => {
    assert.deepEqual(await listProductOptions(db, soap), []);
    assert.equal((await listVariants(db, soap))[0].option1, 'Lavande');
    assert.deepEqual(optionNames([], null), { first: null, second: null });
    assert.deepEqual(await listProductOptions(db, plain), []);
  });

  await check('a second axis is named beside the first, and variant_label keeps the first', async () => {
    await setProductOptions(db, tee, { first: 'Taille', second: 'Couleur' });
    assert.deepEqual(
      (await listProductOptions(db, tee)).map((o) => [o.position, o.name]),
      [
        [1, 'Taille'],
        [2, 'Couleur'],
      ],
    );
    const { variant_label } = await db.prepare('SELECT variant_label FROM products WHERE id = ?').bind(tee).first();
    assert.equal(variant_label, 'Taille');
  });

  await check('a combination is written with its values and the label composed of them', async () => {
    await createVariant(db, tee, { option1: 'M', option2: 'Bleu', price_cents: 2600, stock: 4, sku: 'TEE-M-BLEU' });
    const [s] = await listVariants(db, tee);
    await updateVariant(db, s.id, { option1: 'S', option2: 'Bleu', price_cents: 2400, stock: null, sku: null });
    const rows = await listVariants(db, tee);
    assert.deepEqual(
      rows.map((v) => [v.label, v.option1, v.option2]),
      [
        ['S · Bleu', 'S', 'Bleu'],
        ['M', 'M', null],
        ['M · Bleu', 'M', 'Bleu'],
      ],
    );
  });

  await check('a caller that knows one axis writes the first value, as the phone does', async () => {
    await setVariantLabel(db, soap, 'Parfum');
    await createVariant(db, soap, { label: 'Rose', price_cents: 900, stock: 2, sku: null });
    assert.deepEqual(await listProductOptions(db, soap), [{ product_id: soap, position: 1, name: 'Parfum' }]);
    assert.deepEqual(
      (await listVariants(db, soap)).map((v) => [v.label, v.option1, v.option2]),
      [
        ['Lavande', 'Lavande', null],
        ['Rose', 'Rose', null],
      ],
    );
  });

  await check('a row an older core wrote reads its label and variant_label', async () => {
    // Rolled back to v0.20, a shop renames the group and adds a variant.
    await db.prepare("UPDATE products SET variant_label = 'Senteur' WHERE id = ?").bind(soap).run();
    await db.prepare("DELETE FROM product_options WHERE product_id = ?").bind(soap).run();
    await db
      .prepare("INSERT INTO product_variants (product_id, label, price_cents, stock, position) VALUES (?, 'Ambre', 900, 1, 9)")
      .bind(soap)
      .run();
    const { variant_label } = await db.prepare('SELECT variant_label FROM products WHERE id = ?').bind(soap).first();
    assert.deepEqual(optionNames(await listProductOptions(db, soap), variant_label), { first: 'Senteur', second: null });
    const ambre = (await listVariants(db, soap)).at(-1);
    assert.equal(ambre.option1, null);
    assert.equal(ambre.label, 'Ambre');
  });

  await check('clearing the first axis clears both', async () => {
    await setProductOptions(db, tee, { first: null, second: 'Couleur' });
    assert.deepEqual(await listProductOptions(db, tee), []);
    const { variant_label } = await db.prepare('SELECT variant_label FROM products WHERE id = ?').bind(tee).first();
    assert.equal(variant_label, null);
  });

  await check('naming, renaming or removing an axis moves the product’s date', async () => {
    const stamp = async () => (await db.prepare('SELECT updated_at FROM products WHERE id = ?').bind(plain).first()).updated_at;
    const age = () => db.prepare("UPDATE products SET updated_at = '2020-01-01 00:00:00' WHERE id = ?").bind(plain).run();
    for (const step of [
      () => setProductOptions(db, plain, { first: 'Contenance', second: null }),
      () => setProductOptions(db, plain, { first: 'Format', second: null }),
      () => setProductOptions(db, plain, { first: null, second: null }),
    ]) {
      await age();
      await step();
      assert.notEqual(await stamp(), '2020-01-01 00:00:00');
    }
  });
} finally {
  await mf.dispose();
}

if (failures > 0) {
  console.error(`\n${failures} variant-options check(s) failed`);
  process.exit(1);
}
console.log('\nvariant-options: all checks passed');
