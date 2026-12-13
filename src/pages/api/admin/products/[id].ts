import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import {
  getProduct,
  getProductByPublicId,
  listProductImages,
  syncPrimaryImage,
  updateProduct,
  deleteProduct,
  setProductFile,
} from '../../../../features/products/db';
import { parseProductForm } from '../../../../features/products/form';
import { parseSaleForm } from '../../../../features/products/saleForm';
import { saveProductSale } from '../../../../features/products/saleDb';
import { saleContext } from '../../../../features/products/saleContext';
import { parseProductFieldsForm } from '../../../../features/productFields/fields';
import { activeProductFields } from '../../../../features/productFields/active';
import { countStock, readShownStock } from '../../../../features/products/stockCount';
import { zonesRequireWeight } from '../../../../features/shipping/calculator';
import { shippingFor } from '../../../../features/shipping/effective';
import { getStoreSettings } from '../../../../features/settings/db';
import { uniqueSlug } from '../../../../features/products/slug';
import {
  setProductCategories,
  getCategoriesByPublicIds,
} from '../../../../features/categories/db';
import {
  applyVariantForm,
  validateVariantOptions,
  validateVariantWeights,
  validateVariantNetQuantities,
  listVariants,
  listExtras,
} from '../../../../features/products/variants';
import {
  applyCustomFieldForm,
  listCustomFields,
  validateCustomFieldForm,
} from '../../../../features/products/customFields';
import { validateImage } from '../../../../features/products/image';
import { optimizeUpload } from '../../../../features/products/imageOptimize';
import { uploadMedia } from '../../../../features/media/upload';
import {
  attachMediaToProduct,
  replaceProductImageFromMedia,
} from '../../../../features/media/db';
import { getStorage, getFileStorage } from '../../../../features/storage';
import { uploadDigitalFile, validateDigitalFile } from '../../../../features/products/digitalFile.ts';
import { attachmentActive } from '../../../../features/digitalDelivery/rollout.ts';
import { indexProduct, unindexProduct } from '../../../../features/search';
import { parsePublicId } from '../../../../features/ids/publicId';
import { CACHE_TAG } from '../../../../features/cache/tags';
import { purgeCacheTags } from '../../../../features/cache/purge';
import { t } from '../../../../features/i18n';

export const prerender = false;

/**
 * The variants/extras editor submits public IDs (var_/xtra_ rows, pimg_ photo
 * choices, cfld_ personalisation fields and the xtra_ each one goes with) in
 * its positionally-aligned arrays.
 * applyVariantForm and applyCustomFieldForm work on the product's integer row
 * ids, so translate IN PLACE here at the boundary —
 * internal writes stay integer. Returns an error for a reference that does not
 * belong to this product (a stale or tampered form), rather than guessing.
 */
async function resolveVariantFormIds(
  form: FormData,
  db: typeof env.DB,
  productId: number,
): Promise<string | null> {
  const variants = new Map(
    (await listVariants(db, productId, true)).map((v) => [v.public_id ?? '', v.id]),
  );
  const extras = new Map(
    (await listExtras(db, productId, true)).map((e) => [e.public_id ?? '', e.id]),
  );
  const images = new Map(
    (await listProductImages(db, productId)).map((i) => [i.public_id ?? '', i.id]),
  );
  const customFields = new Map(
    (await listCustomFields(db, productId)).map((f) => [f.public_id ?? '', f.id]),
  );

  const translate = (
    field: string,
    map: Map<string, number>,
    kind: 'variant' | 'extra' | 'productImage' | 'customField',
  ): boolean => {
    const values = form.getAll(field).map((v) => String(v));
    if (values.length === 0) return true;
    const out: string[] = [];
    for (const raw of values) {
      const value = raw.trim();
      if (!value) {
        out.push('');
        continue;
      }
      const parsed = parsePublicId(value, kind);
      const id = parsed ? map.get(parsed) : undefined;
      if (id === undefined) return false;
      out.push(String(id));
    }
    form.delete(field);
    for (const v of out) form.append(field, v);
    return true;
  };

  if (!translate('v_id', variants, 'variant') || !translate('v_remove', variants, 'variant')) {
    return t('admin.products.error.variantGone');
  }
  // `c_extra` names the extra a personalisation field goes with (migration
  // 0064), '' for none: one of this product's, like `e_id`.
  if (
    !translate('e_id', extras, 'extra') ||
    !translate('e_remove', extras, 'extra') ||
    !translate('c_extra', extras, 'extra')
  ) {
    return t('admin.products.error.extraGone');
  }
  if (!translate('v_image', images, 'productImage')) {
    return t('admin.products.error.variantPhotoGone');
  }
  if (!translate('c_id', customFields, 'customField') || !translate('c_remove', customFields, 'customField')) {
    return t('admin.products.error.customFieldGone');
  }
  return null;
}

