import type { D1Database } from '@cloudflare/workers-types';
import { childrenOf, type Category } from '../categories/db';
import {
  orderByClause,
  parseStoreSortQuery,
  STORE_SORTS,
  type CategorySortQuery,
} from '../products/sort';
import { t } from '../i18n';
import { MAX_PUBLIC_PAGE, paginate, queryHref, requestedPage } from '../../pagination';
import { catalogPageStatement, readCatalogRows } from './reads';
import type { ListedProduct } from '../products/cardVariants';
import { addCacheTags, productCacheTags } from '../cache/tags';
import type { ImageDelivery } from '../products/image';
import { buildProductCard, buildStorefrontImage, type StorefrontImageOptions } from './productCard';
import type { SaleContext } from '../products/sale';
import { saleCacheControl } from '../cache/public';
import type {
  CatalogPageModel,
  StorefrontPaginationItem,
  StorefrontCategory,
  StorefrontPaginationModel,
  StorefrontSortModel,
  ThemeHomeSelection,
  ThemeText,
} from './models';
import { resolveHomeSelections } from '../homeSelections/selections';

/**
 * The catalog loader.
 *
 * Everything a catalog template must not do lives here: parsing and bounding
 * query input, reading D1, tagging the response for cache invalidation, and
 * constructing URLs that keep the catalog's query semantics intact. The template
 * receives a finished model and decides only how it looks.
 */

const PAGE_SIZE = 24;

/** Matches the card slot in the default three-column grid. */
const CARD_SIZES = '(min-width: 1024px) 352px, calc(50vw - 36px)';

/** The product put forward is a home's hero: the product page's own slot. */
const FEATURED_SIZES = '(min-width: 768px) 528px, calc(100vw - 48px)';

/**
 * Sort links deliberately drop `page`: changing the ordering while holding page
 * 7 lands the shopper in the middle of a list they have not seen.
 *
 * They always carry an explicit `sort` and `dir`, including the defaults — so
 * the default option links to `?sort=newest&dir=desc` rather than to the bare
 * path. That is pre-existing behavior, preserved here deliberately; the bare
 * path renders the same list, which is a duplicate-URL question worth revisiting
 * separately rather than changing inside an extraction.
 */
export function buildSortModel(base: string, sort: string, dir: 'asc' | 'desc'): StorefrontSortModel {
  return {
    options: STORE_SORTS.map((option) => {
      const current = sort === option.sort;
      // Re-clicking the active field flips it; an inactive field applies its own
      // natural direction (price ascending, newest descending).
      const nextDir = current ? (dir === 'asc' ? 'desc' : 'asc') : option.dir;
      return {
        label: option.label,
        href: queryHref(base, { sort: option.sort, dir: nextDir }),
        current,
        direction: current ? dir : null,
      };
    }),
  };
}

/**
 * A category page's sort links (ticket #239). A category the merchant ordered
 * offers « Par défaut » first: the bare path, no arrow, no reverse. One with
 * no order offers the storefront's three, and its bare path — the same rows
 * (`MANUAL_ORDER`) — reads as what it is, Nouveautés ↓.
 */
export function buildCategorySortModel(
  base: string,
  { sort, dir }: CategorySortQuery,
  ordered: boolean,
): StorefrontSortModel {
  if (!ordered) return buildSortModel(base, sort === 'manual' ? 'newest' : sort, sort === 'manual' ? 'desc' : dir);
  const { options } = buildSortModel(base, sort, dir);
  return {
    options: [
      { label: t('catalog.sort.default'), href: base, current: sort === 'manual', direction: null },
      ...options,
    ],
  };
}

/**
 * The query a category page's own links keep — its pagination — for the sort
 * it shows (ticket #239). The bare path is « Par défaut » on a category the
 * merchant ordered and Nouveautés ↓ on another, so only there may an explicit
 * `sort=newest` be dropped.
 */
