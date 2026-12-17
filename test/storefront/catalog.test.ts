import { describe, expect, it } from 'vitest';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import Catalog from '#theme/Catalog.astro';
import AltCatalog from './fixtures/catalog/AltCatalog.astro';
import {
  buildCatalogCategories,
  buildPaginationModel,
  buildSortModel,
  buildCategorySortModel,
  categorySortParams,
  catalogRoute,
} from '../../src/features/storefront/catalog';
import type { Category } from '../../src/features/categories/db';
import { buildProductCard } from '../../src/features/storefront/productCard';
import type { CatalogPageModel } from '../../src/features/storefront/models';
import type { ListedProduct } from '../../src/features/products/cardVariants';
import { isShippedTheme, resolveTheme } from '../../scripts/themes.mjs';
import { activeHomeShowcase } from '../../src/features/storefront/activeShowcase';
import { homeDeclarationProblem, type HomeDeclaration } from '../../src/features/storefront/showcase';

/** The core's own themes draw category photos and sentences nowhere, and the
 *  product put forward only in the hero that opens their home. A shop's own
 *  theme draws what it chooses, so the assertions that say so hold the shipped
 *  themes only. */
const shipped = isShippedTheme(resolveTheme().id);

const product = (n: number, overrides: Partial<ListedProduct> = {}): ListedProduct => ({
  id: n,
  public_id: `prod_k7m2qx8vn${n}`,
  name: `Item ${n}`,
  slug: `item-${n}`,
  sku: null,
  description: null,
  price_cents: 1000 + n,
  currency: 'eur',
  image_key: null,
  file_key: null,
  file_name: null,
  file_mime: null,
  file_size_bytes: null,
  stock: 5,
  active: 1,
  variant_label: null,
  weight_grams: null,
  requires_shipping: 1,
  gift_card: 0,
  related_ids: null,
  tags: null,
  seo_title: null,
  seo_description: null,
  fields: null,
  net_quantity: null,
  net_unit: null,
  sale_percent: null,
  sale_starts_on: null,
  sale_ends_on: null,
  updated_at: null,
  created_at: '2026-01-01T00:00:00Z',
  card_variants: null,
  ...overrides,
});

const model = (overrides: Partial<CatalogPageModel> = {}): CatalogPageModel => ({
  route: 'products',
  eyebrow: 'Shop',
  heading: 'All products',
  categories: [
    { text: 'Apparel', href: '/categories/apparel', description: null, image: null, children: [] },
  ],
  // Mirrors the loader: only the first card is the page's likely LCP image.
  products: [product(1), product(2)].map((p, i) => buildProductCard(p, { currency: 'eur', sale: { today: '2026-01-15', timeZone: 'Europe/Paris' }, priority: i === 0 })),
  featured: null,
  texts: {},
  selections: {},
  sort: buildSortModel('/products', 'newest', 'desc'),
  pagination: buildPaginationModel('/products', 1, 3, 'newest', 'desc'),
  ...overrides,
});

/** The product the loader puts forward: the merchant's choice, or the newest in stock. */
const forward = () =>
  buildProductCard(product(9), { currency: 'eur', sale: { today: '2026-01-15', timeZone: 'Europe/Paris' }, priority: true });

/** The model the loader hands the home, at `/`. */
const home = (overrides: Partial<CatalogPageModel> = {}): CatalogPageModel =>
  model({
    route: 'home',
    sort: buildSortModel('/', 'newest', 'desc'),
    pagination: buildPaginationModel('/', 1, 3, 'newest', 'desc'),
    ...overrides,
  });

const render = async (component: unknown, value: CatalogPageModel) => {
  const container = await AstroContainer.create();
  return container.renderToString(component as never, { props: { model: value } });
};

const category = (id: number, name: string, overrides: Partial<Category> = {}): Category => ({
  id,
  public_id: `cat_k7m2qx8vn${id}`,
  name,
  slug: name.toLowerCase().replace(/[^a-z]+/g, '-'),
  parent_id: null,
  image_key: null,
  description: null,
  seo_title: null,
  seo_description: null,
  page_text: null,
  position: 0,
  hidden: 0,
  updated_at: null,
  created_at: '2026-01-01T00:00:00Z',
  ...overrides,
});