// POST /api/admin/products/:id — update (with optional image replace), or delete
// when `_action=delete`. :id is the prod_ public ID; numeric ids are not accepted.
export const POST: APIRoute = async ({ request, params, redirect, locals }) => {
  const publicId = parsePublicId(params.id, 'product');
  const existing = publicId ? await getProductByPublicId(env.DB, publicId) : null;
  if (!publicId || !existing) return new Response(t('admin.products.notFound'), { status: 404 });
  const id = existing.id;

  const form = await request.formData();
  const storage = getStorage();

  if (String(form.get('_action')) === 'delete') {
    // Removes the product and its image ASSOCIATIONS. The files stay in the
    // media library — they may be used by other products or pages, and the
    // library is the only place an object is deleted.
    await deleteProduct(env.DB, id);
    try {
      await unindexProduct(id); // no-op unless vector search is on
    } catch (err) {
      console.error('Search unindex (delete) failed:', err);
    }
    await purgeCacheTags([CACHE_TAG.catalog, CACHE_TAG.product(publicId)]);
    return redirect('/admin/products', 303);
  }

  const fail = (msg: string) =>
    redirect(`/admin/products/${publicId}/edit?error=${encodeURIComponent(msg)}`, 303);

  // The store's display unit, plus whether a blank weight would make this product
  // unsellable (every enabled zone prices by weight). The middleware loads settings
  // for documents only, never for /api/, so this route reads them itself (ticket
  // #297): without them a weight typed in kg was read as grams, and the zones
  // saved in Admin → Livraison were ignored. One D1 read per save.
  const settings = locals.settings ?? (await getStoreSettings(env.DB));
  const weightUnit = settings.weightUnit;
  const parsed = parseProductForm(form, {
    unit: weightUnit,
    requireWeight: zonesRequireWeight(shippingFor(settings).config),
  });
  if ('error' in parsed) return fail(parsed.error);
  // The theme's technical sheet (ticket #309), merged with what the row holds:
  // a key the theme no longer declares survives the save.
  const sheet = parseProductFieldsForm(form, activeProductFields, existing.fields);
  if ('error' in sheet) return fail(sheet.error);
  // The reduction (ticket #316), judged before any write and stored after
  // the product; a form without the section leaves it as it is.
  const sale = parseSaleForm(form, existing, saleContext(settings).today);
  if (sale && 'error' in sale) return fail(sale.error);

  // Weights are checked before ANY write. applyVariantForm runs last, after the
  // image, product, and category mutations — reporting the error from there left
  // a half-saved edit behind the failure page.
  const badWeight = validateVariantWeights(form, weightUnit);
  if (badWeight) return fail(badWeight);
  // A variant's net quantity (ticket #310), for the same reason.
  const badNet = validateVariantNetQuantities(form);
  if (badNet) return fail(badNet);
  // Personalisation fields, judged before any write for the same reason.
  const badField = validateCustomFieldForm(form);
  if (badField) return fail(badField);

  // Public-ID → row-id translation for the variants editor, before any write.
  const badReference = await resolveVariantFormIds(form, env.DB, id);
  if (badReference) return fail(badReference);
  // The variants' two axes (ADR 0041): duplicates, generator, lengths.
  const badOptions = await validateVariantOptions(env.DB, id, form);
  if (badOptions) return fail(badOptions);

  // The uploaded key is NOT written to products.image_key here: that reference
  // would be unguarded, and the media row is deletable until something claims
  // it. The gallery claim below is guarded, and syncPrimaryImage then derives
  // products.image_key from it.
  const image_key = existing.image_key ?? null;
  let uploadedMediaId: number | null = null;
  const file = form.get('image');
  if (file instanceof File && file.size > 0) {
    const imgErr = await validateImage(file);
    if (imgErr) return fail(imgErr);
    const media = await uploadMedia(env.DB, storage, await optimizeUpload(file), file.name);
    uploadedMediaId = media.id;
  }
  const deliverable = form.get('deliverable');
  if (attachmentActive() && deliverable instanceof File && deliverable.size > 0) {
    const fileError = validateDigitalFile(deliverable);
    if (fileError) return fail(fileError);
  }

  // Keep the slug stable on rename: use the form's slug field (pre-filled with
  // the current slug), falling back to the existing slug, then the name.
  const slugBase = String(form.get('slug') ?? '').trim() || existing.slug || parsed.data.name;
  const slug = await uniqueSlug(env.DB, slugBase, id);

  // Claim the image BEFORE committing anything else. A failed claim then aborts
  // with nothing written; doing it afterwards reported an image error while the
  // name, price, and stock edits had already been saved.
  if (uploadedMediaId !== null) {
    // Repoint the gallery row at the new media, guarded on that row still
    // existing. The replaced object is NOT deleted: it stays in the library,
    // where it may be reused or removed deliberately once nothing uses it.
    const claimed = image_key
      ? await replaceProductImageFromMedia(env.DB, id, image_key, uploadedMediaId)
      : false;
    if (!claimed) {
      // Either the product had no gallery row to repoint, or it did and the
      // media vanished. Attaching distinguishes the two and reports properly.
      const attached = await attachMediaToProduct(env.DB, id, uploadedMediaId);
      if (!attached.ok) return fail(attached.error);
    }
  }

  // The stock is counted, never written back (ticket #292): the form says what
  // it showed when it opened, and a sale or a cart's hold since then is not
  // undone by a save that corrected the description. A form that says nothing
  // comes from a page opened before the rule, and is written as it was.
  const shownStock = readShownStock(form.get('stock_seen'));
  await updateProduct(env.DB, id, {
    ...parsed.data,
    image_key,
    slug,
    fields: sheet.fields,
    stock: shownStock === null ? parsed.data.stock : null,
  });
  if (sale) await saveProductSale(env.DB, id, sale.sale);
  const stockCount =
    shownStock === null ? null : await countStock(env.DB, { kind: 'product', id }, shownStock, parsed.data.stock);
  if (attachmentActive() && deliverable instanceof File && deliverable.size > 0) {
    await setProductFile(env.DB, id, await uploadDigitalFile(getFileStorage(), deliverable));
  } else if (attachmentActive() && form.get('remove_deliverable') != null) {
    await setProductFile(env.DB, id, null);
  }
  // products.image_key follows the gallery, so this runs after both.
  if (uploadedMediaId !== null) await syncPrimaryImage(env.DB, id);

  // Replace category links (empty set clears them). Membership arrives as cat_
  // public IDs and is resolved to row ids here at the boundary.
  const categoryPublicIds = form
    .getAll('category')
    .map((v) => parsePublicId(v, 'category'))
    .filter((v): v is string => v !== null);
  const categoryIds = (await getCategoriesByPublicIds(env.DB, categoryPublicIds)).map((c) => c.id);
  await setProductCategories(env.DB, id, categoryIds);

  // Variants + extras edited inline on the same form (no-op if none submitted).
  // A bad variant weight is reported rather than dropped: applyVariantForm
  // validates every weight before it writes anything.
  const variantResult = await applyVariantForm(env.DB, id, form, parsed.data.currency, weightUnit);
  if (variantResult.error) return fail(variantResult.error);
  // Personalisation fields, edited on the same form (ticket #125).
  const fieldResult = await applyCustomFieldForm(env.DB, id, form);
  if (fieldResult.error) return fail(fieldResult.error);

  // Re-embed for semantic search (no-op unless vector search is on).
  try {
    const updated = await getProduct(env.DB, id);
    if (updated) await indexProduct(updated);
  } catch (err) {
    console.error('Search index (update) failed:', err);
  }

  await purgeCacheTags([CACHE_TAG.catalog, CACHE_TAG.product(publicId)]);

  // Everything else is saved; a stock that moved while the form was open is
  // not, and the form comes back with its value as it now is.
  const stockConflicts = [
    ...(stockCount?.status === 'conflict'
      ? [t('admin.products.error.stockChanged', { stock: stockCount.current })]
      : []),
    ...(variantResult.stockConflicts ?? []).map((conflict) =>
      t('admin.products.error.variantStockChanged', { variante: conflict.label, stock: conflict.current }),
    ),
  ];
  if (stockConflicts.length > 0) return fail(stockConflicts.join(' '));
  return redirect('/admin/products', 303);
};