export function categorySortParams(
  { sort, dir }: CategorySortQuery,
  ordered: boolean,
): { sort?: string; dir?: string } {
  if (sort === 'manual') return {};
  return {
    sort: sort === 'newest' && !ordered ? undefined : sort,
    dir: dir === 'desc' ? undefined : dir,
  };
}

/** Compact page list with gaps, e.g. 1 … 4 5 6 … 20. */
function windowed(current: number, total: number): (number | null)[] {
  const keep = new Set<number>([1, total, current, current - 1, current + 1]);
  const pages = [...keep].filter((p) => p >= 1 && p <= total).sort((a, b) => a - b);
  const out: (number | null)[] = [];
  let previous = 0;
  for (const page of pages) {
    if (page - previous > 1) out.push(null);
    out.push(page);
    previous = page;
  }
  return out;
}

export function buildPaginationModel(
  base: string,
  page: number,
  totalPages: number,
  sort: string,
  dir: 'asc' | 'desc',
): StorefrontPaginationModel {
  // Defaults are omitted from the query so page 1 of the default sort is the
  // bare path — the same URL the canonical points at.
  const hrefFor = (target: number) =>
    queryHref(base, {
      sort: sort === 'newest' ? undefined : sort,
      dir: dir === 'desc' ? undefined : dir,
      page: target > 1 ? target : undefined,
    });
  return paginationFor(page, totalPages, hrefFor);
}

/**
 * Any listing's page links, from the one function that writes its URLs: the
 * catalogue's, a category's (its sort kept, ticket #239) or a search's (its
 * query kept). What `<CatalogPagination>` draws (ticket #312).
 */
export function paginationFor(
  page: number,
  totalPages: number,
  hrefFor: (page: number) => string,
): StorefrontPaginationModel {
  const items: StorefrontPaginationItem[] =
    totalPages > 1
      ? windowed(page, totalPages).map((target) => ({
          page: target,
          href: target === null ? null : hrefFor(target),
          current: target === page,
        }))
      : [];

  return {
    page,
    totalPages,
    prevHref: page > 1 ? hrefFor(page - 1) : null,
    nextHref: page < totalPages ? hrefFor(page + 1) : null,
    items,
  };
}

/**
 * The top-level categories, each with its image, its description and its
 * sub-categories (ticket #158). Built from the list the page already read —
 * the whole tree is one statement in the catalog batch, so a theme writing
 * "Sacs à dos · Se débarbouiller · Accessoires" under a category costs nothing.
 */
export function buildCatalogCategories(
  categories: Category[],
  image: StorefrontImageOptions,
): StorefrontCategory[] {
  const link = (category: Category) => ({ text: category.name, href: `/categories/${category.slug}` });
  return childrenOf(categories, null).map((category) => ({
    ...link(category),
    description: category.description ?? null,
    image: category.image_key ? buildStorefrontImage(category.image_key, category.name, image) : null,
    children: childrenOf(categories, category.id).map(link),
  }));
}

/**
 * Which route a catalog is rendered at (ticket #84). The list is mounted at
 * `/` and at `/products` only (ProductList.astro), and `/` renders it only when
 * it IS the home: a home pointed at a page or a product is a rewrite to that
 * page, never this list. So the path alone says which one this is.
 */
export function catalogRoute(base: string): CatalogPageModel['route'] {
  return base === '/' ? 'home' : 'products';
}

export interface CatalogPageOptions {
  /** The path currently rendering — sort and page links stay on it, so the
   *  catalog works at both `/` and `/products` without hardcoding either. */
  base: string;
  searchParams: URLSearchParams;
  /** Response headers, so product cache tags are attached where they belong. */
  responseHeaders: Headers;
  imageBaseUrl: string;
  delivery: ImageDelivery | undefined;
  /** The store's configured currency, for price display. */
  currency: string;
  /** Today in the shop's calendar, for the reductions (ticket #316). */
  sale: SaleContext;
  eyebrow: string;
  heading: string;
  /** The merchant's choice (Admin → Réglages, ticket #164), from the settings
   *  the request already holds; null for the automatic one. */
  featuredProductId?: number | null;
  /** The theme's texts, already resolved from what middleware read for the
   *  shell (`requestThemeTexts()`, ticket #225): the catalogue reads none of
   *  its own. `{}` when the theme declares none. */
  texts?: Record<string, ThemeText>;
  /** The rows the active theme declares for the home (ticket #313), read on
   *  the home only, in the catalogue's batch; `/products` reads none. */
  selections?: readonly ThemeHomeSelection[];
}

