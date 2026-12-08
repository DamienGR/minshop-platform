import type { D1Database } from '@cloudflare/workers-types';
import { catalogPath } from '../settings/home';

/** One `<url>` of the sitemap: its address and, when known, its last change. */
export interface SitemapEntry {
  loc: string;
  /** W3C datetime (`2026-11-30T20:41:45Z`), or absent: no date rather than a
   *  wrong one (ticket #277). */
  lastmod?: string;
}

/** What the sitemap reads: each row with the date its page last changed
 *  (migration 0067), and which product is in which category. */
export interface SitemapData {
  categories: { id?: number; slug: string; parent_id?: number | null; updated_at?: string | null }[];
  products: { id?: number; slug: string; updated_at?: string | null }[];
  pages: { slug: string; updated_at?: string | null }[];
  /** Every product's category links, inactive products included: a product
   *  leaving a category's grid is a change of that page. */
  links?: { product_id: number; category_id: number; updated_at: string | null }[];
  /** The latest date of any product, inactive ones included: the list's. */
  productsUpdatedAt?: string | null;
}

/**
 * Every URL the sitemap should list, in order, each with its `<lastmod>`.
 *
 * The catalog is included at whichever address it actually lives at. When the
 * home page has been pointed at a page or product, `/` renders that target and
 * canonicals to it — so listing `/` would put a non-canonical duplicate in the
 * sitemap (the target is already listed on its own URL), while the real catalog
 * at `/products` would be missing entirely.
 *
 * A theme that draws a showcase at `/` (ticket #274) keeps the list at
 * `/products`, its own canonical then: both are listed.
 *
 * The dates (ticket #277) come from the rows, never from the deploy or the
 * request, so a redeploy changes none of them:
 * - a page: its `updated_at`;
 * - a product: its own, or one of its categories' when later (its trail and
 *   its links name them);
 * - a category: its own, or the latest of the products its page lists, its
 *   sub-categories' included;
 * - the list at `/` or `/products`: the latest of any product.
 * A row without a date since migration 0067 gets no `<lastmod>`.
 *
 * Here rather than in `src/pages/sitemap.xml.ts` so its test can sit beside it:
 * Astro makes a route of every file under src/pages, a test included.
 */
export function sitemapLocs(
  origin: string,
  homePage: string | null | undefined,
  data: SitemapData,
  options: { showcase?: boolean } = {},
): SitemapEntry[] {
  const catalog = catalogPath(homePage);
  const listDate = lastmod(data.productsUpdatedAt);
  const categoryDates = new Map(data.categories.map((c) => [c.id, c.updated_at ?? null]));

  // A category's own products, then rolled up its branch: its page lists its
  // sub-categories' products too.
  const productsDateOf = new Map<number, string | null>();
  for (const link of data.links ?? []) {
    productsDateOf.set(link.category_id, latest(productsDateOf.get(link.category_id), link.updated_at));
  }
  const children = new Map<number | null, number[]>();
  for (const c of data.categories) {
    if (c.id == null) continue;
    const parent = c.parent_id ?? null;
    children.set(parent, [...(children.get(parent) ?? []), c.id]);
  }
  const branchDate = (id: number, seen = new Set<number>()): string | null => {
    if (seen.has(id)) return null;
    seen.add(id);
    let date = productsDateOf.get(id) ?? null;
    for (const child of children.get(id) ?? []) date = latest(date, branchDate(child, seen));
    return date;
  };

  const productCategoryDate = new Map<number, string | null>();
  for (const link of data.links ?? []) {
    // Only the categories on the storefront: a hidden one names nothing.
    if (!categoryDates.has(link.category_id)) continue;
    productCategoryDate.set(
      link.product_id,
      latest(productCategoryDate.get(link.product_id), categoryDates.get(link.category_id)),
    );
  }

  return [
    entry(`${origin}${catalog}`, listDate),
    ...(options.showcase && catalog === '/' ? [entry(`${origin}/products`, listDate)] : []),
    ...data.categories.map((c) =>
      entry(
        `${origin}/categories/${c.slug}`,
        lastmod(latest(c.updated_at, c.id == null ? null : branchDate(c.id))),
      ),
    ),
    ...data.products.map((p) =>
      entry(
        `${origin}/products/${p.slug}`,
        lastmod(latest(p.updated_at, p.id == null ? null : productCategoryDate.get(p.id))),
      ),
    ),
    // Published pages only — drafts must not be discoverable.
    ...data.pages.map((p) => entry(`${origin}/pages/${p.slug}`, lastmod(p.updated_at))),
  ];
}

const entry = (loc: string, date: string | undefined): SitemapEntry => (date ? { loc, lastmod: date } : { loc });

/** The later of two stored dates. They share SQLite's `YYYY-MM-DD HH:MM:SS`,
 *  which sorts as text. */
function latest(a: string | null | undefined, b: string | null | undefined): string | null {
  if (!a) return b ?? null;
  if (!b) return a;
  return a > b ? a : b;
}

/**
 * A stored UTC date as the sitemap writes it: `2026-11-30T20:41:45Z`. SQLite's
 * `datetime('now')` has no zone and is UTC; anything else that does not read
 * as a date gives none.
 */
export function lastmod(stored: string | null | undefined): string | undefined {
  const match = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})(?:\.\d+)?Z?$/.exec((stored ?? '').trim());
  return match ? `${match[1]}T${match[2]}Z` : undefined;
}

/** The `<urlset>` document. Addresses are built from URL-safe slugs and the
 *  canonical origin, and escaped anyway: a sitemap that does not parse is
 *  dropped whole. */
export function sitemapXml(entries: SitemapEntry[]): string {
  const xml = (value: string) =>
    value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const urls = entries.map(
    (e) => `  <url><loc>${xml(e.loc)}</loc>${e.lastmod ? `<lastmod>${e.lastmod}</lastmod>` : ''}</url>`,
  );
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.join('\n')}
</urlset>
`;
}

/**
 * The two reads behind the dates that are not a row's own, in one batch: the
 * category links with their product's date, and the latest product date. The
 * sitemap already reads every product; the links are one or two rows each.
 */
export async function readSitemapDates(
  db: D1Database,
): Promise<Pick<SitemapData, 'links' | 'productsUpdatedAt'>> {
  const [links, latestProduct] = await db.batch([
    db.prepare(
      `SELECT pc.product_id, pc.category_id, p.updated_at
         FROM product_categories pc JOIN products p ON p.id = pc.product_id`,
    ),
    db.prepare('SELECT MAX(updated_at) AS updated_at FROM products'),
  ]);
  return {
    links: (links.results ?? []) as NonNullable<SitemapData['links']>,
    productsUpdatedAt: ((latestProduct.results ?? [])[0] as { updated_at: string | null } | undefined)?.updated_at ?? null,
  };
}