// Ticket #84. One model serves both routes, and a theme that makes its home a
// showcase read which one from the prefix of its sort links.
describe('catalogRoute', () => {
  it('names the home at `/` and the list everywhere else it is mounted', () => {
    expect(catalogRoute('/')).toBe('home');
    expect(catalogRoute('/products')).toBe('products');
    expect(catalogRoute('/products/')).toBe('products');
  });
});

// Ticket #274. `/products` names `/` as its canonical only while the two draw
// the same list; a theme that draws something else at `/` says so in its
// `home.ts`, and every theme on disk is held to the rule.
const homeDeclarations = import.meta.glob<HomeDeclaration>('../../src/themes/*/home.ts', { eager: true });

describe('a showcase home', () => {
  // The loader puts a product forward on both routes: drawing it, and where,
  // is the theme's choice.
  const at = (base: string): CatalogPageModel =>
    model({
      route: catalogRoute(base),
      featured: forward(),
      sort: buildSortModel(base, 'newest', 'desc'),
      pagination: buildPaginationModel(base, 1, 3, 'newest', 'desc'),
    });
  // Links are built from the path rendering: what the theme draws is the rest.
  const drawn = (html: string) => html.replace(/href="[^"]*"/g, 'href=""');

  it('is declared exactly when the theme draws something other than the list at /', async () => {
    const home = drawn(await render(Catalog, at('/')));
    const list = drawn(await render(Catalog, at('/products')));

    expect(
      activeHomeShowcase,
      home === list
        ? 'the theme draws the same list at / and /products: its home.ts must not declare a showcase'
        : 'the theme draws something else at /: declare `export const homeShowcase = true` in its home.ts',
    ).toBe(home !== list);
  });

  it('is declared true or false by every theme on disk that has a home.ts', () => {
    for (const [path, declaration] of Object.entries(homeDeclarations)) {
      expect(homeDeclarationProblem(declaration), path).toBeNull();
    }
  });

  it('is declared by every shipped theme, whose home opens on a hero', () => {
    const shippedDeclarations = Object.entries(homeDeclarations).filter(([path]) =>
      isShippedTheme(path.split('/').at(-2) ?? ''),
    );
    expect(shippedDeclarations.map(([path]) => path.split('/').at(-2)).sort()).toEqual([
      'atelier',
      'cave',
      'default',
      'market',
      'studio',
    ]);
    for (const [path, declaration] of shippedDeclarations) {
      expect(declaration.homeShowcase, path).toBe(true);
    }
  });
});

describe('buildCatalogCategories', () => {
  const tree = [
    category(1, 'Se laver', { image_key: 'media/laver.jpg', description: 'Pour la salle de bain.' }),
    category(2, 'Sacs à dos', { parent_id: 3 }),
    category(3, 'Partir', { image_key: 'media/partir.jpg' }),
    category(4, 'Accessoires', { parent_id: 3 }),
    category(5, 'Bijoux'),
    category(6, 'Boucles', { parent_id: 5 }),
    category(7, 'Grand-enfant', { parent_id: 6 }),
  ];

  it('lists the top level by name, each with its direct sub-categories', () => {
    const built = buildCatalogCategories(tree, {});

    expect(built.map((c) => c.text)).toEqual(['Bijoux', 'Partir', 'Se laver']);
    expect(built.find((c) => c.text === 'Partir')?.children).toEqual([
      { text: 'Accessoires', href: '/categories/accessoires' },
      { text: 'Sacs à dos', href: '/categories/sacs-dos' },
    ]);
    // Direct children only: a grandchild is its parent's business.
    expect(built.find((c) => c.text === 'Bijoux')?.children.map((c) => c.text)).toEqual(['Boucles']);
  });

  // Ticket #228: the merchant's order, at both levels, where they gave one.
  it('follows the order the merchant chose, at the top level and below', () => {
    // Top level: Se laver, Partir, Bijoux. Under Partir: Sacs à dos, Accessoires.
    const positions = new Map([[1, 1], [3, 2], [5, 3], [2, 1], [4, 2]]);
    const ranged = tree.map((c) => ({ ...c, position: positions.get(c.id) ?? 0 }));
    const built = buildCatalogCategories(ranged, {});

    expect(built.map((c) => c.text)).toEqual(['Se laver', 'Partir', 'Bijoux']);
    expect(built.find((c) => c.text === 'Partir')?.children.map((c) => c.text)).toEqual([
      'Sacs à dos',
      'Accessoires',
    ]);
  });

  it('resolves the image and carries the description, null when absent', () => {
    const built = buildCatalogCategories(tree, { sizes: '352px' });
    const laver = built.find((c) => c.text === 'Se laver');
    const bijoux = built.find((c) => c.text === 'Bijoux');

    expect(laver?.image).toMatchObject({ src: '/images/media/laver.jpg', alt: 'Se laver', priority: false });
    expect(laver?.description).toBe('Pour la salle de bain.');
    expect(bijoux?.image).toBeNull();
    expect(bijoux?.description).toBeNull();
  });

  it('publishes no storage key beyond the resolved URL, and no row id', () => {
    const [first] = buildCatalogCategories([category(9, 'Seul', { image_key: 'media/a.jpg' })], {});

    expect(Object.keys(first).sort()).toEqual(['children', 'description', 'href', 'image', 'text']);
  });
});

