import { saleContext } from '../../../features/products/saleContext';
import { saleCacheControl } from '../../../features/cache/public';
import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { getProductBySlug } from '../../../features/products/db';
import { listVariants, listExtras } from '../../../features/products/variants';
import { listCustomFields } from '../../../features/products/customFields';
import { categoriesForProduct } from '../../../features/categories/db';
import { toCatalogProduct } from '../../../features/catalog/serialize';
import { catalogJson, catalogPreflight } from '../../../features/catalog/http';
import { getConfig } from '../../../config';
import { publicOrigin } from '../../../features/http/origin';
import { addCacheTags, productCacheTags } from '../../../features/cache/tags';

export const prerender = false;

export const OPTIONS: APIRoute = () => catalogPreflight();

/** GET /api/products/:slug — one product as catalog JSON (with variants, extras
    and personalisation fields). 404 if missing/inactive. */
export const GET: APIRoute = async ({ params, url, locals }) => {
  const product = params.slug ? await getProductBySlug(env.DB, params.slug) : null;
  if (!product || product.active !== 1) {
    return catalogJson({ error: 'Product not found' }, 404);
  }
  const [cats, variants, extras, customFields] = await Promise.all([
    categoriesForProduct(env.DB, product.id),
    listVariants(env.DB, product.id),
    listExtras(env.DB, product.id),
    listCustomFields(env.DB, product.id),
  ]);
  const sale = saleContext(locals.settings);
  const response = catalogJson(
    toCatalogProduct(
      product,
      cats.map((c) => c.name),
      publicOrigin(url.origin, env.CANONICAL_ORIGIN),
      {
        // The prices paid today (ticket #316), in the shop's calendar.
        today: sale.today,
        variants,
        extras,
        customFields,
        imageBaseUrl: getConfig().images.baseUrl,
      },
    ),
  );
  addCacheTags(response.headers, productCacheTags([product.public_id]));
  const shortTtl = saleCacheControl([product], sale);
  if (shortTtl) response.headers.set('cache-control', shortTtl);
  return response;
};
