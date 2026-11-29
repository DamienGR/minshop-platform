import { catalogPath } from '../settings/home';

/**
 * Every URL the sitemap should list, in order.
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
 * Here rather than in `src/pages/sitemap.xml.ts` so its test can sit beside it:
 * Astro makes a route of every file under src/pages, a test included.
 */
export function sitemapLocs(
  origin: string,
  homePage: string | null | undefined,
  data: {
    categories: { slug: string }[];
    products: { slug: string }[];
    pages: { slug: string }[];
  },
  options: { showcase?: boolean } = {},
): string[] {
  const catalog = catalogPath(homePage);
  return [
    `${origin}${catalog}`,
    ...(options.showcase && catalog === '/' ? [`${origin}/products`] : []),
    ...data.categories.map((c) => `${origin}/categories/${c.slug}`),
    ...data.products.map((p) => `${origin}/products/${p.slug}`),
    // Published pages only — drafts must not be discoverable.
    ...data.pages.map((p) => `${origin}/pages/${p.slug}`),
  ];
}
