import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { getConfig } from '../../../../config';
import { parsePhoneProduct } from '../../../../features/mobile/form';
import { createPhoneProduct } from '../../../../features/mobile/products';
import { answer, refuse } from '../../../../features/mobile/respond';
import { indexProduct } from '../../../../features/search';
import { CACHE_TAG } from '../../../../features/cache/tags';
import { purgeCacheTags } from '../../../../features/cache/purge';

export const prerender = false;

/**
 * POST /api/admin/mobile/products — the phone's « Nouveau produit » (ADR 0037).
 *
 * Creates the product inactive, with the photos the phone already sent to the
 * library (`med_` IDs) and its variants, then sends the merchant to its page
 * in the section. Behind the admin's door like every /api/admin route.
 */
export const POST: APIRoute = async ({ request }) => {
  const form = await request.formData();
  const parsed = parsePhoneProduct(form, getConfig().currency);
  if ('error' in parsed) return refuse(request, { location: '/admin/mobile/new', error: parsed.error });

  const created = await createPhoneProduct(env.DB, parsed.data);
  if (!created.ok) return refuse(request, { location: '/admin/mobile/new', error: created.error });
  const { product } = created;

  // Keep the semantic-search index in step (no-op unless vector search is on),
  // never at the cost of the create.
  try {
    await indexProduct(product);
  } catch (err) {
    console.error('Search index (phone create) failed:', err);
  }
  // Inactive, it shows nowhere yet; purged as the desktop create purges, so
  // the two paths leave the cache the same.
  await purgeCacheTags([CACHE_TAG.catalog, ...(product.public_id ? [CACHE_TAG.product(product.public_id)] : [])]);

  const page = `/admin/mobile/products/${product.public_id}`;
  return answer(request, {
    location: `${page}?created=1`,
    body: { product: { id: product.public_id, name: product.name, active: false, url: page } },
  });
};
