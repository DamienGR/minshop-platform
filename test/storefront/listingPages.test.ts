import { describe, expect, it } from 'vitest';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import CoreCategoryPage from '../../src/features/storefront/templates/CategoryPage.astro';
import CoreSearchPage from '../../src/features/storefront/templates/SearchPage.astro';
import {
  CategoryPageTemplate,
  SearchPageTemplate,
  themeDrawsCategoryPage,
  themeDrawsSearchPage,
} from '../../src/features/storefront/activeListingPages';
import { buildCategoryPageModel, buildSearchPageModel } from '../../src/features/storefront/listingPages';
import { buildCategorySortModel, paginationFor } from '../../src/features/storefront/catalog';
import type { CategoryPageModel, SearchPageModel } from '../../src/features/storefront/models';
import type { ListedProduct } from '../../src/features/products/cardVariants';
import { t } from '../../src/features/i18n';
import { resolveTheme } from '../../scripts/themes.mjs';

/**
 * The category and search pages' contract (ticket #312): every theme's own
 * `CategoryPage.astro` / `SearchPage.astro`, and the core's templates that
 * draw the pages for a theme without them, rendered full and then empty.
 *
 * What is held is what a page cannot lose without breaking: the links the
 * model built (the way back, the sub-categories, the sort, the pages, the
 * cards), the empty state that announces itself, the page text's class. How
 * any of it looks is the theme's.
 */
const themeCategoryPages = import.meta.glob<{ default: unknown }>('../../src/themes/*/CategoryPage.astro', {
  eager: true,
});
const themeSearchPages = import.meta.glob<{ default: unknown }>('../../src/themes/*/SearchPage.astro', {
  eager: true,
});
const themeOf = (path: string) => /\/themes\/([^/]+)\//.exec(path)?.[1] ?? path;

const product = (n: number, overrides: Partial<ListedProduct> = {}): ListedProduct => ({
  id: n,
  public_id: `prod_k7m2qx8vn${n}`,
  name: `Confiture n°${n}`,
  slug: `confiture-${n}`,
  sku: null,
  description: null,
  price_cents: 650 + n,
  currency: 'eur',
  image_key: `products/${n}.jpg`,
  file_key: null,
  file_name: null,
  file_mime: null,
  file_size_bytes: null,
  stock: n === 2 ? 0 : 5,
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
  net_quantity: n === 1 ? 190 : null,
  net_unit: n === 1 ? 'g' : null,
  sale_percent: null,
  sale_starts_on: null,
  sale_ends_on: null,
  updated_at: null,
  created_at: '2026-01-01T00:00:00Z',
  card_variants: null,
  ...overrides,
});

const IMAGE = { baseUrl: '', delivery: undefined, currency: 'eur', sale: { today: '2026-01-15', timeZone: 'Europe/Paris' } };
const base = '/categories/confitures';
const hrefFor = (page: number) => (page > 1 ? `${base}?page=${page}` : base);

const categoryModel = (overrides: Partial<CategoryPageModel> = {}): CategoryPageModel => ({
  ...buildCategoryPageModel({
    category: { name: 'Confitures', slug: 'confitures', description: 'Cuites au chaudron.', image_key: 'categories/confitures.jpg' },
    trail: [
      { name: 'Épicerie', slug: 'epicerie' },
      { name: 'Confitures', slug: 'confitures' },
    ],
    children: [{ name: 'Extra', slug: 'extra' }],
    shopHref: '/',
    products: [product(1), product(2), product(3)],
    sort: buildCategorySortModel(base, { sort: 'manual', dir: 'desc' }, true),
    pagination: paginationFor(2, 3, hrefFor),
    pageTextHtml: '<p>Le <strong>chaudron</strong> de cuivre.</p>',
    texts: {},
    image: IMAGE,
  }),
  ...overrides,
});

const emptyCategory = () =>
  categoryModel({ products: [], children: [], pagination: paginationFor(1, 1, hrefFor), pageTextHtml: null, image: null });

const searchModel = (overrides: Partial<SearchPageModel> = {}): SearchPageModel => ({
  ...buildSearchPageModel({
    query: 'confiture',
    total: 30,
    correctedTo: null,
    products: [product(1), product(3)],
    more: [product(4)],
    pagination: paginationFor(1, 2, (page) => (page > 1 ? `/search?q=confiture&page=${page}` : '/search?q=confiture')),
    texts: {},
    image: IMAGE,
  }),
  ...overrides,
});

async function render(component: unknown, model: unknown): Promise<string> {
  const container = await AstroContainer.create();
  return container.renderToString(component as never, { props: { model } });
}

/** An href as Astro writes it into an attribute. */
const attr = (href: string) => `href="${href.replaceAll('&', '&amp;')}"`;

