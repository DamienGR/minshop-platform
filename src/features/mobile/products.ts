import type { D1Database } from '@cloudflare/workers-types';
import {
  createProduct,
  deleteProduct,
  getProduct,
  listProductImages,
  syncPrimaryImage,
  type Product,
} from '../products/db';
import { createVariant, setVariantLabel } from '../products/variants';
import { productFilterClause } from '../products/filter';
import { uniqueSlug } from '../products/slug';
import { attachMediaToProduct, getMediaByPublicId, type Media } from '../media/db';
import { t } from '../i18n';
import type { PhoneProduct } from './form';

/**
 * What the phone's section reads and writes (ADR 0037, ticket #290), through
 * the functions the desktop screens already use: `createProduct`,
 * `attachMediaToProduct` and its guarded insert (invariant 10),
 * `syncPrimaryImage`, `createVariant`. Nothing here is a second version of
 * them; only the order they are called in is the phone's.
 */

/** A product in the section's lists: enough for a line, nothing the line does not show. */
export interface PhoneProductLine {
  id: number;
  public_id: string;
  name: string;
  image_key: string | null;
  stock: number;
  active: number;
  /** Its variants, inactive ones included. */
  variant_count: number;
  /** The stock of its active variants, summed. */
  variant_stock: number;
}

/**
 * Products for the section's lists, the most recent first: those whose name
 * holds `q`, or the inactive ones — the drafts to complete — or all.
 * The products table grows with the catalogue, not with the order history.
 */
export async function listPhoneProducts(
  db: D1Database,
  filter: { q?: string | null; inactiveOnly?: boolean },
  limit: number,
): Promise<PhoneProductLine[]> {
  const clause = productFilterClause({
    status: filter.inactiveOnly ? 'inactive' : null,
    stock: null,
    q: filter.q?.trim().slice(0, 100) || null,
  });
  const { results } = await db
    .prepare(
      `SELECT p.id, p.public_id, p.name, p.image_key, p.stock, p.active,
              (SELECT COUNT(*) FROM product_variants v WHERE v.product_id = p.id) AS variant_count,
              (SELECT COALESCE(SUM(v.stock), 0) FROM product_variants v
                WHERE v.product_id = p.id AND v.active = 1) AS variant_stock
         FROM products p
        ${clause.where}
        ORDER BY p.created_at DESC, p.id DESC
        LIMIT ?`,
    )
    .bind(...clause.params, limit)
    .all<PhoneProductLine>();
  return results ?? [];
}

export type PhoneCreateResult =
  | { ok: true; product: Product }
  | { ok: false; error: string };

/** Resolve `med_` IDs to library rows, in order; null when one is gone. */
async function libraryPhotos(db: D1Database, ids: readonly string[]): Promise<Media[] | null> {
  const photos: Media[] = [];
  for (const id of ids) {
    const media = await getMediaByPublicId(db, id);
    if (!media) return null;
    photos.push(media);
  }
  return photos;
}

/**
 * Create the product the phone describes: inactive, with its photos in the
 * order given (the first is the main one), and its variants, each pointing at
 * its photo in the gallery.
 *
 * Inactive is what lets it wait for its weight: `parseProductForm` asks for
 * one only of a product on sale. It needs no shipping flag of its own either:
 * a phone photographs a thing that is shipped.
 */
export async function createPhoneProduct(db: D1Database, data: PhoneProduct): Promise<PhoneCreateResult> {
  const photos = await libraryPhotos(db, data.photos);
  if (!photos) return { ok: false, error: t('admin.media.error.gone') };

  const slug = await uniqueSlug(db, data.name);
  const productId = await createProduct(db, {
    name: data.name,
    slug,
    sku: null,
    description: null,
    price_cents: data.price_cents,
    currency: data.currency,
    image_key: null,
    stock: data.stock,
    active: 0,
    weight_grams: null,
    requires_shipping: 1,
    gift_card: 0,
    tags: null,
    seo_title: null,
    seo_description: null,
    // The technical sheet and the net quantity are filled in at the desk
    // (tickets #309, #310).
    fields: null,
    net_quantity: null,
    net_unit: null,
  });

  for (const photo of photos) {
    const attached = await attachMediaToProduct(db, productId, photo.id);
    if (!attached.ok) {
      // Deleted from the library in between: undo the product rather than
      // leave a half-made one for the merchant to find, as the desktop does.
      await deleteProduct(db, productId);
      return { ok: false, error: attached.error };
    }
  }
  if (photos.length > 0) await syncPrimaryImage(db, productId);

  if (data.variantLabel) {
    await setVariantLabel(db, productId, data.variantLabel);
    const galleryRow = new Map((await listProductImages(db, productId)).map((image) => [image.image_key, image.id]));
    const keyOf = new Map(photos.map((photo) => [photo.public_id, photo.image_key]));
    for (const [position, variant] of data.variants.entries()) {
      const key = variant.photo ? keyOf.get(variant.photo) : undefined;
      await createVariant(db, productId, {
        label: variant.label,
        price_cents: variant.price_cents,
        stock: variant.stock,
        sku: null,
        image_id: key ? (galleryRow.get(key) ?? null) : null,
        position,
      });
    }
  }

  const product = await getProduct(db, productId);
  return product ? { ok: true, product } : { ok: false, error: t('admin.products.notFound') };
}

/**
 * Add library photos to a product's gallery, and the first one to a variant
 * when one is named. A photo already in the gallery counts as added: the same
 * form sent twice, by a double tap or a reload, is not an error.
 */
export async function attachPhonePhotos(
  db: D1Database,
  productId: number,
  mediaIds: readonly string[],
  variantId: number | null,
): Promise<{ ok: true; added: number } | { ok: false; error: string }> {
  const photos = await libraryPhotos(db, mediaIds);
  if (!photos) return { ok: false, error: t('admin.media.error.gone') };
  const gallery = new Set((await listProductImages(db, productId)).map((image) => image.image_key));

  let added = 0;
  for (const photo of photos) {
    if (gallery.has(photo.image_key)) continue;
    const attached = await attachMediaToProduct(db, productId, photo.id);
    if (!attached.ok) {
      if (attached.error === t('admin.media.error.alreadyAttached')) continue;
      await syncPrimaryImage(db, productId);
      return { ok: false, error: attached.error };
    }
    added++;
  }
  await syncPrimaryImage(db, productId);

  const first = photos[0];
  if (variantId !== null && first) await setVariantPhoto(db, productId, variantId, first.image_key);
  return { ok: true, added };
}

/**
 * Point a variant at the gallery row holding `imageKey`, in one statement
 * guarded on both belonging to the product.
 */
export async function setVariantPhoto(
  db: D1Database,
  productId: number,
  variantId: number,
  imageKey: string,
): Promise<boolean> {
  const updated = await db
    .prepare(
      `UPDATE product_variants
          SET image_id = (SELECT id FROM product_images WHERE product_id = ?1 AND image_key = ?2)
        WHERE id = ?3 AND product_id = ?1
          AND EXISTS (SELECT 1 FROM product_images WHERE product_id = ?1 AND image_key = ?2)`,
    )
    .bind(productId, imageKey, variantId)
    .run();
  return (updated.meta?.changes ?? 0) > 0;
}

/** On sale or not. The route checks the weight first, as the product form does. */
export async function setProductActive(db: D1Database, productId: number, active: boolean): Promise<void> {
  await db.prepare('UPDATE products SET active = ? WHERE id = ?').bind(active ? 1 : 0, productId).run();
}