describe('buildSortModel', () => {
  it('names sort and direction explicitly, defaults included', () => {
    const [newest] = buildSortModel('/products', 'price', 'asc').options;

    // Pre-existing behavior: sort links are always explicit, so the default
    // option points at ?sort=newest&dir=desc rather than the bare path. Pinned
    // here because an extraction must not quietly change which URLs exist.
    expect(newest.href).toBe('/products?sort=newest&dir=desc');
  });

  it('flips direction on the field already sorting the list', () => {
    const active = buildSortModel('/products', 'price', 'asc').options.find((o) => o.current);

    expect(active?.label).toBe('Prix');
    expect(active?.direction).toBe('asc');
    expect(active?.href).toContain('dir=desc');
  });

  it('applies each inactive field its own natural direction', () => {
    const name = buildSortModel('/products', 'price', 'asc').options.find(
      (o) => o.label === 'Nom',
    );

    expect(name?.current).toBe(false);
    expect(name?.direction).toBeNull();
    expect(name?.href).toContain('sort=name');
    expect(name?.href).toContain('dir=asc');
  });

  it('drops the page when the ordering changes', () => {
    // Re-sorting while holding page 7 would land a shopper mid-list.
    for (const option of buildSortModel('/products', 'price', 'asc').options) {
      expect(option.href).not.toContain('page=');
    }
  });

  it('stays on the path it was given', () => {
    for (const option of buildSortModel('/categories/apparel', 'newest', 'desc').options) {
      expect(option.href.startsWith('/categories/apparel')).toBe(true);
    }
  });
});

describe('the sort of a category page (ticket #239)', () => {
  const base = '/categories/sacs';
  const labels = (model: ReturnType<typeof buildCategorySortModel>) =>
    model.options.map((o) => `${o.label}${o.current ? '*' : ''}${o.direction ? ` ${o.direction}` : ''}`);

  it('offers « Par défaut » first, on the bare path, with no arrow, once the merchant ordered it', () => {
    const model = buildCategorySortModel(base, { sort: 'manual', dir: 'desc' }, true);
    expect(labels(model)).toEqual(['Par défaut*', 'Nouveautés', 'Prix', 'Nom']);
    expect(model.options[0]).toMatchObject({ href: base, direction: null });
    // Nouveautés is no longer the bare path: its link names it.
    expect(model.options[1].href).toBe(`${base}?sort=newest&dir=desc`);
  });

  it('keeps « Par défaut » on offer, not current, under another sort', () => {
    const model = buildCategorySortModel(base, { sort: 'price', dir: 'asc' }, true);
    expect(labels(model)).toEqual(['Par défaut', 'Nouveautés', 'Prix* asc', 'Nom']);
    expect(model.options[0].href).toBe(base);
  });

  it('changes nothing on a category with no order: the bare path reads Nouveautés ↓', () => {
    const model = buildCategorySortModel(base, { sort: 'manual', dir: 'desc' }, false);
    expect(model).toEqual(buildSortModel(base, 'newest', 'desc'));
    expect(labels(model)).toEqual(['Nouveautés* desc', 'Prix', 'Nom']);
  });

  it('keeps the sort in the pagination links, sort=newest included once the bare path is « Par défaut »', () => {
    expect(categorySortParams({ sort: 'manual', dir: 'desc' }, true)).toEqual({});
    expect(categorySortParams({ sort: 'manual', dir: 'desc' }, false)).toEqual({});
    expect(categorySortParams({ sort: 'newest', dir: 'desc' }, true)).toEqual({ sort: 'newest', dir: undefined });
    expect(categorySortParams({ sort: 'newest', dir: 'desc' }, false)).toEqual({ sort: undefined, dir: undefined });
    expect(categorySortParams({ sort: 'newest', dir: 'asc' }, false)).toEqual({ sort: undefined, dir: 'asc' });
    expect(categorySortParams({ sort: 'price', dir: 'asc' }, true)).toEqual({ sort: 'price', dir: 'asc' });
  });
});

