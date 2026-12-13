import { saleContext } from '../../../features/products/saleContext';
import { saleCacheControl } from '../../../features/cache/public';
import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { listProducts, countProducts } from '../../../features/products/db';
import { categoriesForProducts } from '../../../features/categories/db';
import { getSearchProvider } from '../../../features/search';
import { toCatalogProduct } from '../../../features/catalog/serialize';
import { catalogJson, catalogPreflight } from '../../../features/catalog/http';
import { parseCatalogListQuery } from '../../../features/catalog/query';
import { getConfig } from '../../../config';
import { publicOrigin } from '../../../features/http/origin';
import { addCacheTags, productCacheTags } from '../../../features/cache/tags';
import { readCardVariants } from '../../../features/storefront/reads';
import { parseCardVariants } from '../../../features/products/cardVariants';

export const prerender = false;

export const OPTIONS: APIRoute = () => catalogPreflight();

/**
 * GET /api/products — machine-readable catalog for agents/tools.
 *   ?q=<query>      semantic/keyword search (uses the active search backend)
 *   ?limit=<1-100>  page size (default 24)
 *   ?offset=<n>     pagination offset
 * Returns active products only. Absolute image + product urls.
 */
export const GET: APIRoute = async ({ url, locals }) => {
  const { query: q, limit, offset } = parseCatalogListQuery(url.searchParams);
  const origin = publicOrigin(url.origin, env.CANONICAL_ORIGIN);

  let page;
  let total;
  if (q) {
    const result = await (await getSearchProvider()).search(q, { limit, offset });
    total = result.total;
    page = result.products;
  } else {
    page = await listProducts(env.DB, limit, offset);
    total = await countProducts(env.DB);
  }

  const imageBaseUrl = getConfig().images.baseUrl;
  const ids = page.map((p) => p.id);
  // The variants too, for the price the page shows (ticket #280) and the
  // availability: one statement for the page, as the search page reads them.
  const [categories, cardVariants] = await Promise.all([
    categoriesForProducts(env.DB, ids),
    readCardVariants(env.DB, ids),
  ]);
  // The prices paid today (ticket #316), in the shop's calendar.
  const sale = saleContext(locals.settings);
  const { today } = sale;
  const products = page.map((p) =>
    toCatalogProduct(
      p,
      (categories.get(p.id) ?? []).map((c) => c.name),
      origin,
      { today, imageBaseUrl, listedVariants: parseCardVariants(cardVariants.get(p.id)?.card_variants) },
    ),
  );

  const response = catalogJson({ products, total, limit, offset, query: q || null });
  addCacheTags(response.headers, productCacheTags(page.map((product) => product.public_id)));
  const shortTtl = saleCacheControl(page, sale);
  if (shortTtl) response.headers.set('cache-control', shortTtl);
  return response;
};