export async function loadCatalogPage(
  db: D1Database,
  options: CatalogPageOptions,
): Promise<CatalogPageModel> {
  const { sort, dir } = parseStoreSortQuery(
    options.searchParams.get('sort'),
    options.searchParams.get('dir'),
  );
  const order = orderByClause(sort, dir);

  // One batch for the count, the categories and the page ASKED for; only a
  // page past the end, clamped to the last one, costs a second read.
  const asked = requestedPage(options.searchParams, MAX_PUBLIC_PAGE);
  const route = catalogRoute(options.base);
  const selections = route === 'home' ? (options.selections ?? []) : [];
  const read = await readCatalogRows(db, {
    pageSize: PAGE_SIZE,
    offset: (asked - 1) * PAGE_SIZE,
    order,
    featuredProductId: options.featuredProductId ?? null,
    selections,
  });
  const { total, categories } = read;
  const { page, offset, totalPages } = paginate(
    options.searchParams,
    total,
    PAGE_SIZE,
    MAX_PUBLIC_PAGE,
  );
  const products =
    page === asked
      ? read.products
      : ((await catalogPageStatement(db, { pageSize: PAGE_SIZE, offset, order }).all<ListedProduct>()).results ?? []);

  // A row's product sold out or retired purges the home with it.
  const selected = [...read.selectionProducts.values()].flat();
  // A reduction among them that changes tonight shortens the page's shared
  // TTL to midnight (ticket #316): no write purges it then.
  const shortTtl = saleCacheControl(
    [...products, ...(read.featured ? [read.featured] : []), ...selected],
    options.sale,
  );
  if (shortTtl) options.responseHeaders.set('cache-control', shortTtl);
  addCacheTags(
    options.responseHeaders,
    productCacheTags(
      [...products, ...(read.featured ? [read.featured] : []), ...selected].map((product) => product.public_id),
    ),
  );
  const card = (product: ListedProduct) =>
    buildProductCard(product, {
      baseUrl: options.imageBaseUrl,
      delivery: options.delivery,
      currency: options.currency,
      sale: options.sale,
      sizes: CARD_SIZES,
    });

  return {
    route,
    eyebrow: options.eyebrow,
    heading: options.heading,
    categories: buildCatalogCategories(categories, {
      baseUrl: options.imageBaseUrl,
      delivery: options.delivery,
      sizes: CARD_SIZES,
    }),
    products: products.map((product, index) =>
      buildProductCard(product, {
        baseUrl: options.imageBaseUrl,
        delivery: options.delivery,
        currency: options.currency,
        sale: options.sale,
        sizes: CARD_SIZES,
        // Only the first card is the page's likely LCP image.
        priority: index === 0,
      }),
    ),
    // Priority too: a theme that puts it forward puts it at the top, where it
    // is the likely LCP image; one that does not render it fetches nothing.
    featured: read.featured
      ? buildProductCard(read.featured, {
          baseUrl: options.imageBaseUrl,
          delivery: options.delivery,
          currency: options.currency,
          sale: options.sale,
          sizes: FEATURED_SIZES,
          priority: true,
        })
      : null,
    texts: options.texts ?? {},
    selections: resolveHomeSelections(
      selections,
      read.selectionRows,
      new Map([...read.selectionProducts].map(([key, rows]) => [key, rows.map(card)])),
    ),
    sort: buildSortModel(options.base, sort, dir),
    pagination: buildPaginationModel(options.base, page, totalPages, sort, dir),
  };
}
