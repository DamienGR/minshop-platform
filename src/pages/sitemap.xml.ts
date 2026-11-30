import type { APIRoute } from 'astro';
import { PUBLIC_CACHE_CONTROL } from '../features/cache/public';
import { env } from 'cloudflare:workers';
import { listProducts, countProducts } from '../features/products/db';
import { listVisibleCategories } from '../features/categories/db';
import { listPublishedPages } from '../features/pages/db';
import { publicOrigin } from '../features/http/origin';
import { readSitemapDates, sitemapLocs, sitemapXml } from '../features/seo/sitemap';
import { activeHomeShowcase } from '../features/storefront/activeShowcase';

export const prerender = false;

// Dynamic sitemap: storefront + every active product, visible category, and
// published page, each with the date its page last changed (ticket #277).
export const GET: APIRoute = async ({ url, locals }) => {
  const origin = publicOrigin(url.origin, env.CANONICAL_ORIGIN);
  const total = await countProducts(env.DB);
  const products = total > 0 ? await listProducts(env.DB, total, 0) : [];
  const categories = await listVisibleCategories(env.DB);
  const pages = await listPublishedPages(env.DB);
  const { links, productsUpdatedAt } = await readSitemapDates(env.DB);

  const entries = sitemapLocs(
    origin,
    locals.settings?.homePage,
    { categories, products, pages, links, productsUpdatedAt },
    { showcase: activeHomeShowcase },
  );
  const body = sitemapXml(entries);

  return new Response(body, {
    headers: {
      'content-type': 'application/xml; charset=utf-8',
      'cache-control': PUBLIC_CACHE_CONTROL,
    },
  });
};
