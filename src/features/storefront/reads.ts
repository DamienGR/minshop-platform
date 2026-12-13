import type { D1Database, D1PreparedStatement, D1Result } from '@cloudflare/workers-types';
import {
  ancestorsStatement,
  categoriesForProductStatement,
  countProductsInCategoryStatement,
  hasProductOrderStatement,
  listVisibleCategoriesStatement,
  productsInCategorySql,
  RELATED_PRODUCTS_SQL,
  type Category,
} from '../categories/db';
import {
  countProductsStatement,
  listProductImagesStatement,
  listProductsSql,
  type ProductImageRow,
} from '../products/db';
import { cardVariantsForIdsSql, withCardVariants, type ListedProduct } from '../products/cardVariants';
import { priceHistoryColumn } from '../products/sale';
import {
  listExtrasStatement,
  listProductOptionsStatement,
  listVariantsStatement,
  type ProductExtra,
  type ProductOption,
  type ProductVariant,
} from '../products/variants';
import { listCustomFieldsStatement } from '../products/customFields';
import { themeTextMap, themeTextsStatement } from '../themeTexts/db';
import { homeSelectionProductsStatement, homeSelectionRowsStatement } from '../homeSelections/db';
import type { HomeSelectionRow } from '../homeSelections/selections';
import type { ThemeHomeSelection } from './models';
import type { ProductCustomField } from '../products/customization';
import { parseStoreSettings, STORE_SETTINGS_SQL, type StoreSettings } from '../settings/db';
import { groupMenus, MENU_ITEMS_SQL, type MenuItemRow, type Menus } from '../navigation/db';

/**
 * The storefront's page reads, one `db.batch()` each.
 *
 * CPU, not latency, is why. On the Workers Free plan a request has 10 ms of
 * CPU, and every D1 call spends some of it in the isolate — the statement
 * serialised, the binding's fetch, its trace span, the rows parsed back. The
 * certification measured it (étape 6, the built Worker under V8's profiler):
 * a product page made seven D1 calls, and those calls were about 60 % of its
 * warm CPU; sent as one batch, the page fell from 13 to 8 ms. A batch is one
 * call whatever it holds, and its statements run in order in one transaction —
 * harmless for reads.
 *
 * What a batch cannot do is feed one statement's answer to the next. So the
 * row a page is ABOUT (the product, the category) stays its own read, and a
 * listing fetches the page that was ASKED for: when `?page=` is past the end,
 * the loader clamps and reads the last page again — the one case that costs
 * a second call.
 */

const rows = <T>(result: D1Result | undefined): T[] => (result?.results ?? []) as T[];
const count = (result: D1Result | undefined): number =>
  ((result?.results?.[0] as { n?: number } | undefined)?.n ?? 0);

export interface DocumentRows {
  settings: StoreSettings;
  menus: Menus;
  /** What the merchant wrote over the theme's texts; empty, unread, when the
   *  theme declares none (tickets #165, #225). */
  themeTexts: Map<string, string>;
}

/**
 * What every storefront document reads before it renders, in the middleware:
 * the settings, the header and footer menus and, for a theme that declares
 * texts, what the merchant wrote over them — the shell prints them on every
 * route, the home and the product page too (ticket #225). One call, so /cart,
 * /checkout, /account, /order and /pay, which are never edge-cached, pay one
 * round trip whatever the theme.
 */
export async function readDocumentRows(
  db: D1Database,
  { themeTexts, titleMarks }: { themeTexts: boolean; titleMarks: readonly string[] },
): Promise<DocumentRows> {
  const [settingsRows, menuRows, texts] = await db.batch([
    db.prepare(STORE_SETTINGS_SQL),
    db.prepare(MENU_ITEMS_SQL),
    ...(themeTexts ? [themeTextsStatement(db)] : []),
  ]);
  const settings = parseStoreSettings(rows<{ key: string; value: string }>(settingsRows));
  return {
    settings,
    menus: groupMenus(rows<MenuItemRow>(menuRows), settings.homePage, titleMarks),
    themeTexts: texts ? themeTextMap(rows<{ key: string; value: string }>(texts)) : new Map(),
  };
}

