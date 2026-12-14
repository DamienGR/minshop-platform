import type { D1Database, D1PreparedStatement } from '@cloudflare/workers-types';
import { withPublicId } from '../ids/publicId.ts';
import { withCardVariants, type ListedProduct } from './cardVariants.ts';

export interface Product {
  id: number;
  public_id: string | null;
  name: string;
  slug: string;
  /** The merchant's own reference, and the identity the catalogue import is
   *  idempotent on (migration 0042). NULL = the product has no reference. */
  sku: string | null;
  description: string | null;
  price_cents: number;
  currency: string;
  image_key: string | null;
  stock: number;
  active: number;
  variant_label: string | null; // variant group display name (e.g. "Size"); null = no variants
  /** Packed item weight in grams; NULL = unknown (never "zero" — see 0030). */
  weight_grams: number | null;
  /** 0 = digital/no fulfillment: excluded from shipment weight and from the
   *  missing-weight check, so a mixed cart can still check out. */
  requires_shipping: number;
  /** 1 = the product sells a gift card with a balance (migration 0078, ADR
   *  0040): ships nothing, carries no VAT at the sale, and becomes a code once
   *  its order is paid. Its variants are the amounts. */
  gift_card: number;
  file_key: string | null;
  file_name: string | null;
  file_mime: string | null;
  file_size_bytes: number | null;
  /** Precomputed semantic neighbours as a JSON id array; null = not computed yet
   *  (see migration 0024 / features/search relatedIds). */
  related_ids: string | null;
  /** Tags the theme reads, comma-joined slugs (migration 0053, features/
   *  products/tags.ts); null = none. */
  tags: string | null;
  /** What a search engine shows of the product page (migration 0057,
   *  features/seo/fields.ts); null = derived from the name and description. */
  seo_title: string | null;
  seo_description: string | null;
  /** The technical sheet (migration 0071, ticket #309): a JSON object of the
   *  theme's field keys and the merchant's values (features/productFields/
   *  fields.ts); null = none. */
  fields: string | null;
  /** The net quantity, number and unit (migration 0072, ticket #310): what
   *  the price per kilo or per litre is computed from (features/products/
   *  netQuantity.ts); null = none. A variant without its own inherits it. */
  net_quantity: number | null;
  net_unit: string | null;
  /** A reduction the merchant declared (migration 0075, ticket #316): a
   *  percentage off every price of the product, from a first day to an
   *  optional last day of the shop's calendar (features/products/sale.ts).
   *  Null = none. */
  sale_percent: number | null;
  sale_starts_on: string | null;
  sale_ends_on: string | null;
  /** When the page last changed for a visitor (migration 0067, ticket #277):
   *  the sitemap's <lastmod>. NULL = not since the migration. */
  updated_at: string | null;
  created_at: string;
}

/** Scalar fields parsed from the product form (image handled separately). */
export interface ProductFields {
  name: string;
  sku: string | null;
  description: string | null;
  price_cents: number;
  currency: string;
  stock: number;
  active: number;
  weight_grams: number | null;
  requires_shipping: number;
  gift_card: number;
  /** Already normalised and joined (storeTags). */
  tags: string | null;
  /** Plain text, one line; the description at most 160 characters. */
  seo_title: string | null;
  seo_description: string | null;
  /** A positive number of a NET_UNITS unit, or both null (`parseNetQuantity()`). */
  net_quantity: number | null;
  net_unit: string | null;
}

/** Full input for create/update — form fields plus resolved image key + slug. */
export interface ProductInput extends ProductFields {
  image_key: string | null;
  slug: string;
  /** The technical sheet as stored (`parseProductFieldsForm()`), merged with
   *  what the row held: a key the theme no longer declares is kept. */
  fields: string | null;
}

/** The storefront's page of active products, as SQL: bound (limit, offset).
 *  Exported so a listing can wrap it (features/products/cardVariants.ts). */
export function listProductsSql(orderBy = 'created_at DESC'): string {
  return `SELECT * FROM products WHERE active = 1 ORDER BY ${orderBy} LIMIT ? OFFSET ?`;
}

/** listProducts, unexecuted — for a batched read (categories/db.ts says why). */
export function listProductsStatement(
  db: D1Database,
  limit: number,
  offset = 0,
  orderBy = 'created_at DESC',
): D1PreparedStatement {
  return db.prepare(listProductsSql(orderBy)).bind(limit, offset);
}

