import assert from 'node:assert/strict';
import { Miniflare } from 'miniflare';
import { applyMigrations } from '../helpers/d1-schema.mjs';

/** A day with no reduction in force on these rows (ticket #316). */
const SALE = { today: '2026-01-15', timeZone: 'Europe/Paris' };

/**
 * What the core hands a theme, read from a real D1 with every migration
 * applied (tickets #158, #159, #161, #164, #165, #313, #319 — the home of the first real
 * shop). The unit suites pin the builders; this one pins the SQL they are fed:
 * that a listing still returns its page once it carries its variants, that a
 * category's image and sub-categories arrive from the list already read, and
 * what those reads cost in `meta.rows_read`, the counter D1 bills.
 *
 * Run with the workers loader: the loaders import their siblings without an
 * extension, as the Worker bundle does.
 */

const mf = new Miniflare({
  modules: true,
  script: 'export default { fetch() { return new Response("ok") } }',
  compatibilityDate: '2026-07-20',
  // SPARE: a second database for the catalogues the main one cannot be at the
  // same time — empty, and entirely sold out.
  d1Databases: ['DB', 'SPARE'],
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

/** The same binding, counting what it reads (test/integration/history-reads.mjs)
 *  and the D1 calls that read it — a batch is one call, whatever it holds. */
function metered(db) {
  let read = 0;
  let calls = 0;
  const add = (result) => {
    read += result?.meta?.rows_read ?? 0;
    return result;
  };
  const call = (result) => {
    calls++;
    return add(result);
  };
  const statement = (inner) => ({
    inner,
    bind: (...args) => statement(inner.bind(...args)),
    all: async () => call(await inner.all()),
    run: async () => call(await inner.run()),
    raw: async (options) => {
      calls++;
      return inner.raw(options);
    },
    first: async (column) => {
      const { results } = call(await inner.all());
      const row = results?.[0] ?? null;
      return row && column !== undefined ? row[column] : row;
    },
  });
  return {
    binding: {
      prepare: (sql) => statement(db.prepare(sql)),
      batch: async (statements) => {
        calls++;
        return (await db.batch(statements.map((s) => s.inner))).map(add);
      },
    },
    take() {
      const n = read;
      read = 0;
      return n;
    },
    takeCalls() {
      const n = calls;
      calls = 0;
      return n;
    },
  };
}

const PRODUCTS = 500;

try {
  const raw = await mf.getD1Database('DB');
  await applyMigrations(raw);
  const { binding: db, take, takeCalls } = metered(raw);

  const { loadCatalogPage } = await import('../../src/features/storefront/catalog.ts');
  const { readCategoryRows, readProductPageRows, readCardVariants, readDocumentRows } = await import(
    '../../src/features/storefront/reads.ts'
  );
  const { buildProductCard } = await import('../../src/features/storefront/productCard.ts');
  const { getListedProductsByIds } = await import('../../src/features/products/db.ts');

  // 500 products, newest last; the even ones in category 2 (under 1), the odd
  // ones in 3. Product 500 has three fabrics, one sold out, one with its own
  // photo; every product has two variants, so a page has its share to read.
  const n = (sql) =>
    raw.prepare(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${PRODUCTS}) ${sql}`).run();
  await n(`INSERT INTO products (name, slug, price_cents, stock, active, public_id, created_at)
             SELECT 'Produit ' || i, 'produit-' || i, 1000 + i, i % 3, 1, printf('prod_t%09d', i),
                    datetime('2026-01-01', '+' || i || ' minutes') FROM n`);
  await raw.batch([
    raw.prepare(`INSERT INTO categories (id, name, slug, public_id, description, image_key)
                 VALUES (1, 'Partir', 'partir', 'cat_tpartir01', 'Pour les voyages.', 'media/partir.jpg'),
                        (2, 'Sacs à dos', 'sacs-a-dos', 'cat_tsacs0001', NULL, NULL),
                        (3, 'Accessoires', 'accessoires', 'cat_taccess01', NULL, NULL),
                        (4, 'Se laver', 'se-laver', 'cat_tlaver001', NULL, NULL)`),
    raw.prepare('UPDATE categories SET parent_id = 1 WHERE id IN (2, 3)'),
    raw.prepare('INSERT INTO media (image_key, original_name, public_id) VALUES (\'media/partir.jpg\', \'partir.jpg\', \'med_tpartir01\')'),
  ]);
  await n(`INSERT INTO product_categories (product_id, category_id) SELECT i, 2 + (i % 2) FROM n`);
  await n(`INSERT INTO product_variants (product_id, label, price_cents, stock, position, active, public_id)
             SELECT i, 'Standard', 1000 + i, 4, 0, 1, printf('var_ta%08d', i) FROM n WHERE i < ${PRODUCTS}`);
  await n(`INSERT INTO product_variants (product_id, label, price_cents, stock, position, active, public_id)
             SELECT i, 'Ancien', 1000 + i, 4, 1, 0, printf('var_tb%08d', i) FROM n WHERE i < ${PRODUCTS}`);
  await raw.batch([
    raw.prepare(`INSERT INTO product_images (id, product_id, image_key, position, alt, public_id)
                 VALUES (900, ${PRODUCTS}, 'media/wax.jpg', 1, 'Sac en wax', 'pimg_twax0001'),
                        (901, 1, 'media/autre.jpg', 0, NULL, 'pimg_tautre01')`),
    raw.prepare(`INSERT INTO product_variants (product_id, label, price_cents, stock, position, active, image_id, public_id)
                 VALUES (${PRODUCTS}, 'Lin', 2600, 0, 1, 1, NULL, 'var_tlin00001'),
                        (${PRODUCTS}, 'Coton', 2400, 3, 0, 1, 901, 'var_tcoton001'),
                        (${PRODUCTS}, 'Wax', 2400, 5, 2, 1, 900, 'var_twax00001')`),
    raw.prepare(`UPDATE products SET variant_label = 'Tissu', stock = 0 WHERE id = ${PRODUCTS}`),
  ]);
  take();

  const catalog = (searchParams = '') =>
    loadCatalogPage(db, {
      base: '/products',
      searchParams: new URLSearchParams(searchParams),
      responseHeaders: new Headers(),
      imageBaseUrl: '',
      delivery: undefined,
      currency: 'eur',
      sale: SALE,
      eyebrow: 'Boutique',
      heading: 'Tout',
    });

  console.log('\ncategories on the catalog model (ticket #158)');

  await check('the top level arrives with its image, its description and its sub-categories', async () => {
    const model = await catalog();
    assert.deepEqual(
      model.categories.map((c) => c.text),
      ['Partir', 'Se laver'],
    );
    const [partir, laver] = model.categories;
    assert.equal(partir.description, 'Pour les voyages.');
    assert.equal(partir.image?.src, '/images/media/partir.jpg');
    assert.deepEqual(partir.children, [
      { text: 'Accessoires', href: '/categories/accessoires' },
      { text: 'Sacs à dos', href: '/categories/sacs-a-dos' },
    ]);
    assert.equal(laver.image, null);
    assert.equal(laver.description, null);
  });

  console.log('\nvariants on the cards (ticket #161)');

  await check('the catalog page carries each card’s active variants, in order', async () => {
    const model = await catalog();
    assert.equal(model.products.length, 24);
    const [newest, next] = model.products;
    assert.equal(newest.name, `Produit ${PRODUCTS}`);
    assert.equal(newest.variantLabel, 'Tissu');
    assert.deepEqual(
      newest.variants.map((v) => [v.label, v.inStock, v.image?.src ?? null]),
      // Coton names ANOTHER product's image: the join refuses to borrow it.
      [
        ['Coton', true, null],
        ['Lin', false, null],
        ['Wax', true, '/images/media/wax.jpg'],
      ],
    );
    assert.equal(newest.variants[2].image?.alt, 'Sac en wax');
    // In stock through its variants although the row says 0; priced from 24 €.
    assert.equal(newest.inStock, true);
    assert.equal(newest.priceVaries, true);
    assert.equal(newest.formattedPrice, '24,00 €');
    // The inactive variant stays out.
    assert.deepEqual(next.variants.map((v) => v.label), ['Standard']);
  });

  await check('every sort keeps its order and its page once wrapped', async () => {
    for (const [query, first] of [
      ['', `Produit ${PRODUCTS}`],
      ['sort=newest&dir=asc', 'Produit 1'],
      ['sort=price&dir=asc', 'Produit 1'],
      ['sort=price&dir=desc', `Produit ${PRODUCTS}`],
      ['sort=name&dir=asc', 'Produit 1'],
    ]) {
      const model = await catalog(query);
      assert.equal(model.products[0].name, first, query);
      assert.equal(model.products.length, 24, query);
    }
    // Page 3 of the default sort is the 49th to 72nd newest.
    const third = await catalog('page=3');
    assert.equal(third.products[0].name, `Produit ${PRODUCTS - 48}`);
  });

  await check('a page past the end is clamped and still carries its variants', async () => {
    const model = await catalog('page=99');
    assert.equal(model.pagination.page, Math.ceil(PRODUCTS / 24));
    assert.ok(model.products.every((card) => card.variants.length === 1));
  });

  await check('the variants cost about their own rows, whatever the sort', async () => {
    // The same page read bare, by the statement the listing wraps. The
    // difference is the variants: an index probe and a row or two per card
    // (each product here has an active and an inactive one), never a second
    // scan of the table — which would be 500 rows more on the newest-first
    // page and 1 000 more on the price-sorted one.
    const { listProductsStatement } = await import('../../src/features/products/db.ts');
    const { catalogPageStatement } = await import('../../src/features/storefront/reads.ts');
    for (const order of ['created_at DESC, id DESC', 'price_cents ASC, id ASC']) {
      take();
      await listProductsStatement(db, 24, 0, order).all();
      const bare = take();
      await catalogPageStatement(db, { pageSize: 24, offset: 0, order }).all();
      const wrapped = take();
      assert.ok(wrapped - bare <= 24 * 5, `${order}: ${bare} rows bare, ${wrapped} with the variants`);
      console.log(`    (${order}: ${bare} rows bare, ${wrapped} with the variants)`);
    }
  });

  await check('a category page carries the variants through its recursive listing', async () => {
    const read = await readCategoryRows(db, 1, { pageSize: 24, offset: 0, order: 'created_at DESC, id DESC' });
    assert.equal(read.total, PRODUCTS);
    assert.equal(read.products.length, 24);
    assert.equal(read.products[0].name, `Produit ${PRODUCTS}`);
    const card = buildProductCard(read.products[0], { currency: 'eur', sale: SALE });
    assert.deepEqual(card.variants.map((v) => v.label), ['Coton', 'Lin', 'Wax']);
  });

  await check('related cards on a product page carry theirs', async () => {
    const rows = await readProductPageRows(db, 2, 8);
    assert.ok(rows.related.length > 0);
    const [first] = rows.related;
    assert.equal(first.name, `Produit ${PRODUCTS}`, 'newest related first');
    assert.equal(buildProductCard(first, { currency: 'eur', sale: SALE }).variants.length, 3);
  });

  await check('stored neighbours and search results get theirs in one read', async () => {
    const neighbours = await getListedProductsByIds(db, [PRODUCTS, 3]);
    assert.deepEqual(neighbours.map((p) => p.id), [PRODUCTS, 3], 'similarity order kept');
    assert.equal(buildProductCard(neighbours[0], { currency: 'eur', sale: SALE }).variants.length, 3);

    take();
    const byId = await readCardVariants(db, [PRODUCTS, 3, 3]);
    const spent = take();
    assert.equal(byId.size, 2);
    const listed = { ...(await raw.prepare(`SELECT * FROM products WHERE id = ${PRODUCTS}`).first()), ...byId.get(PRODUCTS) };
    assert.equal(buildProductCard(listed, { currency: 'eur', sale: SALE }).variants.length, 3);
    assert.ok(spent < 20, `two products' variants read ${spent} rows`);
    assert.equal((await readCardVariants(db, [])).size, 0);
  });

  console.log('\nthe product put forward (ticket #164)');

  const featured = async (featuredProductId) => {
    const model = await loadCatalogPage(db, {
      base: '/',
      searchParams: new URLSearchParams(),
      responseHeaders: new Headers(),
      imageBaseUrl: '',
      delivery: undefined,
      currency: 'eur',
      sale: SALE,
      eyebrow: 'Boutique',
      heading: 'Tout',
      featuredProductId,
    });
    return model.featured;
  };

  await check('the setting holds a row id, and nothing else reads as one', async () => {
    const { parseStoreSettings } = await import('../../src/features/settings/db.ts');
    const id = (value) => parseStoreSettings(value === undefined ? [] : [{ key: 'featured_product', value }]).featuredProductId;
    assert.equal(id('7'), 7);
    for (const value of [undefined, '', '0', '-3', '7.5', 'prod_k7m2qx8vn6']) assert.equal(id(value), null, String(value));
  });

  await check('the merchant’s choice wins, sold out or not, with its variants', async () => {
    await raw.prepare('UPDATE products SET stock = 0 WHERE id = 7').run();
    const card = await featured(7);
    assert.equal(card?.name, 'Produit 7');
    assert.deepEqual(card?.variants.map((v) => v.label), ['Standard']);
    assert.equal(card?.image.priority, true, 'a hero is the likely LCP image');
  });

  await check('without a choice, the newest product that can be sold', async () => {
    assert.equal((await featured(null))?.name, `Produit ${PRODUCTS}`, 'in stock through its variants');
    // Every fabric of the newest sold out: the next newest, whatever its row says.
    await raw.prepare(`UPDATE product_variants SET stock = 0 WHERE product_id = ${PRODUCTS}`).run();
    assert.equal((await featured(null))?.name, `Produit ${PRODUCTS - 1}`);
    await raw.prepare(`UPDATE product_variants SET stock = 3 WHERE product_id = ${PRODUCTS} AND label = 'Coton'`).run();
  });

  await check('an inactive or deleted choice falls back instead of breaking the home', async () => {
    await raw.prepare('UPDATE products SET active = 0 WHERE id = 8').run();
    assert.equal((await featured(8))?.name, `Produit ${PRODUCTS}`);
    assert.equal((await featured(987654))?.name, `Produit ${PRODUCTS}`);
    await raw.prepare('UPDATE products SET active = 1 WHERE id = 8').run();
  });

  await check('a sold-out catalogue still puts its newest forward; an empty one, nothing', async () => {
    const { featuredProductStatement } = await import('../../src/features/storefront/reads.ts');
    const spare = await mf.getD1Database('SPARE');
    await applyMigrations(spare);
    const none = await featuredProductStatement(spare, null).all();
    assert.deepEqual(none.results, [], 'an empty catalogue has nothing to put forward');

    await spare.batch([
      spare.prepare(`INSERT INTO products (id, name, slug, price_cents, stock, active, public_id, created_at)
                     VALUES (1, 'Ancien', 'ancien', 1000, 0, 1, 'prod_tspare01', '2026-01-01'),
                            (2, 'Récent', 'recent', 1000, 0, 1, 'prod_tspare02', '2026-02-01'),
                            (3, 'Caché', 'cache', 1000, 9, 0, 'prod_tspare03', '2026-03-01')`),
      spare.prepare(`INSERT INTO product_variants (product_id, label, price_cents, stock, position, active)
                     VALUES (2, 'Unique', 1000, 0, 0, 1)`),
    ]);
    const soldOut = await featuredProductStatement(spare, null).all();
    assert.equal(soldOut.results[0]?.name, 'Récent', 'everything sold out: the newest active one');
  });

  await check('putting a product forward costs a lookup, not a scan', async () => {
    const { featuredProductStatement } = await import('../../src/features/storefront/reads.ts');
    take();
    await featuredProductStatement(db, 7).all();
    const chosen = take();
    await featuredProductStatement(db, null).all();
    const automatic = take();
    assert.ok(chosen < 10, `the chosen product read ${chosen} rows`);
    assert.ok(automatic < 20, `the automatic choice read ${automatic} rows`);
    console.log(`    (${chosen} rows chosen, ${automatic} automatic)`);
  });

  console.log('\nthe tags a theme reads (ticket #159)');

  await check('a tag set in the admin reaches the cards, the featured hero and the search results', async () => {
    const { storeTags, parseTagsInput } = await import('../../src/features/products/tags.ts');
    const typed = parseTagsInput('Non cousu, Nouveau');
    assert.ok('tags' in typed);
    await raw.prepare(`UPDATE products SET tags = ? WHERE id = ${PRODUCTS}`).bind(storeTags(typed.tags)).run();

    const model = await catalog();
    assert.deepEqual(model.products[0].tags, ['non-cousu', 'nouveau'], 'the newest card');
    assert.deepEqual(model.products[1].tags, [], 'an untagged card');
    assert.deepEqual((await featured(null))?.tags, ['non-cousu', 'nouveau']);

    const [listed] = await getListedProductsByIds(db, [PRODUCTS]);
    assert.deepEqual(buildProductCard(listed, { currency: 'eur', sale: SALE }).tags, ['non-cousu', 'nouveau'], 'search and related');
  });

  console.log('\nthe texts a theme declares (tickets #165, #225)');

  const { parseThemeTextsForm, resolveThemeTexts, themeTextField } = await import(
    '../../src/features/themeTexts/slots.ts'
  );
  const { saveThemeTexts, readThemeTexts } = await import('../../src/features/themeTexts/db.ts');
  const { buildShellModel } = await import('../../src/features/storefront/shell.ts');
  const slots = [
    { key: 'hero.title', label: 'Titre', default: 'Né à l’atelier', maxLength: 40, format: 'text' },
    { key: 'hero.intro', label: 'Accroche', default: 'Des sacs *cousus main*.', maxLength: 400, format: 'markdown' },
    { key: 'bar.shipping', label: 'Barre du haut', default: 'Expédié sous 3 à 5 jours', maxLength: 80, format: 'text' },
  ];
  // What a request does: the middleware's batch, resolved once
  // (features/themeTexts/request.ts), handed to the shell and the home.
  const documentTexts = async () =>
    resolveThemeTexts(slots, (await readDocumentRows(db, { themeTexts: true, titleMarks: [] })).themeTexts);
  const home = async () =>
    (await loadCatalogPage(db, {
      base: '/',
      searchParams: new URLSearchParams(),
      responseHeaders: new Headers(),
      imageBaseUrl: '',
      delivery: undefined,
      currency: 'eur',
      sale: SALE,
      eyebrow: 'Boutique',
      heading: 'Tout',
      texts: await documentTexts(),
    })).texts;
  const shell = async () =>
    buildShellModel({
      storeName: 'Atelier',
      logoImageKey: null,
      imageBaseUrl: '',
      announcement: '',
      announcementHref: '',
      headerItems: [],
      footerItems: [],
      searchQuery: '',
      cartEnabled: true,
      accountsEnabled: false,
      texts: await documentTexts(),
    }).texts;
  const save = async (fields) => {
    const form = new FormData();
    for (const [key, value] of Object.entries(fields)) form.set(themeTextField(key), value);
    const parsed = parseThemeTextsForm(form, slots);
    if ('writes' in parsed) await saveThemeTexts(db, parsed.writes);
    return parsed;
  };

  await check('the home shows the defaults until the merchant writes one', async () => {
    const texts = await home();
    assert.equal(texts['hero.title'].text, 'Né à l’atelier');
    assert.equal(texts['hero.intro'].html, '<p>Des sacs <em>cousus main</em>.</p>\n');
  });

  await check('a saved text replaces its default, an emptied one brings it back', async () => {
    await save({ 'hero.title': 'La carte cadeau', 'hero.intro': 'Le **sur-mesure**.' });
    let texts = await home();
    assert.equal(texts['hero.title'].text, 'La carte cadeau');
    assert.equal(texts['hero.intro'].html, '<p>Le <strong>sur-mesure</strong>.</p>\n');

    await save({ 'hero.title': '', 'hero.intro': 'Des sacs *cousus main*.' });
    texts = await home();
    assert.equal(texts['hero.title'].text, 'Né à l’atelier');
    assert.equal((await readThemeTexts(db)).size, 0, 'neither an empty field nor the default is stored');
  });

  await check('the shell gets the same texts as the home, saved or default (ticket #225)', async () => {
    assert.equal((await shell())['bar.shipping'].text, 'Expédié sous 3 à 5 jours');
    await save({ 'bar.shipping': 'Point relais dès 3,90\u00a0€, offert dès 50\u00a0€' });
    assert.equal((await shell())['bar.shipping'].text, 'Point relais dès 3,90\u00a0€, offert dès 50\u00a0€');
    assert.deepEqual(await shell(), await home());
    await save({ 'bar.shipping': '' });
    assert.equal((await readThemeTexts(db)).size, 0);
  });

  await check('a text too long is refused, and nothing of the form is written', async () => {
    const parsed = await save({ 'hero.intro': 'Nouveau.', 'hero.title': 'x'.repeat(41) });
    assert.ok('error' in parsed);
    assert.match(parsed.error, /41 caractères pour 40 au plus/);
    assert.equal((await readThemeTexts(db)).size, 0);
  });

  await check('the texts ride the middleware’s batch, and a theme without slots reads none', async () => {
    await save({ 'hero.title': 'La carte cadeau' });
    take();
    takeCalls();
    const read = await readDocumentRows(db, { themeTexts: true, titleMarks: [] });
    const withTexts = take();
    assert.equal(takeCalls(), 1, 'settings, menus and texts in one call');
    assert.equal(read.themeTexts.get('hero.title'), 'La carte cadeau');

    const none = await readDocumentRows(db, { themeTexts: false, titleMarks: [] });
    const without = take();
    assert.equal(takeCalls(), 1);
    assert.equal(none.themeTexts.size, 0, 'nothing read, nothing resolved but the defaults');
    assert.ok(withTexts - without <= 2, `the texts read ${withTexts - without} rows`);
    console.log(`    (${without} rows without texts, ${withTexts} with)`);

    // The catalogue reads none of its own any more: what a theme with texts
    // costs the home is the middleware's row, not a second read.
    await home();
    const homeRead = take();
    await catalog();
    assert.equal(homeRead - withTexts, take(), 'the home reads what /products reads, besides the middleware');
  });

  console.log('\nthe home’s selections (ticket #313)');

  const { saveHomeSelections } = await import('../../src/features/homeSelections/db.ts');
  const { deleteCategory } = await import('../../src/features/categories/db.ts');
  const ROWS = [
    { key: 'coffrets', label: 'Coffrets', limit: 3 },
    { key: 'pieces', label: 'Pièces uniques', limit: 4 },
  ];
  const homeWith = async (selections = ROWS, base = '/') => {
    const responseHeaders = new Headers();
    const model = await loadCatalogPage(db, {
      base,
      searchParams: new URLSearchParams(),
      responseHeaders,
      imageBaseUrl: '',
      delivery: undefined,
      currency: 'eur',
      sale: SALE,
      eyebrow: 'Boutique',
      heading: 'Tout',
      selections,
    });
    return { model, tags: responseHeaders.get('cache-tag') ?? '' };
  };
  const names = (row) => row.products.map((card) => card.name);

  await check('a tag lists its products newest first, whatever their page in the list', async () => {
    // Products 3, 5 and 9 are on the last pages of the newest-first list.
    await raw.prepare(`UPDATE products SET tags = 'coffret,papier' WHERE id IN (3, 9)`).run();
    await raw.prepare(`UPDATE products SET tags = 'papier,coffret' WHERE id = 5`).run();
    await raw.prepare(`UPDATE products SET tags = 'coffrets' WHERE id = 11`).run();
    await saveHomeSelections(db, [
      { key: 'coffrets', choice: { tag: 'coffret', categoryId: null, sort: 'newest', title: 'Coffrets de Noël' } },
    ]);
    const { model, tags } = await homeWith();
    assert.deepEqual(names(model.selections.coffrets), ['Produit 9', 'Produit 5', 'Produit 3'], 'whole tags only');
    assert.equal(model.selections.coffrets.title, 'Coffrets de Noël');
    assert.equal(model.selections.coffrets.href, null);
    assert.deepEqual(model.selections.pieces, { title: 'Pièces uniques', href: null, products: [] }, 'an unfilled row');
    for (const id of [3, 5, 9]) assert.ok(tags.includes(`product:prod_t${String(id).padStart(9, '0')}`), `tag of ${id}`);
    assert.ok(model.selections.coffrets.products[0].variants.length > 0, 'the cards carry their variants');
  });

  await check('a category lists its sub-categories’ products, in its own order, and links to its page', async () => {
    // Category 1 holds nothing itself: its products are in 2 and 3, under it.
    await raw.batch([
      raw.prepare('INSERT INTO category_product_positions (category_id, product_id, position) VALUES (1, 4, 0), (1, 10, 1)'),
      raw.prepare(`INSERT INTO product_categories (product_id, category_id) VALUES (4, 1), (10, 1)`),
    ]);
    await saveHomeSelections(db, [
      { key: 'pieces', choice: { tag: null, categoryId: 1, sort: 'category', title: null } },
    ]);
    const { model } = await homeWith();
    assert.deepEqual(names(model.selections.pieces), ['Produit 4', 'Produit 10', `Produit ${PRODUCTS}`, `Produit ${PRODUCTS - 1}`]);
    assert.equal(model.selections.pieces.title, 'Partir', 'the category’s name');
    assert.equal(model.selections.pieces.href, '/categories/partir');

    await saveHomeSelections(db, [{ key: 'pieces', choice: { tag: null, categoryId: 1, sort: 'newest', title: null } }]);
    assert.equal(names((await homeWith()).model.selections.pieces)[0], `Produit ${PRODUCTS}`, 'newest first');
  });

  await check('a retired product leaves its row; a hidden category empties its row and drops its link', async () => {
    await raw.prepare('UPDATE products SET active = 0 WHERE id = 9').run();
    assert.deepEqual(names((await homeWith()).model.selections.coffrets), ['Produit 5', 'Produit 3']);
    await raw.prepare('UPDATE products SET active = 1 WHERE id = 9').run();

    await raw.prepare('UPDATE categories SET hidden = 1 WHERE id = 1').run();
    const hidden = (await homeWith()).model.selections.pieces;
    assert.deepEqual(hidden, { title: 'Pièces uniques', href: null, products: [] });
    await raw.prepare('UPDATE categories SET hidden = 0 WHERE id = 1').run();

    // A hidden sub-category takes its products out of its parent's row.
    await raw.prepare('UPDATE categories SET hidden = 1 WHERE id = 2').run();
    const odd = names((await homeWith()).model.selections.pieces);
    assert.ok(odd.length > 0 && odd.every((name) => Number(name.split(' ')[1]) % 2 === 1 || name === 'Produit 4' || name === 'Produit 10'), odd.join());
    await raw.prepare('UPDATE categories SET hidden = 0 WHERE id = 2').run();
  });

  await check('/products and a theme without selections read none of it', async () => {
    const products = await homeWith(ROWS, '/products');
    assert.deepEqual(products.model.selections, {});
    const none = await homeWith([]);
    assert.deepEqual(none.model.selections, {});
  });

  await check('the home stays one D1 call, and its rows read a bounded number of rows', async () => {
    take();
    takeCalls();
    await homeWith([]);
    const without = take();
    assert.equal(takeCalls(), 1, 'the catalogue alone');
    await homeWith();
    const withRows = take();
    assert.equal(takeCalls(), 1, 'the selections ride the catalogue’s batch');
    // Each row walks the catalogue once at most: a few hundred rows a row,
    // on a page the edge caches.
    assert.ok(withRows - without < ROWS.length * PRODUCTS * 4, `the rows read ${withRows - without} rows`);
    console.log(`    (${without} rows without selections, ${withRows} with ${ROWS.length})`);
  });

  await check('a save is all the rows or none, and deleting a category clears the rows naming it', async () => {
    const stored = async () =>
      (await raw.prepare('SELECT key, tag, category_id, sort, title FROM home_selections ORDER BY key').all()).results;
    await assert.rejects(
      saveHomeSelections(db, [
        { key: 'coffrets', choice: null },
        // Both a tag and a category: the table's CHECK refuses the batch.
        { key: 'pieces', choice: { tag: 'x', categoryId: 4, sort: 'newest', title: null } },
      ]),
    );
    assert.equal((await stored()).length, 2, 'nothing of the refused save was written');

    await saveHomeSelections(db, [{ key: 'coffrets', choice: { tag: null, categoryId: 4, sort: 'newest', title: null } }]);
    await deleteCategory(db, 4);
    assert.deepEqual(
      (await stored()).map((row) => row.key),
      ['pieces'],
      'the row of the deleted category is gone, the other kept',
    );
  });
  console.log('\nthe second photo on the cards (ticket #319)');

  await check('a card carries its gallery’s second photo, in the gallery’s order, and none with one photo', async () => {
    await raw.batch([
      raw.prepare(`INSERT INTO product_images (id, product_id, image_key, position, alt, public_id)
                   VALUES (910, ${PRODUCTS - 1}, 'media/seul.jpg', 0, NULL, 'pimg_tseul001'),
                          (912, ${PRODUCTS - 1}, 'media/troisieme.jpg', 2, NULL, 'pimg_ttrois01'),
                          (911, ${PRODUCTS - 1}, 'media/porte.jpg', 1, 'Porté', 'pimg_tporte01')`),
      raw.prepare(`UPDATE products SET image_key = 'media/seul.jpg' WHERE id = ${PRODUCTS - 1}`),
    ]);
    const model = await catalog('sort=newest&dir=desc');
    const card = model.products.find((p) => p.name === `Produit ${PRODUCTS - 1}`);
    assert.deepEqual([card?.secondaryImage?.src, card?.secondaryImage?.alt, card?.secondaryImage?.priority], [
      '/images/media/porte.jpg',
      'Porté',
      false,
    ]);
    // Product 500 has one photo in its gallery; product 2, none.
    assert.equal(model.products.find((p) => p.name === `Produit ${PRODUCTS}`)?.secondaryImage, null);
    assert.equal(model.products.find((p) => p.name === `Produit ${PRODUCTS - 2}`)?.secondaryImage, null);
  });

  await check('search results read it with their variants, in the same statement', async () => {
    const columns = await readCardVariants(db, [PRODUCTS - 1, PRODUCTS]);
    assert.equal(JSON.parse(columns.get(PRODUCTS - 1)?.card_second_image ?? 'null')?.[0], 'media/porte.jpg');
    assert.equal(columns.get(PRODUCTS)?.card_second_image, null);
    assert.ok(columns.get(PRODUCTS)?.card_variants, 'the variants are still there');
  });

  await check('a list stays one call, and the photo costs a step of the index per card', async () => {
    const { catalogPageStatement } = await import('../../src/features/storefront/reads.ts');
    take();
    takeCalls();
    await catalog();
    assert.equal(takeCalls(), 1, 'the catalogue’s batch');
    take();
    await catalogPageStatement(db, { pageSize: 24, offset: 0, order: 'created_at DESC' }).all();
    const page = take();
    // 95 rows with the variants alone (cardVariants.ts, 2026-11-03): the photo
    // adds about one row a card, not a statement.
    assert.ok(page < 24 * 6, `the newest page of 24 read ${page} rows`);
    console.log(`    (${page} rows for the newest page of 24)`);
  });
} finally {
  await mf.dispose();
}

if (failures > 0) {
  console.error(`\ntheme data: ${failures} check(s) failed`);
  process.exit(1);
}
console.log('\ntheme data: all checks passed');