export interface ProductPageRows {
  /** What the product's reduction is compared with (ticket #316), as the
   *  cards read it; null while none may be in force. */
  priceHistory: string | null;
  categories: Category[];
  variants: ProductVariant[];
  /** Its axes' names (ADR 0041): none, one or two rows. */
  options: ProductOption[];
  extras: ProductExtra[];
  /** The free-text fields the buyer fills in (ticket #125). */
  customFields: ProductCustomField[];
  images: ProductImageRow[];
  /** Active products sharing a category, newest first, up to `relatedLimit`,
   *  each with its card variants. */
  related: ListedProduct[];
  /** Every category a visitor can see: the product's breadcrumb walks it up
   *  from its own (ticket #279). A few rows, in the same call. */
  tree: Category[];
}

/** Everything a product page reads once its product is known. */
export async function readProductPageRows(
  db: D1Database,
  productId: number,
  relatedLimit: number,
): Promise<ProductPageRows> {
  const [history, categories, variants, options, extras, customFields, images, related, tree] = await db.batch([
    db.prepare(`SELECT ${priceHistoryColumn('p')} AS history FROM products p WHERE p.id = ?`).bind(productId),
    categoriesForProductStatement(db, productId),
    listVariantsStatement(db, productId),
    listProductOptionsStatement(db, productId),
    listExtrasStatement(db, productId),
    listCustomFieldsStatement(db, productId),
    listProductImagesStatement(db, productId),
    db.prepare(withCardVariants(RELATED_PRODUCTS_SQL, 'created_at DESC')).bind(productId, relatedLimit),
    listVisibleCategoriesStatement(db),
  ]);
  return {
    priceHistory: rows<{ history: string | null }>(history)[0]?.history ?? null,
    categories: rows<Category>(categories),
    variants: rows<ProductVariant>(variants),
    options: rows<ProductOption>(options),
    extras: rows<ProductExtra>(extras),
    customFields: rows<ProductCustomField>(customFields),
    images: rows<ProductImageRow>(images),
    related: rows<ListedProduct>(related),
    tree: rows<Category>(tree),
  };
}

export interface ListingQuery {
  pageSize: number;
  offset: number;
  /** A clause from features/products/sort.ts — never request input. */
  order: string;
}

/** One page of the catalogue as cards read it — the variants included. */
export function catalogPageStatement(
  db: D1Database,
  { pageSize, offset, order }: ListingQuery,
): D1PreparedStatement {
  return db.prepare(withCardVariants(listProductsSql(order), order)).bind(pageSize, offset);
}

/** A product row in stock: through its active variants when it has any —
 *  the variant is the unit sold — else through its own count. */
const IN_STOCK = `CASE
    WHEN EXISTS (SELECT 1 FROM product_variants v WHERE v.product_id = products.id AND v.active = 1)
    THEN EXISTS (SELECT 1 FROM product_variants v WHERE v.product_id = products.id AND v.active = 1 AND v.stock > 0)
    ELSE products.stock > 0
  END`;

/**
 * The product the catalog puts forward (ticket #164), as one statement of the
 * catalog batch: the merchant's choice while it is active; else the newest
 * product in stock; else the newest. Three arms in that order and one row:
 * SQLite stops at the first that answers, so a chosen product costs one
 * lookup, and the fallback walks the newest-first index only as far as the
 * first product it can sell — an empty or sold-out catalogue is the one case
 * that reads it all.
 *
 * Product 0 does not exist, so a shop that chose nothing binds 0.
 */
export function featuredProductStatement(db: D1Database, chosenId: number | null): D1PreparedStatement {
  const newest = 'ORDER BY created_at DESC, id DESC LIMIT 1';
  const candidates = `SELECT * FROM (
      SELECT * FROM products WHERE id = ?1 AND active = 1
      UNION ALL
      SELECT * FROM (SELECT * FROM products WHERE active = 1 AND ${IN_STOCK} ${newest})
      UNION ALL
      SELECT * FROM (SELECT * FROM products WHERE active = 1 ${newest})
    ) LIMIT 1`;
  return db.prepare(withCardVariants(candidates)).bind(chosenId ?? 0);
}

