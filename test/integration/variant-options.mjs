/**
 * Variants on two axes (ADR 0041, ticket #314), on a real D1.
 *
 * The rules are a unit (features/products/options.ts). What only the
 * database shows: that migration 0077 turns each product's variant group into
 * its first axis and each label into its value, without loss, so a product
 * with one axis reads as it did; that the data layer keeps the composed label,
 * the axes and `variant_label` in step, for this core and for an older one
 * rolled back to; and that naming an axis moves the product's date. Then the
 * editor's form (lot 2): the generator, a duplicate refused with nothing
 * written, a sold variant deactivated rather than deleted and brought back
 * as itself, a value taken off, a photo shared along an axis, and a form
 * opened before the second axis that keeps it.
 *
 * Run: node --experimental-strip-types test/integration/variant-options.mjs
 */
import assert from 'node:assert/strict';
import { Miniflare } from 'miniflare';
import { applyMigrations } from '../helpers/d1-schema.mjs';
import {
  applyVariantForm,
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
  // ── The editor's form (lot 2) ──
  const robe = await product('robe', null);
  const rows = async (all = false) =>
    (await listVariants(db, robe, all)).map((v) => [v.label, v.price_cents, v.stock, v.active]);
  // The form as the editor posts it: every row emits every field, a blank row last.
  const editor = ({ first = 'Taille', second = 'Couleur', fields = {}, row = () => ({}) } = {}) => async () => {
    const form = new FormData();
    form.set('variant_group_label', first);
    if (second !== undefined) form.set('variant_group2_label', second);
    for (const v of [...(await listVariants(db, robe)), null]) {
      const patch = v ? row(v) : {};
      form.append('v_id', v ? String(v.id) : '');
      form.append('v_label', patch.option1 ?? (v ? v.option1 ?? v.label : ''));
      if (second !== undefined) form.append('v_option2', patch.option2 ?? v?.option2 ?? '');
      form.append('v_price', v ? String(v.price_cents / 100) : '24');
      form.append('v_stock', v ? String(v.stock) : '0');
      form.append('v_stock_seen', v ? String(v.stock) : '');
      form.append('v_sku', v?.sku ?? '');
      form.append('v_image', String(patch.image ?? v?.image_id ?? ''));
      form.append('v_image_scope', patch.scope ?? '');
      for (const name of ['v_weight', 'v_net_quantity', 'v_net_unit']) form.append(name, '');
      if (patch.remove) form.append('v_remove', String(v.id));
    }
    for (const [name, value] of Object.entries(fields)) {
      for (const one of [value].flat()) form.append(name, one);
    }
    return applyVariantForm(db, robe, form, 'eur');
  };
  const save = async (options) => (await editor(options))();

  await check('the generator adds every combination at the product’s price and stock', async () => {
    await db.prepare('UPDATE products SET stock = 5 WHERE id = ?').bind(robe).run();
    const result = await save({ fields: { gen_values1: 'S, M', gen_values2: 'Bleu, Rouge' } });
    assert.equal(result.error, undefined);
    assert.deepEqual(await rows(), [
      ['S · Bleu', 2400, 5, 1],
      ['S · Rouge', 2400, 5, 1],
      ['M · Bleu', 2400, 5, 1],
      ['M · Rouge', 2400, 5, 1],
    ]);
    const { n } = await db
      .prepare('SELECT COUNT(*) AS n FROM price_history WHERE product_id = ? AND variant_id IS NOT NULL')
      .bind(robe)
      .first();
    assert.equal(n, 4, 'each combination starts its price history');
    // Run again, nothing is missing: nothing is added.
    await save({ fields: { gen_values1: 'S, M', gen_values2: 'Bleu' } });
    assert.equal((await rows()).length, 4);
  });

  await check('two rows with the same values are refused, nothing written', async () => {
    const before = await rows();
    const result = await save({
      first: 'Pointure',
      row: (v) => (v.label === 'S · Rouge' ? { option2: 'bleu' } : {}),
    });
    assert.match(result.error ?? '', /S · Bleu/);
    assert.deepEqual(await rows(), before);
    assert.equal((await listProductOptions(db, robe))[0].name, 'Taille');
  });

  await check('the generator wants its axis named, and a product holds 120 variants', async () => {
    const jupe = await product('jupe', null);
    const form = new FormData();
    for (const [name, value] of Object.entries({ variant_group_label: 'Taille', variant_group2_label: '', gen_values1: 'L', gen_values2: 'Vert' })) {
      form.set(name, value);
    }
    assert.match((await applyVariantForm(db, jupe, form, 'eur')).error ?? '', /second choix/);
    assert.deepEqual(await listVariants(db, jupe), []);
    const many = Array.from({ length: 30 }, (_, i) => `T${i}`).join(', ');
    assert.match((await save({ fields: { gen_values1: many, gen_values2: 'A, B, C, D, E' } })).error ?? '', /120/);
    assert.equal((await rows()).length, 4);
  });

  await check('dropping the second axis is refused where two values would become one', async () => {
    assert.match((await save({ second: '' })).error ?? '', /« S »/);
    assert.equal((await listProductOptions(db, robe)).length, 2);
  });

  await check('a sold variant removed is deactivated, an unsold one deleted', async () => {
    const [sBleu] = await listVariants(db, robe);
    const orderId = (
      await db
        .prepare(
          `INSERT INTO orders (public_id, email, amount_total_cents, currency, status, payment_method)
           VALUES ('ord_robe0000001', 'acheteuse@exemple.fr', 2400, 'eur', 'paid', 'stripe') RETURNING id`,
        )
        .first()
    ).id;
    await db
      .prepare('INSERT INTO order_items (order_id, product_id, variant_id, name, price_cents, quantity) VALUES (?, ?, ?, ?, 2400, 1)')
      .bind(orderId, robe, sBleu.id, 'robe — S · Bleu')
      .run();
    await save({ row: (v) => (v.option1 === 'S' ? { remove: true } : {}) });
    assert.deepEqual(await rows(true), [
      ['S · Bleu', 2400, 5, 0],
      ['M · Bleu', 2400, 5, 1],
      ['M · Rouge', 2400, 5, 1],
    ]);
  });

  await check('a removed combination added again comes back as itself', async () => {
    const asleep = (await listVariants(db, robe, true)).find((v) => v.label === 'S · Bleu');
    await save({ fields: { gen_values1: 'S', gen_values2: 'Bleu' } });
    const back = (await listVariants(db, robe)).find((v) => v.label === 'S · Bleu');
    assert.equal(back?.id, asleep.id);
    assert.equal(back?.active, 1);
    // Taken off again, then typed in by hand on the blank row.
    await save({ row: (v) => (v.id === asleep.id ? { remove: true } : {}) });
    assert.equal((await listVariants(db, robe, true)).find((v) => v.id === asleep.id)?.active, 0);
    const blank = new FormData();
    blank.set('variant_group_label', 'Taille');
    blank.set('variant_group2_label', 'Couleur');
    for (const [name, value] of Object.entries({
      v_id: '', v_label: 'S', v_option2: 'Bleu', v_price: '26', v_stock: '2', v_stock_seen: '', v_sku: '', v_image: '',
      v_image_scope: '', v_weight: '', v_net_quantity: '', v_net_unit: '',
    })) blank.append(name, value);
    assert.equal((await applyVariantForm(db, robe, blank, 'eur')).error, undefined);
    const again = (await listVariants(db, robe)).find((v) => v.label === 'S · Bleu');
    assert.equal(again?.id, asleep.id);
    assert.equal(again?.price_cents, 2600);
  });

  await check('a value taken off takes its variants with it', async () => {
    await save({ fields: { remove_value2: 'Rouge' } });
    assert.deepEqual(
      (await rows()).map(([label]) => label),
      ['S · Bleu', 'M · Bleu'],
    );
  });

  await check('a photo shared along an axis reaches every variant with that value', async () => {
    await save({ fields: { gen_values1: 'S, M', gen_values2: 'Bleu, Rouge' } });
    await db
      .prepare("INSERT INTO product_images (product_id, image_key, position, public_id) VALUES (?, 'products/robe-bleue.jpg', 0, 'pimg_robe0000001')")
      .bind(robe)
      .run();
    const image = (await db.prepare("SELECT id FROM product_images WHERE public_id = 'pimg_robe0000001'").first()).id;
    await save({ row: (v) => (v.label === 'M · Bleu' ? { image, scope: '2' } : {}) });
    const photos = Object.fromEntries((await listVariants(db, robe)).map((v) => [v.label, v.image_id]));
    assert.deepEqual(photos, { 'S · Bleu': image, 'M · Bleu': image, 'S · Rouge': null, 'M · Rouge': null });
  });

  await check('a form opened before the second axis keeps it and its values', async () => {
    await save({ second: undefined });
    assert.equal((await listProductOptions(db, robe)).length, 2);
    assert.equal((await rows()).length, 4);
    assert.ok((await listVariants(db, robe)).every((v) => v.option2 !== null));
  });

  await check('naming no second axis drops the second values', async () => {
    await save({ second: '', row: (v) => (v.option2 === 'Rouge' ? { remove: true } : {}) });
    assert.deepEqual(
      (await listVariants(db, robe)).map((v) => [v.label, v.option2]),
      [
        ['S', null],
        ['M', null],
      ],
    );
  });
} finally {
  await mf.dispose();
}

if (failures > 0) {
  console.error(`\n${failures} variant-options check(s) failed`);
  process.exit(1);
}
console.log('\nvariant-options: all checks passed');