/** A page of active products for the storefront, newest first. */
export async function listProducts(
  db: D1Database,
  limit: number,
  offset = 0,
  orderBy = 'created_at DESC',
): Promise<Product[]> {
  const { results } = await listProductsStatement(db, limit, offset, orderBy).all<Product>();
  return results ?? [];
}

/** listProducts with each row's active variants (`card_variants`), for a
 *  surface that says a product's price: llms.txt (ticket #280). */
export async function listListedProducts(
  db: D1Database,
  limit: number,
  offset = 0,
  orderBy = 'created_at DESC',
): Promise<ListedProduct[]> {
  const { results } = await db
    .prepare(withCardVariants(listProductsSql(orderBy), orderBy))
    .bind(limit, offset)
    .all<ListedProduct>();
  return results ?? [];
}

export function countProductsStatement(db: D1Database): D1PreparedStatement {
  return db.prepare('SELECT COUNT(*) AS n FROM products WHERE active = 1');
}

/** Total active products (for pagination). */
export async function countProducts(db: D1Database): Promise<number> {
  const row = await countProductsStatement(db).first<{ n: number }>();
  return row?.n ?? 0;
}

/** A product row plus its lifetime units sold (paid orders only). */
export interface AdminProduct extends Product {
  sold: number;
}

/**
 * A page of all products (including inactive) for the admin view, each with a
 * `sold` count (sum of quantities across paid orders). The correlated subquery
 * keeps `sold` sortable via the same ORDER BY whitelist as the other columns.
 */
/**
 * A prebuilt WHERE clause and its bound values, from features/products/filter.ts.
 * Pass the SAME value to listAllProducts and countAllProducts.
 */
export interface ProductFilter {
  where: string;
  params: string[];
}
const EMPTY_PRODUCT_FILTER: ProductFilter = { where: '', params: [] };

export async function listAllProducts(
  db: D1Database,
  limit: number,
  offset = 0,
  orderBy = 'created_at DESC',
  filter: ProductFilter = EMPTY_PRODUCT_FILTER,
): Promise<AdminProduct[]> {
  const { results } = await db
    .prepare(
      `SELECT p.*,
              COALESCE((
                SELECT SUM(oi.quantity)
                  FROM order_items oi
                  JOIN orders o ON o.id = oi.order_id
                 WHERE oi.product_id = p.id AND o.status = 'paid'
              ), 0) AS sold
         FROM products p
        ${filter.where}
        ORDER BY ${orderBy} LIMIT ? OFFSET ?`,
    )
    .bind(...filter.params, limit, offset)
    .all<AdminProduct>();
  return results ?? [];
}

/** Total products including inactive (for admin pagination). */
export async function countAllProducts(
  db: D1Database,
  filter: ProductFilter = EMPTY_PRODUCT_FILTER,
): Promise<number> {
  // Aliased `p` even without a join: the filter fragments are written against
  // the same alias listAllProducts uses, so one clause serves both queries.
  const row = await db
    .prepare(`SELECT COUNT(*) AS n FROM products p ${filter.where}`)
    .bind(...filter.params)
    .first<{ n: number }>();
  return row?.n ?? 0;
}

/**
 * Stable keyset page for catalog-wide background/admin jobs. Unlike the admin
 * table query this does not calculate sales totals, and unlike OFFSET pagination
 * it keeps making progress if rows are removed while a job is running.
 */
export async function listProductsAfterId(
  db: D1Database,
  afterId: number,
  limit: number,
): Promise<Product[]> {
  const { results } = await db
    .prepare('SELECT * FROM products WHERE id > ? ORDER BY id ASC LIMIT ?')
    .bind(afterId, limit)
    .all<Product>();
  return results ?? [];
}

/** Single product by id, or null if missing. */
/**
 * Active products for a list of ids, returned IN THE ORDER of `ids` (so a ranked
 * search — e.g. vector similarity — keeps its ordering). Missing/inactive dropped.
 */
/**
 * Parse the stored `related_ids` JSON. Returns null when it was never computed
 * (so the caller can backfill), or [] when computed and genuinely empty. Never
 * throws — a malformed value is treated as "not computed".
 */