function holdsTheCategoryContract(html: string, model: CategoryPageModel) {
  for (const link of model.breadcrumb) expect(html, link.text).toContain(attr(link.href));
  expect(html).toMatch(new RegExp(`<h1[^>]*>[\\s\\S]*?${model.name}[\\s\\S]*?</h1>`));
  if (model.description) expect(html).toContain(model.description);
  for (const link of model.children) expect(html, link.text).toContain(attr(link.href));
  for (const option of model.sort.options) expect(html, option.label).toContain(attr(option.href));
  for (const card of model.products) expect(html, card.name).toContain(attr(card.href));
}

function holdsThePagination(html: string, { first = false } = {}) {
  expect(html).toContain(`aria-label="${t('catalog.pagination.label')}"`);
  expect(html).toContain('aria-current="page"');
  if (!first) expect(html).toContain('rel="prev"');
  expect(html).toContain('rel="next"');
}

function announcesEmpty(html: string) {
  const status = /<[^>]+role="status"[^>]*>([\s\S]*?)<\//.exec(html);
  expect(status, 'no role="status" on the empty state').not.toBeNull();
  expect(status![1].trim().length).toBeGreaterThan(0);
}

const categoryTemplates: [string, unknown][] = [
  ['core', CoreCategoryPage],
  ...Object.entries(themeCategoryPages).map(([path, module]) => [themeOf(path), module.default] as [string, unknown]),
];
const searchTemplates: [string, unknown][] = [
  ['core', CoreSearchPage],
  ...Object.entries(themeSearchPages).map(([path, module]) => [themeOf(path), module.default] as [string, unknown]),
];

describe('the category page contract (ticket #312)', () => {
  it.each(categoryTemplates)('%s draws every link the model built', async (_, template) => {
    const model = categoryModel();
    const html = await render(template, model);
    holdsTheCategoryContract(html, model);
    holdsThePagination(html);
    expect(html).toMatch(/class="[^"]*markdown-content[^"]*"[^>]*>\s*<p>Le <strong>chaudron<\/strong> de cuivre\.<\/p>/);
  });

  it.each(categoryTemplates)('%s announces an empty category, and draws no pagination', async (_, template) => {
    const html = await render(template, emptyCategory());
    announcesEmpty(html);
    expect(html).not.toContain(`aria-label="${t('catalog.pagination.label')}"`);
    expect(html).not.toContain('markdown-content');
  });

  it('a theme that draws its own page draws the category’s photo', async () => {
    for (const [path, module] of Object.entries(themeCategoryPages)) {
      const model = categoryModel();
      const html = await render(module.default, model);
      expect(html, themeOf(path)).toContain(`src="${model.image!.src}"`);
    }
  });

  it('the core’s page is the page as it was: no photo, the grid of cards', async () => {
    const model = categoryModel();
    const html = await render(CoreCategoryPage, model);
    expect(html).not.toContain(`src="${model.image!.src}"`);
    expect(html).toContain('class="grid grid-cols-2 gap-x-6 gap-y-12 lg:grid-cols-3"');
  });

  it('the route draws with the active theme’s template, or the core’s', () => {
    const own = Object.keys(themeCategoryPages).some((path) => themeOf(path) === resolveTheme().id);
    expect(themeDrawsCategoryPage).toBe(own);
    expect(CategoryPageTemplate === CoreCategoryPage).toBe(!own);
  });

  it('atelier draws its category as a price list, its witness', () => {
    expect(Object.keys(themeCategoryPages).map(themeOf)).toContain('atelier');
  });
});

describe('the search page contract (ticket #312)', () => {
  it.each(searchTemplates)('%s draws the query, the matches, the products around them and the pages', async (_, template) => {
    const model = searchModel();
    const html = await render(template, model);
    expect(html).toContain(model.query);
    expect(html).toMatch(/<form[^>]*method="GET"[^>]*action="\/search"[^>]*role="search"/);
    expect(html).toMatch(/<input[^>]*name="q"/);
    for (const card of [...model.products, ...model.more]) expect(html, card.name).toContain(attr(card.href));
    holdsThePagination(html, { first: true });
  });

  it.each(searchTemplates)('%s says what it corrected the query to', async (_, template) => {
    const html = await render(template, searchModel({ correctedTo: 'confitures' }));
    expect(html).toContain('confitures');
  });

  it.each(searchTemplates)('%s announces a search that found nothing', async (_, template) => {
    const html = await render(template, searchModel({ total: 0, products: [], more: [], pagination: paginationFor(1, 1, () => '/search') }));
    announcesEmpty(html);
  });

  it('the route draws with the active theme’s template, or the core’s', () => {
    const own = Object.keys(themeSearchPages).some((path) => themeOf(path) === resolveTheme().id);
    expect(themeDrawsSearchPage).toBe(own);
    expect(SearchPageTemplate === CoreSearchPage).toBe(!own);
  });
});