export interface CatalogRows {
  total: number;
  /** The categories a visitor can see (ticket #240): a hidden one, and every
   *  category under it, never reaches a theme. */
  categories: Category[];
  products: ListedProduct[];
  /** The product put forward, or null for an empty catalogue. */
  featured: ListedProduct | null;
  /** What the merchant chose for the home's rows (ticket #313), and each
   *  row's products by key; empty unless the query named rows. */
  selectionRows: HomeSelectionRow[];
  selectionProducts: Map<string, ListedProduct[]>;
}

/** The catalogue: its size, the category list, one page of products, and the
 *  product it puts forward. */
export async function readCatalogRows(
  db: D1Database,
  query: ListingQuery & {
    featuredProductId?: number | null;
    /** The home's rows to read (ticket #313): the active theme's, on the home
     *  only. One statement for the choices and one per row, in this batch. */
    selections?: readonly ThemeHomeSelection[];
  },
): Promise<CatalogRows> {
  const selections = query.selections ?? [];
  // The theme's texts are not read here any more: the middleware's batch
  // already holds them for the shell (readDocumentRows, ticket #225).
  const [total, categories, products, featured, chosen, ...rowProducts] = await db.batch([
    countProductsStatement(db),
    listVisibleCategoriesStatement(db),
    catalogPageStatement(db, query),
    featuredProductStatement(db, query.featuredProductId ?? null),
    ...(selections.length > 0
      ? [
          homeSelectionRowsStatement(db),
          ...selections.map((selection) => homeSelectionProductsStatement(db, selection.key, selection.limit)),
        ]
      : []),
  ]);
  return {
    total: count(total),
    categories: rows<Category>(categories),
    products: rows<ListedProduct>(products),
    featured: rows<ListedProduct>(featured)[0] ?? null,
    selectionRows: chosen ? rows<HomeSelectionRow>(chosen) : [],
    selectionProducts: new Map(
      selections.map((selection, index) => [selection.key, rowProducts[index] ? rows<ListedProduct>(rowProducts[index]) : []]),
    ),
  };
}

/** One page of a category as cards read it — the variants included. */
export function categoryPageStatement(
  db: D1Database,
  categoryId: number,
  { pageSize, offset, order }: ListingQuery,
): D1PreparedStatement {
  return db
    .prepare(withCardVariants(productsInCategorySql(order), order))
    .bind(categoryId, pageSize, offset);
}

/** What a card reads besides its row: its variants and its second photo. */
export interface CardColumns {
  card_variants: string | null;
  card_second_image: string | null;
  card_price_history: string | null;
  card_option2_name: string | null;
}

/**
 * Card variants and second photos for products a search provider found, keyed
 * by product id — one statement for the whole page. Providers write their own
 * queries (FTS5, Vectorize), so their rows cannot carry the columns; this is
 * the one listing that pays a second call, and only when it has results.
 */
export async function readCardVariants(
  db: D1Database,
  productIds: number[],
): Promise<Map<number, CardColumns>> {
  const ids = [...new Set(productIds)];
  if (ids.length === 0) return new Map();
  const { results } = await db
    .prepare(cardVariantsForIdsSql(ids.length))
    .bind(...ids)
    .all<{ id: number } & CardColumns>();
  return new Map(
    (results ?? []).map((row) => [
      row.id,
      {
        card_variants: row.card_variants,
        card_second_image: row.card_second_image,
        card_price_history: row.card_price_history,
        card_option2_name: row.card_option2_name,
      },
    ]),
  );
}

/** A category page: its trail, the category list, its size, one page of
 *  products, and whether the merchant ordered them (ticket #239) — which the
 *  page learns only here, so a sort is chosen before it (`parseCategorySortQuery`). */
export async function readCategoryRows(
  db: D1Database,
  categoryId: number,
  { pageSize, offset, order }: ListingQuery,
): Promise<{
  trail: Category[];
  categories: Category[];
  total: number;
  products: ListedProduct[];
  ordered: boolean;
}> {
  const [trail, categories, total, products, ordered] = await db.batch([
    ancestorsStatement(db, categoryId),
    listVisibleCategoriesStatement(db),
    countProductsInCategoryStatement(db, categoryId),
    categoryPageStatement(db, categoryId, { pageSize, offset, order }),
    hasProductOrderStatement(db, categoryId),
  ]);
  return {
    trail: rows<Category>(trail),
    categories: rows<Category>(categories),
    total: count(total),
    products: rows<ListedProduct>(products),
    ordered: count(ordered) > 0,
  };
}