export function parseRelatedIds(raw: string | null): number[] | null {
  if (raw == null) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    return parsed.filter((n): n is number => Number.isInteger(n) && n > 0);
  } catch {
    return null;
  }
}

/** Persist a product's precomputed semantic neighbours (see migration 0024). */
export async function setRelatedIds(
  db: D1Database,
  productId: number,
  ids: number[],
): Promise<void> {
  await db
    .prepare('UPDATE products SET related_ids = ? WHERE id = ?')
    .bind(JSON.stringify(ids), productId)
    .run();
}

export async function getProductsByIds(db: D1Database, ids: number[]): Promise<Product[]> {
  if (ids.length === 0) return [];
  const placeholders = ids.map(() => '?').join(',');
  const { results } = await db
    .prepare(`SELECT * FROM products WHERE id IN (${placeholders}) AND active = 1`)
    .bind(...ids)
    .all<Product>();
  const byId = new Map((results ?? []).map((p) => [p.id, p]));
  return ids.map((id) => byId.get(id)).filter((p): p is Product => p !== undefined);
}

/** getProductsByIds as cards read them, the variants included (ticket #161):
 *  the stored semantic neighbours of a product page. Same order rule. */
export async function getListedProductsByIds(db: D1Database, ids: number[]): Promise<ListedProduct[]> {
  if (ids.length === 0) return [];
  const placeholders = ids.map(() => '?').join(',');
  const { results } = await db
    .prepare(withCardVariants(`SELECT * FROM products WHERE id IN (${placeholders}) AND active = 1`))
    .bind(...ids)
    .all<ListedProduct>();
  const byId = new Map((results ?? []).map((p) => [p.id, p]));
  return ids.map((id) => byId.get(id)).filter((p): p is ListedProduct => p !== undefined);
}

/** Active products for many public IDs in one cart-resolution read. */
export async function getProductsByPublicIds(
  db: D1Database,
  publicIds: string[],
): Promise<Product[]> {
  if (publicIds.length === 0) return [];
  const placeholders = publicIds.map(() => '?').join(',');
  const { results } = await db
    .prepare(`SELECT * FROM products WHERE public_id IN (${placeholders}) AND active = 1`)
    .bind(...publicIds)
    .all<Product>();
  return results ?? [];
}

export async function getProduct(db: D1Database, id: number): Promise<Product | null> {
  return db.prepare('SELECT * FROM products WHERE id = ?').bind(id).first<Product>();
}

/** Active products at or below a stock threshold, lowest first (for the dashboard). */
export async function lowStockProducts(
  db: D1Database,
  threshold: number,
  limit = 8,
): Promise<Product[]> {
  const { results } = await db
    .prepare(
      'SELECT * FROM products WHERE active = 1 AND stock <= ? ORDER BY stock ASC, name LIMIT ?',
    )
    .bind(threshold, limit)
    .all<Product>();
  return results ?? [];
}

/** A row in the product image gallery. */
export interface ProductImageRow {
  id: number;
  product_id: number;
  image_key: string;
  position: number;
  alt: string | null;
  public_id: string | null;
}

export function listProductImagesStatement(
  db: D1Database,
  productId: number,
): D1PreparedStatement {
  return db
    .prepare('SELECT * FROM product_images WHERE product_id = ? ORDER BY position, id')
    .bind(productId);
}

/** All gallery images for a product, primary-ish first (by position). */
export async function listProductImages(
  db: D1Database,
  productId: number,
): Promise<ProductImageRow[]> {
  const { results } = await listProductImagesStatement(db, productId).all<ProductImageRow>();
  return results ?? [];
}

/** Append an image to a product's gallery (next position). */
export async function addProductImage(
  db: D1Database,
  productId: number,
  imageKey: string,
): Promise<void> {
  const row = await db
    .prepare('SELECT COALESCE(MAX(position), -1) AS m FROM product_images WHERE product_id = ?')
    .bind(productId)
    .first<{ m: number }>();
  await withPublicId('productImage', (publicId) =>
    db
      .prepare('INSERT INTO product_images (product_id, image_key, position, public_id) VALUES (?, ?, ?, ?)')
      .bind(productId, imageKey, (row?.m ?? -1) + 1, publicId)
      .run(),
  );
  await touchProduct(db, productId);
}

