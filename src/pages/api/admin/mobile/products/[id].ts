import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { getProductByPublicId, listProductImages, makeImagePrimary } from '../../../../../features/products/db';
import { listVariants } from '../../../../../features/products/variants';
import { parseMediaIds } from '../../../../../features/mobile/form';
import { attachPhonePhotos, setProductActive } from '../../../../../features/mobile/products';
import { answer, refuse } from '../../../../../features/mobile/respond';
import { getStoreSettings } from '../../../../../features/settings/db';
import { zonesRequireWeight } from '../../../../../features/shipping/calculator';
import { shippingFor } from '../../../../../features/shipping/effective';
import { parsePublicId } from '../../../../../features/ids/publicId';
import { CACHE_TAG } from '../../../../../features/cache/tags';
import { purgeCacheTags } from '../../../../../features/cache/purge';
import { t, tn } from '../../../../../features/i18n';

export const prerender = false;

/**
 * POST /api/admin/mobile/products/:id — a product, from the phone (ADR 0037).
 * :id is the prod_ public ID.
 *
 *   _action=attach   photos `photo[]` (med_) join the gallery; with `variant`
 *                    (var_), the first becomes that variant's photo
 *   _action=primary  gallery image `image_id` (pimg_) becomes the main photo
 *   _action=active   `active=1` puts the product on sale, `active=0` takes it off
 *
 * Its stock has its own route, beside this one (`./stock`).
 */
export const POST: APIRoute = async ({ request, params }) => {
  const publicId = parsePublicId(params.id, 'product');
  const product = publicId ? await getProductByPublicId(env.DB, publicId) : null;
  if (!publicId || !product) return new Response(t('admin.products.notFound'), { status: 404 });

  const page = `/admin/mobile/products/${publicId}`;
  const form = await request.formData();
  const action = form.get('_action');
  const purgeProduct = () => purgeCacheTags([CACHE_TAG.catalog, CACHE_TAG.product(publicId)]);

  if (action === 'attach') {
    const photos = parseMediaIds(form.getAll('photo'));
    if (photos.length === 0) return refuse(request, { location: page, error: t('admin.mobile.error.noPhotos'), fragment: 'photos' });
    let variantId: number | null = null;
    const rawVariant = String(form.get('variant') ?? '').trim();
    if (rawVariant) {
      const variantPublicId = parsePublicId(rawVariant, 'variant');
      const variant = variantPublicId
        ? (await listVariants(env.DB, product.id, true)).find((v) => v.public_id === variantPublicId)
        : undefined;
      if (!variant) return refuse(request, { location: page, error: t('admin.mobile.error.variantGone'), fragment: 'photos' });
      variantId = variant.id;
    }
    const attached = await attachPhonePhotos(env.DB, product.id, photos, variantId);
    if (!attached.ok) return refuse(request, { location: page, error: attached.error, fragment: 'photos' });
    await purgeProduct();
    return answer(request, {
      location: page,
      message: tn('admin.mobile.product.attached.one', 'admin.mobile.product.attached.other', photos.length),
      fragment: 'photos',
      body: { added: attached.added },
    });
  }

  if (action === 'primary') {
    const imagePublicId = parsePublicId(form.get('image_id'), 'productImage');
    const image = imagePublicId
      ? (await listProductImages(env.DB, product.id)).find((row) => row.public_id === imagePublicId)
      : undefined;
    if (!image) return refuse(request, { location: page, error: t('admin.products.error.imageNotFound'), fragment: 'photos' });
    await makeImagePrimary(env.DB, product.id, image.id);
    await purgeProduct();
    return answer(request, {
      location: page,
      message: t('admin.mobile.product.primaryDone'),
      fragment: 'photos',
      body: { primary: imagePublicId },
    });
  }

  if (action === 'active') {
    const active = form.get('active') === '1';
    if (active && product.requires_shipping === 1 && product.weight_grams === null) {
      // The product form's rule: a product on sale needs its weight when every
      // zone prices by weight. An admin API request carries no settings, so
      // they are read here, the shop's own shipping included.
      const settings = await getStoreSettings(env.DB);
      if (zonesRequireWeight(shippingFor(settings).config)) {
        return refuse(request, { location: page, error: t('admin.mobile.error.weightRequired'), fragment: 'status' });
      }
    }
    await setProductActive(env.DB, product.id, active);
    await purgeProduct();
    return answer(request, {
      location: page,
      message: t(active ? 'admin.mobile.status.activated' : 'admin.mobile.status.deactivated'),
      fragment: 'status',
      body: { active },
    });
  }

  return refuse(request, { location: page, error: t('admin.products.error.unknownAction') });
};
