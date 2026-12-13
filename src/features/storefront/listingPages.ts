import type { Category } from '../categories/db';
import { t } from '../i18n';
import { buildProductCard, buildStorefrontImage, type StorefrontImageOptions } from './productCard';
import type { SaleContext } from '../products/sale';
import type {
  CategoryPageModel,
  SearchPageModel,
  StorefrontLink,
  StorefrontPaginationModel,
  StorefrontSortModel,
  ThemeText,
} from './models';

/**
 * The category and search pages' models (ticket #312).
 *
 * The routes keep what a template must not do: the 404, the reads, the cache
 * tags, the canonical and the JSON-LD. What they hand the template, the
 * theme's `CategoryPage.astro` / `SearchPage.astro` or the core's own, is
 * built here from rows already read, so the two pages receive finished models
 * the way `Catalog.astro` does. Pure: no D1, no env.
 */

/** The card slot of the core's three-column grid, as the catalogue sizes it. */
export const LISTING_CARD_SIZES = '(min-width: 1024px) 352px, calc(50vw - 36px)';

/** A category's photo at the head of its page spans the page. */
const CATEGORY_IMAGE_SIZES = '(min-width: 1200px) 1152px, calc(100vw - 48px)';

/** What a page's images need: the store's delivery, and its currency for prices. */
export interface ListingImageOptions extends Pick<StorefrontImageOptions, 'baseUrl' | 'delivery'> {
  currency: string;
  /** Today in the shop's calendar, for the reductions (ticket #316). */
  sale: SaleContext;
}

type CardRow = Parameters<typeof buildProductCard>[0];
type Named = Pick<Category, 'name' | 'slug'>;

const categoryLink = (category: Named): StorefrontLink => ({
  text: category.name,
  href: `/categories/${category.slug}`,
});

/** One page of cards; only the first one is the page's likely LCP image. */
function cards(rows: CardRow[], options: ListingImageOptions, firstIsPriority: boolean) {
  return rows.map((row, i) =>
    buildProductCard(row, {
      baseUrl: options.baseUrl,
      delivery: options.delivery,
      currency: options.currency,
      sale: options.sale,
      sizes: LISTING_CARD_SIZES,
      priority: firstIsPriority && i === 0,
    }),
  );
}

export interface CategoryPageInput {
  category: Pick<Category, 'name' | 'slug' | 'description' | 'image_key'>;
  /** From the top-level ancestor down to the category itself. */
  trail: Named[];
  children: Named[];
  /** Where « Boutique » leads: the catalogue, at / unless the home is elsewhere. */
  shopHref: string;
  products: CardRow[];
  sort: StorefrontSortModel;
  pagination: StorefrontPaginationModel;
  pageTextHtml: string | null;
  texts: Record<string, ThemeText>;
  image: ListingImageOptions;
}

export function buildCategoryPageModel(input: CategoryPageInput): CategoryPageModel {
  const { category } = input;
  return {
    breadcrumb: [{ text: t('shell.nav.store'), href: input.shopHref }, ...input.trail.map(categoryLink)],
    name: category.name,
    description: category.description ?? null,
    // At the head of the page when a theme draws it, so the likely LCP: the
    // core's own page does not draw it, and pays nothing for it.
    image: category.image_key
      ? buildStorefrontImage(category.image_key, category.name, {
          baseUrl: input.image.baseUrl,
          delivery: input.image.delivery,
          sizes: CATEGORY_IMAGE_SIZES,
          priority: true,
        })
      : null,
    children: input.children.map(categoryLink),
    products: cards(input.products, input.image, true),
    sort: input.sort,
    pagination: input.pagination,
    pageTextHtml: input.pageTextHtml,
    texts: input.texts,
  };
}

export interface SearchPageInput {
  query: string;
  total: number;
  correctedTo: string | null;
  products: CardRow[];
  /** Products from the same categories, topping up a short first page. */
  more: CardRow[];
  pagination: StorefrontPaginationModel;
  texts: Record<string, ThemeText>;
  image: ListingImageOptions;
}

export function buildSearchPageModel(input: SearchPageInput): SearchPageModel {
  return {
    query: input.query,
    total: input.total,
    correctedTo: input.correctedTo,
    products: cards(input.products, input.image, true),
    more: cards(input.more, input.image, false),
    pagination: input.pagination,
    texts: input.texts,
  };
}