export async function getProductImage(
  db: D1Database,
  imageId: number,
): Promise<ProductImageRow | null> {
  return db.prepare('SELECT * FROM product_images WHERE id = ?').bind(imageId).first<ProductImageRow>();
}

export async function deleteProductImageRow(db: D1Database, imageId: number): Promise<void> {
  await db.prepare('DELETE FROM product_images WHERE id = ?').bind(imageId).run();
}

/** Keep gallery references valid when the legacy single-image update path replaces a key. */
export async function replaceProductImageKey(
  db: D1Database,
  productId: number,
  oldKey: string,
  newKey: string,
): Promise<void> {
  await db
    .prepare(
      'UPDATE product_images SET image_key = ? WHERE product_id = ? AND image_key = ?',
    )
    .bind(newKey, productId, oldKey)
    .run();
}

/** Set an image's alt text (empty string → null). */
export async function setProductImageAlt(
  db: D1Database,
  imageId: number,
  alt: string,
): Promise<void> {
  await db
    .prepare('UPDATE product_images SET alt = ? WHERE id = ?')
    .bind(alt.trim() || null, imageId)
    .run();
}

/** Swap an image's position with its neighbor (no-op at the list boundary). */
export async function moveProductImage(
  db: D1Database,
  imageId: number,
  direction: 'up' | 'down',
): Promise<void> {
  const img = await getProductImage(db, imageId);
  if (!img) return;
  const neighbor =
    direction === 'up'
      ? await db
          .prepare(
            'SELECT * FROM product_images WHERE product_id = ? AND position < ? ORDER BY position DESC LIMIT 1',
          )
          .bind(img.product_id, img.position)
          .first<ProductImageRow>()
      : await db
          .prepare(
            'SELECT * FROM product_images WHERE product_id = ? AND position > ? ORDER BY position ASC LIMIT 1',
          )
          .bind(img.product_id, img.position)
          .first<ProductImageRow>();
  if (!neighbor) return; // already at the top/bottom
  await db.batch([
    db.prepare('UPDATE product_images SET position = ? WHERE id = ?').bind(neighbor.position, img.id),
    db.prepare('UPDATE product_images SET position = ? WHERE id = ?').bind(img.position, neighbor.id),
  ]);
}

/** Set positions to match the given id order (ids not on this product are ignored). */
export async function reorderProductImages(
  db: D1Database,
  productId: number,
  orderedIds: number[],
): Promise<void> {
  const existing = await listProductImages(db, productId);
  const valid = new Set(existing.map((i) => i.id));
  const ids = orderedIds.filter((id) => valid.has(id));
  if (ids.length === 0) return;
  await db.batch(
    ids.map((id, idx) =>
      db
        .prepare('UPDATE product_images SET position = ? WHERE id = ? AND product_id = ?')
        .bind(idx, id, productId),
    ),
  );
}

/** Set a product's primary image key (the denormalized thumbnail). */
export async function setPrimaryImage(
  db: D1Database,
  productId: number,
  imageKey: string | null,
): Promise<void> {
  await db.prepare('UPDATE products SET image_key = ? WHERE id = ?').bind(imageKey, productId).run();
}

/**
 * Keep `products.image_key` in sync with the gallery: the PRIMARY is always the
 * first image (lowest position). Call after any gallery mutation.
 */
export async function syncPrimaryImage(db: D1Database, productId: number): Promise<void> {
  const imgs = await listProductImages(db, productId);
  await setPrimaryImage(db, productId, imgs[0]?.image_key ?? null);
}

/** Move an image to the front of the gallery (→ becomes the primary). */
export async function makeImagePrimary(
  db: D1Database,
  productId: number,
  imageId: number,
): Promise<void> {
  const imgs = await listProductImages(db, productId);
  const newOrder = [imageId, ...imgs.map((i) => i.id).filter((iid) => iid !== imageId)];
  await reorderProductImages(db, productId, newOrder);
  await syncPrimaryImage(db, productId);
}

/** Product by its prefixed public ID (boundary resolution; null if missing). */
export async function getProductByPublicId(db: D1Database, publicId: string): Promise<Product | null> {
  return db.prepare('SELECT * FROM products WHERE public_id = ?').bind(publicId).first<Product>();
}

/** Single product by public slug, or null if missing. */
export async function getProductBySlug(db: D1Database, slug: string): Promise<Product | null> {
  return db.prepare('SELECT * FROM products WHERE slug = ?').bind(slug).first<Product>();
}