describe('buildPaginationModel', () => {
  it('produces nothing to render for a single page', () => {
    const single = buildPaginationModel('/products', 1, 1, 'newest', 'desc');

    expect(single.items).toEqual([]);
    expect(single.prevHref).toBeNull();
    expect(single.nextHref).toBeNull();
  });

  it('omits page=1 so the first page has one URL, not two', () => {
    const { prevHref } = buildPaginationModel('/products', 2, 5, 'newest', 'desc');

    expect(prevHref).toBe('/products');
  });

  it('carries a non-default sort through every page link', () => {
    const { nextHref } = buildPaginationModel('/products', 1, 5, 'price', 'asc');

    expect(nextHref).toContain('sort=price');
    expect(nextHref).toContain('dir=asc');
    expect(nextHref).toContain('page=2');
  });

  it('elides the middle of a long series', () => {
    const { items } = buildPaginationModel('/products', 10, 20, 'newest', 'desc');
    const pages = items.map((item) => item.page);

    expect(pages).toEqual([1, null, 9, 10, 11, null, 20]);
    expect(items.find((item) => item.page === null)?.href).toBeNull();
    expect(items.find((item) => item.current)?.page).toBe(10);
  });
});

describe('the store-owned catalog', () => {
  it('renders headings, categories, and cards', async () => {
    const html = await render(Catalog, model());

    expect(html).toContain('All products');
    expect(html).toContain('href="/categories/apparel"');
    expect(html).toContain('href="/products/item-1"');
    expect(html).toContain('10,01\u00a0\u20ac');
  });

  it.skipIf(!shipped)('renders the same with or without category images and descriptions', async () => {
    // Ticket #158: the shipped themes read neither, so a merchant filling them
    // in for a theme that does changes nothing on these.
    const bare = await render(Catalog, model());
    const dressed = await render(
      Catalog,
      model({
        categories: [
          {
            text: 'Apparel',
            href: '/categories/apparel',
            description: 'Une phrase.',
            image: { src: '/images/media/apparel.jpg', alt: 'Apparel', priority: false },
            children: [{ text: 'Hats', href: '/categories/hats' }],
          },
        ],
      }),
    );

    expect(dressed).toBe(bare);
  });

  it.skipIf(!shipped)('opens the home on the product put forward, named in its one h1', async () => {
    const html = await render(Catalog, home({ featured: forward() }));

    expect(html).toContain('href="/products/item-9"');
    expect(html.match(/<h1\b/g)).toHaveLength(1);
    expect(html).toMatch(/<h1\b[^>]*>\s*Item 9\s*<\/h1>/);
    // The list keeps its heading, one level down.
    expect(html).toMatch(/<h2\b[^>]*>\s*All products\s*<\/h2>/);
  });

  it.skipIf(!shipped)('titles the hero with the merchant’s words, and still names the product', async () => {
    const html = await render(
      Catalog,
      home({
        featured: forward(),
        texts: {
          'hero.title': { text: 'Des savons à froid', html: 'Des savons à froid' },
          'hero.intro': { text: 'Séchés six semaines.', html: '<p>Séchés six semaines.</p>' },
          'hero.link': { text: 'Voir le produit', html: 'Voir le produit' },
        },
      }),
    );

    expect(html).toMatch(/<h1\b[^>]*>\s*Des savons à froid\s*<\/h1>/);
    expect(html).toContain('<p>Séchés six semaines.</p>');
    expect(html).toContain('Voir le produit');
    expect(html).toContain('Item 9');
  });

  it.skipIf(!shipped)('draws no hero past the home’s first page, nor on /products', async () => {
    // Ticket #164: the model offers the product on every route; the hero is the
    // home's opening, so the rest renders as if no product were put forward.
    const second = {
      sort: buildSortModel('/', 'newest', 'desc'),
      pagination: buildPaginationModel('/', 2, 3, 'newest', 'desc'),
    };
    expect(await render(Catalog, home({ ...second, featured: forward() }))).toBe(await render(Catalog, home(second)));
    expect(await render(Catalog, model({ featured: forward() }))).toBe(await render(Catalog, model()));
  });

  it.skipIf(!shipped)('draws the merchant’s title alone when no product can be put forward', async () => {
    const titled = await render(
      Catalog,
      home({ texts: { 'hero.title': { text: 'Bientôt en ligne', html: 'Bientôt en ligne' } } }),
    );
    expect(titled).toMatch(/<h1\b[^>]*>\s*Bientôt en ligne\s*<\/h1>/);

    // Without a title or a product, the home is the list, as before.
    expect(await render(Catalog, home())).toMatch(/<h1\b[^>]*>\s*All products\s*<\/h1>/);
  });

  it('announces an empty catalog instead of rendering a blank grid', async () => {
    // The wording belongs to the design; that the state is ANNOUNCED does not.
    // Asserting only "no product links" would pass if the empty state were
    // deleted outright, leaving a shopper with a silent blank page.
    const html = await render(Catalog, model({ products: [] }));
    const status = html.match(/<[^>]*role="status"[^>]*>([\s\S]*?)<\//);

    expect(html).not.toContain('href="/products/');
    expect(status).not.toBeNull();
    expect(status?.[1].trim().length).toBeGreaterThan(0);
  });

  it('asks crawlers not to follow the sort links, and leaves the pagination followed', async () => {
    // Ticket #276: a sort is the same products in another order. The page
    // links lead to products a crawler must find.
    const html = await render(Catalog, model());
    const links = [...html.matchAll(/<a\b[^>]*>/g)].map(([tag]) => ({
      tag,
      href: tag.match(/href="([^"]*)"/)?.[1] ?? '',
    }));
    const sorts = links.filter((link) => link.href.includes('sort=') && !link.href.includes('page='));
    const pages = links.filter((link) => link.href.includes('page='));

    expect(sorts.length).toBeGreaterThan(0);
    expect(pages.length).toBeGreaterThan(0);
    for (const link of sorts) expect(link.tag).toMatch(/\brel="nofollow"/);
    for (const link of pages) expect(link.tag).not.toContain('nofollow');
  });

  it('keeps pagination a labelled landmark with rel hints', async () => {
    const html = await render(Catalog, model());

    expect(html).toContain('aria-label="Pagination"');
    expect(html).toContain('rel="next"');
    expect(html).toContain('aria-current="page"');
  });

  it('hides pagination entirely on a single page', async () => {
    const html = await render(
      Catalog,
      model({ pagination: buildPaginationModel('/products', 1, 1, 'newest', 'desc') }),
    );

    expect(html).not.toContain('aria-label="Pagination"');
  });

  it('marks the sorted field for assistive technology', async () => {
    const html = await render(
      Catalog,
      model({ sort: buildSortModel('/products', 'price', 'asc') }),
    );

    // aria-current is the contract; the arrow glyph beside it is decoration.
    expect(html).toContain('aria-current="true"');
  });

  it('gives the first card image priority and no others', async () => {
    const html = await render(Catalog, model());

    expect(html.match(/loading="eager"/g)?.length).toBe(1);
    expect(html.match(/loading="lazy"/g)?.length).toBe(1);
  });

  it('publishes no numeric row identifiers', async () => {
    const html = await render(Catalog, model());

    expect(html).not.toMatch(/\bproduct[-_]?id="\d+"/);
    expect(html).not.toContain('/products/1"');
  });
});

describe('an independently authored catalog', () => {
  it('satisfies the same model without using ProductCard at all', async () => {
    // The card model has to stand on its own, not only inside the component it
    // was extracted alongside.
    const html = await render(AltCatalog, model());

    expect(html).toContain('<table');
    expect(html).toContain('data-product="prod_k7m2qx8vn1"');
    expect(html).toContain('In stock');
    expect(html).toContain('aria-label="Pagination"');
    expect(html).not.toContain('reveal group');
  });

  it('renders its own empty state from the same model', async () => {
    const html = await render(AltCatalog, model({ products: [] }));

    expect(html).toContain('Nothing to show');
  });
});