/**
 * A new row under a product — a variant, an extra, a field, a photo, a
 * category — changes its page: the date the sitemap gives it moves (ticket
 * #277). Updates and deletes move it through the triggers of migration 0067;
 * an insert is the code's to say, since `shopctl restore` inserts too.
 */
export function touchProductStatement(db: D1Database, productId: number): D1PreparedStatement {
  return db.prepare("UPDATE products SET updated_at = datetime('now') WHERE id = ?").bind(productId);
}

export async function touchProduct(db: D1Database, productId: number): Promise<void> {
  await touchProductStatement(db, productId).run();
}

/** Insert a product and return its new id (needed for category links). Its
 *  first price starts its history (migration 0075, ticket #316) in the same
 *  batch: an INSERT is the writer's to record, a change the trigger's. */
export async function createProduct(db: D1Database, p: ProductInput): Promise<number> {
  return withPublicId('product', async (publicId) => {
    const [inserted] = await db.batch([
      db
        .prepare(
          `INSERT INTO products (name, slug, sku, description, price_cents, currency, image_key, stock, active, weight_grams, requires_shipping, gift_card, tags, seo_title, seo_description, fields, net_quantity, net_unit, public_id, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
           RETURNING id`,
        )
        .bind(p.name, p.slug, p.sku, p.description, p.price_cents, p.currency, p.image_key, p.stock, p.active, p.weight_grams, p.requires_shipping, p.gift_card, p.tags, p.seo_title, p.seo_description, p.fields, p.net_quantity, p.net_unit, publicId),
      db
        .prepare('INSERT INTO price_history (product_id, variant_id, price_cents) SELECT id, NULL, price_cents FROM products WHERE public_id = ?')
        .bind(publicId),
    ]);
    return (inserted.results as { id: number }[])[0].id;
  });
}

/**
 * Write a product's fields. `stock: null` leaves the stock as it is: the
 * product form counts it separately, guarded on the value it showed
 * (`countStock()`, ticket #292), so a save that corrects a description never
 * writes back a stock a sale has since moved.
 */
export async function updateProduct(
  db: D1Database,
  id: number,
  p: Omit<ProductInput, 'stock'> & { stock: number | null },
): Promise<void> {
  await db
    .prepare(
      `UPDATE products
         SET name = ?, slug = ?, sku = ?, description = ?, price_cents = ?, currency = ?, image_key = ?, stock = COALESCE(?, stock), active = ?,
             weight_grams = ?, requires_shipping = ?, gift_card = ?, tags = ?, seo_title = ?, seo_description = ?, fields = ?,
             net_quantity = ?, net_unit = ?
       WHERE id = ?`,
    )
    .bind(p.name, p.slug, p.sku, p.description, p.price_cents, p.currency, p.image_key, p.stock, p.active, p.weight_grams, p.requires_shipping, p.gift_card, p.tags, p.seo_title, p.seo_description, p.fields, p.net_quantity, p.net_unit, id)
    .run();
}

/** Attach/replace a private deliverable. Old object keys are intentionally retained. */
export async function setProductFile(
  db: D1Database,
  id: number,
  file: { key: string; name: string; mime: string; size: number } | null,
): Promise<void> {
  await db
    .prepare(
      `UPDATE products SET file_key = ?, file_name = ?, file_mime = ?, file_size_bytes = ?
        WHERE id = ?`,
    )
    .bind(file?.key ?? null, file?.name ?? null, file?.mime ?? null, file?.size ?? null, id)
    .run();
}

export async function deleteProduct(db: D1Database, id: number): Promise<void> {
  // Clear category links first (FKs aren't enforced on D1).
  await db.batch([
    db.prepare('DELETE FROM product_categories WHERE product_id = ?').bind(id),
    // Its place in every category's order (ticket #239); the others close up.
    db.prepare('DELETE FROM category_product_positions WHERE product_id = ?').bind(id),
    db.prepare('DELETE FROM product_images WHERE product_id = ?').bind(id),
    // Its personalisation fields go with it; an order line keeps its own copy.
    db.prepare('DELETE FROM product_custom_fields WHERE product_id = ?').bind(id),
    db.prepare('DELETE FROM products WHERE id = ?').bind(id),
  ]);
}
