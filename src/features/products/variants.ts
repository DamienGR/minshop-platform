import type { D1Database, D1PreparedStatement } from '@cloudflare/workers-types';
import { listProductImages, touchProduct } from './db.ts';
import { toMinorUnits } from '../../money.ts';
import { toGrams, type WeightUnit } from '../shipping/weight.ts';
import { withPublicId } from '../ids/publicId.ts';
import { t } from '../i18n/index.ts';
import { countStock, readShownStock } from './stockCount.ts';
import { netQuantityProblem, parseNetQuantity } from './netQuantity.ts';
import { composeVariantLabel, type OptionPosition } from './options.ts';

/** A purchasable variant (the SKU/inventory unit). A product has 0 or N. */
export interface ProductVariant {
  id: number;
  public_id: string | null;
  product_id: number;
  label: string;
  price_cents: number;
  stock: number;
  sku: string | null;
  position: number;
  active: number;
  image_id: number | null; // → product_images.id; NULL = use the gallery primary
  /** Overrides the product's weight in grams; NULL inherits it. An explicit 0 is a
   *  known weight, so this is `?? product.weight_grams`, never `|| `. */
  weight_grams: number | null;
  /** Its own net quantity (migration 0072, ticket #310); both NULL inherit the
   *  product's, as a pair (`variantNetQuantity()`). */
  net_quantity: number | null;
  net_unit: string | null;
  /** Its value on each axis (migration 0077, ADR 0041); `label` is composed of
   *  them. NULL `option1`: a row an older core wrote, its label the value
   *  (`variantValues()`). */
  option1: string | null;
  option2: string | null;
}

/** One of a product's two variant axes (« Taille », « Couleur »; migration 0077). */
export interface ProductOption {
  product_id: number;
  position: OptionPosition;
  name: string;
}

/** A product's axis names, first and second; null where none is named. */
export interface OptionNames {
  first: string | null;
  second: string | null;
}

/** A checkbox add-on: a price delta on top of the line, no stock of its own. */
export interface ProductExtra {
  id: number;
  public_id: string | null;
  product_id: number;
  label: string;
  price_delta_cents: number;
  position: number;
  active: number;
}

// ── Reads ────────────────────────────────────────────────────────────────────

/** Variants for a product, in display order. Active-only unless includeInactive. */
/** listVariants, unexecuted — for a batched read (categories/db.ts says why). */
export function listVariantsStatement(
  db: D1Database,
  productId: number,
  includeInactive = false,
): D1PreparedStatement {
  const where = includeInactive ? '' : ' AND active = 1';
  return db
    .prepare(`SELECT * FROM product_variants WHERE product_id = ?${where} ORDER BY position, id`)
    .bind(productId);
}

export async function listVariants(
  db: D1Database,
  productId: number,
  includeInactive = false,
): Promise<ProductVariant[]> {
  const { results } = await listVariantsStatement(db, productId, includeInactive).all<ProductVariant>();
  return results ?? [];
}

/** A product's axes, unexecuted — for a batched read. */
export function listProductOptionsStatement(db: D1Database, productId: number): D1PreparedStatement {
  return db
    .prepare('SELECT product_id, position, name FROM product_options WHERE product_id = ? ORDER BY position')
    .bind(productId);
}

export async function listProductOptions(db: D1Database, productId: number): Promise<ProductOption[]> {
  const { results } = await listProductOptionsStatement(db, productId).all<ProductOption>();
  return results ?? [];
}

/**
 * The axis names a product's rows give: its options, the first falling back
 * on `variant_label`, which a core older than migration 0077 writes alone.
 */
export function optionNames(options: readonly ProductOption[], variantLabel: string | null): OptionNames {
  const named = (position: OptionPosition) => options.find((o) => o.position === position)?.name.trim() || null;
  return { first: named(1) ?? (variantLabel?.trim() || null), second: named(2) };
}

/** Extras for a product, in display order. Active-only unless includeInactive. */
/** listExtras, unexecuted — for a batched read. */
export function listExtrasStatement(
  db: D1Database,
  productId: number,
  includeInactive = false,
): D1PreparedStatement {
  const where = includeInactive ? '' : ' AND active = 1';
  return db
    .prepare(`SELECT * FROM product_extras WHERE product_id = ?${where} ORDER BY position, id`)
    .bind(productId);
}

export async function listExtras(
  db: D1Database,
  productId: number,
  includeInactive = false,
): Promise<ProductExtra[]> {
  const { results } = await listExtrasStatement(db, productId, includeInactive).all<ProductExtra>();
  return results ?? [];
}

/** One variant by id (any product), or null. */
export async function getVariant(db: D1Database, id: number): Promise<ProductVariant | null> {
  return db.prepare('SELECT * FROM product_variants WHERE id = ?').bind(id).first<ProductVariant>();
}

/** Active variants for many ids in one cart-resolution read. */
export async function getActiveVariantsByIds(
  db: D1Database,
  ids: number[],
): Promise<ProductVariant[]> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return [];
  const ph = unique.map(() => '?').join(',');
  const { results } = await db
    .prepare(`SELECT * FROM product_variants WHERE active = 1 AND id IN (${ph})`)
    .bind(...unique)
    .all<ProductVariant>();
  return results ?? [];
}

/** Active variants for many public IDs in one cart-resolution read. */
export async function getActiveVariantsByPublicIds(
  db: D1Database,
  publicIds: string[],
): Promise<ProductVariant[]> {
  const unique = [...new Set(publicIds)];
  if (unique.length === 0) return [];
  const ph = unique.map(() => '?').join(',');
  const { results } = await db
    .prepare(`SELECT * FROM product_variants WHERE active = 1 AND public_id IN (${ph})`)
    .bind(...unique)
    .all<ProductVariant>();
  return results ?? [];
}

/** One extra by id (any product), or null. */
export async function getExtra(db: D1Database, id: number): Promise<ProductExtra | null> {
  return db.prepare('SELECT * FROM product_extras WHERE id = ?').bind(id).first<ProductExtra>();
}

/** Active extras for many ids in one cart-resolution read. */
export async function getActiveExtrasByIds(
  db: D1Database,
  ids: number[],
): Promise<ProductExtra[]> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return [];
  const ph = unique.map(() => '?').join(',');
  const { results } = await db
    .prepare(`SELECT * FROM product_extras WHERE active = 1 AND id IN (${ph})`)
    .bind(...unique)
    .all<ProductExtra>();
  return results ?? [];
}

/** Active extras for many public IDs in one cart-resolution read (any product). */
export async function getActiveExtrasByPublicIds(
  db: D1Database,
  publicIds: string[],
): Promise<ProductExtra[]> {
  const unique = [...new Set(publicIds)];
  if (unique.length === 0) return [];
  const ph = unique.map(() => '?').join(',');
  const { results } = await db
    .prepare(`SELECT * FROM product_extras WHERE active = 1 AND public_id IN (${ph})`)
    .bind(...unique)
    .all<ProductExtra>();
  return results ?? [];
}

/** Extras belonging to a product, selected by prefixed public IDs. */
export async function getExtrasByPublicIds(
  db: D1Database,
  productId: number,
  publicIds: string[],
): Promise<ProductExtra[]> {
  if (publicIds.length === 0) return [];
  const ph = publicIds.map(() => '?').join(',');
  const { results } = await db
    .prepare(
      `SELECT * FROM product_extras WHERE product_id = ? AND active = 1 AND public_id IN (${ph}) ORDER BY position, id`,
    )
    .bind(productId, ...publicIds)
    .all<ProductExtra>();
  return results ?? [];
}

/** Active extras for the given ids that belong to `productId` (drops foreign/inactive). */
export async function getExtrasByIds(
  db: D1Database,
  productId: number,
  ids: number[],
): Promise<ProductExtra[]> {
  if (ids.length === 0) return [];
  const ph = ids.map(() => '?').join(',');
  const { results } = await db
    .prepare(
      `SELECT * FROM product_extras WHERE product_id = ? AND active = 1 AND id IN (${ph}) ORDER BY position, id`,
    )
    .bind(productId, ...ids)
    .all<ProductExtra>();
  return results ?? [];
}

// ── Admin writes ─────────────────────────────────────────────────────────────

/** The statement that names, or clears, one of a product's axes. */
function optionStatement(db: D1Database, productId: number, position: OptionPosition, name: string | null) {
  return name
    ? db
        .prepare(
          `INSERT INTO product_options (product_id, position, name) VALUES (?, ?, ?)
           ON CONFLICT (product_id, position) DO UPDATE SET name = excluded.name`,
        )
        .bind(productId, position, name)
    : db.prepare('DELETE FROM product_options WHERE product_id = ? AND position = ?').bind(productId, position);
}

/**
 * The first axis's name on a product (« Taille »); null clears it. Written
 * twice: `product_options` for this core, `variant_label` for an older one.
 */
export async function setVariantLabel(
  db: D1Database,
  productId: number,
  label: string | null,
): Promise<void> {
  const name = label?.trim() || null;
  await db.batch([
    db.prepare('UPDATE products SET variant_label = ? WHERE id = ?').bind(name, productId),
    optionStatement(db, productId, 1, name),
  ]);
}

/** Both axis names of a product (ADR 0041); a null name clears its axis, and no first clears both. */
export async function setProductOptions(db: D1Database, productId: number, names: OptionNames): Promise<void> {
  const first = names.first?.trim() || null;
  const second = first ? names.second?.trim() || null : null;
  await db.batch([
    db.prepare('UPDATE products SET variant_label = ? WHERE id = ?').bind(first, productId),
    optionStatement(db, productId, 1, first),
    optionStatement(db, productId, 2, second),
  ]);
}

/** A variant's values and the label composed of them; `label` alone is a first value. */
function labelled(v: { label?: string; option1?: string; option2?: string | null }) {
  const option1 = (v.option1 ?? v.label ?? '').trim();
  const option2 = v.option2?.trim() || null;
  return { label: composeVariantLabel(option1, option2), option1, option2 };
}

export async function createVariant(
  db: D1Database,
  productId: number,
  v: {
    /** The first value, for a caller that knows one axis; else option1 and option2. */
    label?: string;
    option1?: string;
    option2?: string | null;
    price_cents: number;
    stock: number;
    sku: string | null;
    image_id?: number | null;
    position?: number;
    weight_grams?: number | null;
    net_quantity?: number | null;
    net_unit?: string | null;
  },
): Promise<void> {
  // Default position appends to the end of the list (so new rows don't jump up top).
  const position = v.position ?? (await nextPosition(db, 'product_variants', productId));
  const values = labelled(v);
  // Its first price starts its history in the same batch (migration 0075,
  // ticket #316): an INSERT is the writer's to record, a change the trigger's.
  await withPublicId('variant', (publicId) =>
    db.batch([
      db
        .prepare(
          `INSERT INTO product_variants (product_id, label, option1, option2, price_cents, stock, sku, image_id, position, weight_grams, net_quantity, net_unit, public_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          productId,
          values.label,
          values.option1,
          values.option2,
          v.price_cents,
          v.stock,
          v.sku,
          v.image_id ?? null,
          position,
          v.weight_grams ?? null,
          v.net_quantity ?? null,
          v.net_unit ?? null,
          publicId,
        ),
      db
        .prepare(
          'INSERT INTO price_history (product_id, variant_id, price_cents) SELECT product_id, id, price_cents FROM product_variants WHERE public_id = ?',
        )
        .bind(publicId),
    ]),
  );
  // A new variant changes the page (ticket #277); an edit or a removal moves
  // the date through migration 0067's triggers.
  await touchProduct(db, productId);
}

/** `stock: null` leaves the stock as it is, as `updateProduct()` does (ticket #292). */
export async function updateVariant(
  db: D1Database,
  id: number,
  v: {
    /** The first value, for a caller that knows one axis; else option1 and option2. */
    label?: string;
    option1?: string;
    option2?: string | null;
    price_cents: number;
    stock: number | null;
    sku: string | null;
    image_id?: number | null;
    weight_grams?: number | null;
    net_quantity?: number | null;
    net_unit?: string | null;
  },
): Promise<void> {
  // An undefined net quantity keeps the stored pair: a form opened before
  // ticket #310 sends none, which is not a pair cleared.
  const netGiven = v.net_quantity !== undefined ? 1 : 0;
  const values = labelled(v);
  await db
    .prepare(
      `UPDATE product_variants SET label = ?, option1 = ?, option2 = ?, price_cents = ?, stock = COALESCE(?, stock), sku = ?, image_id = ?, weight_grams = ?,
         net_quantity = CASE WHEN ? THEN ? ELSE net_quantity END,
         net_unit = CASE WHEN ? THEN ? ELSE net_unit END
       WHERE id = ?`,
    )
    .bind(
      values.label,
      values.option1,
      values.option2,
      v.price_cents,
      v.stock,
      v.sku,
      v.image_id ?? null,
      v.weight_grams ?? null,
      netGiven,
      v.net_quantity ?? null,
      netGiven,
      v.net_unit ?? null,
      id,
    )
    .run();
}

/** Null out any variant that referenced a now-deleted gallery image. */
export async function clearVariantImage(db: D1Database, imageId: number): Promise<void> {
  await db
    .prepare('UPDATE product_variants SET image_id = NULL WHERE image_id = ?')
    .bind(imageId)
    .run();
}

export async function deleteVariant(db: D1Database, id: number): Promise<void> {
  await db.prepare('DELETE FROM product_variants WHERE id = ?').bind(id).run();
}

export async function createExtra(
  db: D1Database,
  productId: number,
  e: { label: string; price_delta_cents: number; position?: number },
): Promise<void> {
  const position = e.position ?? (await nextPosition(db, 'product_extras', productId));
  await withPublicId('extra', (publicId) =>
    db
      .prepare(
        `INSERT INTO product_extras (product_id, label, price_delta_cents, position, public_id)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .bind(productId, e.label, e.price_delta_cents, position, publicId)
      .run(),
  );
  await touchProduct(db, productId);
}

/** Next position (MAX+1) for a product's variant/extra list — keeps new rows at the end. */
async function nextPosition(
  db: D1Database,
  table: 'product_variants' | 'product_extras',
  productId: number,
): Promise<number> {
  const row = await db
    .prepare(`SELECT COALESCE(MAX(position), -1) AS m FROM ${table} WHERE product_id = ?`)
    .bind(productId)
    .first<{ m: number }>();
  return (row?.m ?? -1) + 1;
}

export async function updateExtra(
  db: D1Database,
  id: number,
  e: { label: string; price_delta_cents: number },
): Promise<void> {
  await db
    .prepare('UPDATE product_extras SET label = ?, price_delta_cents = ? WHERE id = ?')
    .bind(e.label, e.price_delta_cents, id)
    .run();
}

export async function deleteExtra(db: D1Database, id: number): Promise<void> {
  await db.prepare('DELETE FROM product_extras WHERE id = ?').bind(id).run();
}

/**
 * Apply the whole variants + extras editor in one shot (so a single "Save changes"
 * persists everything). Reads parallel array fields posted alongside the product
 * form. Rows are matched positionally; each row always emits every field, so the
 * arrays stay aligned. Empty-`*_id` rows with a non-blank label are CREATES; rows
 * whose id appears in `*_remove` are DELETED; the rest are UPDATES.
 *
 *   variant_group_label                          → the group display name ("Size")
 *   v_id[], v_label[], v_price[], v_stock[],
 *   v_stock_seen[], v_sku[], v_image[], v_weight[] → one entry per variant row
 *   v_remove[]                                   → variant ids to delete
 *   e_id[], e_label[], e_price[]                 → one entry per extra row
 *   e_remove[]                                   → extra ids to delete
 *
 * Prices arrive in major units and are scaled to `currency`.
 */
/**
 * Reject a mistyped variant weight with nothing written. This is separate from
 * applyVariantForm so the route can run it BEFORE the product/image/category
 * writes — validating mid-way produced a half-saved edit behind an error page,
 * and under weight pricing a silently dropped weight is a mis-quoted order.
 */
export function validateVariantWeights(
  form: FormData,
  weightUnit: WeightUnit,
): string | null {
  const raws = form.getAll('v_weight').map((v) => String(v));
  for (let i = 0; i < raws.length; i++) {
    const parsed = toGrams(raws[i]!, weightUnit);
    if (parsed.status !== 'error') continue;
    const what =
      parsed.reason === 'negative'
        ? t('admin.products.error.weightNegative')
        : parsed.reason === 'precision'
          ? t('admin.products.error.weightPrecision', { unite: weightUnit })
          : parsed.reason === 'over_limit'
            ? t('admin.products.error.weightOverLimit')
            : t('admin.products.error.weightNotNumber');
    // The row's sentence continues after the colon, so it starts in lower case.
    return t('admin.products.error.variantRow', {
      numero: i + 1,
      erreur: what.charAt(0).toLowerCase() + what.slice(1),
    });
  }
  return null;
}

/**
 * Reject a mistyped variant net quantity with nothing written, as
 * `validateVariantWeights()` does and for the same reason: run BEFORE the
 * route's first write (ticket #310). A blank quantity inherits the product's.
 */
export function validateVariantNetQuantities(form: FormData): string | null {
  const quantities = form.getAll('v_net_quantity').map((v) => String(v));
  const units = form.getAll('v_net_unit').map((v) => String(v));
  for (let i = 0; i < quantities.length; i++) {
    const parsed = parseNetQuantity(quantities[i]!, units[i] ?? '');
    if (parsed.status !== 'error') continue;
    const what = netQuantityProblem(parsed.reason);
    return t('admin.products.error.variantRow', {
      numero: i + 1,
      erreur: what.charAt(0).toLowerCase() + what.slice(1),
    });
  }
  return null;
}

/** A variant whose stock moved while the form was open: not written (ticket #292). */
export interface VariantStockConflict {
  label: string;
  current: number;
}

export async function applyVariantForm(
  db: D1Database,
  productId: number,
  form: FormData,
  currency: string,
  weightUnit: WeightUnit = 'g',
): Promise<{ error?: string; stockConflicts?: VariantStockConflict[] }> {
  const str = (name: string) => form.getAll(name).map((v) => String(v));
  const ids = (name: string) =>
    new Set(form.getAll(name).map((v) => Number(v)).filter((n) => Number.isInteger(n) && n > 0));
  const price = (s: string) => {
    const n = Number(String(s).trim());
    return Number.isFinite(n) && n > 0 ? toMinorUnits(n, currency) : 0;
  };
  const count = (s: string) => {
    const n = Number(String(s).trim());
    return Number.isInteger(n) && n > 0 ? n : 0;
  };
  // Blank inherits the product's weight; an explicit 0 is a known weight and must
  // survive as 0 rather than collapsing back to "inherit".
  const weight = (s: string): number | null => {
    const parsed = toGrams(String(s ?? ''), weightUnit);
    return parsed.status === 'ok' ? parsed.grams : null;
  };

  // Endpoints must call validateVariantWeights BEFORE their first write; this
  // recheck only guards direct callers that skipped it.
  const invalid = validateVariantWeights(form, weightUnit) ?? validateVariantNetQuantities(form);
  if (invalid) return { error: invalid };
  // Judged above: a row here is a pair, or nothing to inherit it.
  const netOf = (quantity: string, unit: string): { net_quantity: number | null; net_unit: string | null } => {
    const parsed = parseNetQuantity(quantity, unit);
    return parsed.status === 'ok'
      ? { net_quantity: parsed.value.quantity, net_unit: parsed.value.unit }
      : { net_quantity: null, net_unit: null };
  };

  // The variant group label (null clears it).
  await setVariantLabel(db, productId, String(form.get('variant_group_label') ?? '').trim() || null);

  // Only allow image links to THIS product's gallery images.
  const galleryIds = new Set((await listProductImages(db, productId)).map((i) => i.id));
  const pickImage = (s: string): number | null => {
    const n = Number(String(s).trim());
    return Number.isInteger(n) && galleryIds.has(n) ? n : null;
  };

  // ── Variants ────────────────────────────────────────────────────────────────
  const vRemove = ids('v_remove');
  for (const vid of vRemove) {
    const v = await getVariant(db, vid);
    if (v && v.product_id === productId) await deleteVariant(db, vid);
  }
  const vIds = str('v_id');
  const vLabels = str('v_label');
  const vPrices = str('v_price');
  const vStocks = str('v_stock');
  // The stock each existing row showed when the form opened (ticket #292).
  const vStocksSeen = str('v_stock_seen');
  const stockConflicts: VariantStockConflict[] = [];
  const vSkus = str('v_sku');
  const vImages = str('v_image');
  const vWeights = str('v_weight');
  // Absent from a form opened before ticket #310: then nothing is sent, and a
  // variant's net quantity must stay as it is rather than read as cleared.
  const netSent = form.has('v_net_quantity');
  const vNetQuantities = str('v_net_quantity');
  const vNetUnits = str('v_net_unit');
  for (let i = 0; i < vLabels.length; i++) {
    const id = Number(vIds[i]);
    const label = (vLabels[i] ?? '').trim();
    if (Number.isInteger(id) && vRemove.has(id)) continue; // already deleted
    const parsedWeight = weight(vWeights[i] ?? '');
    const fields = {
      label,
      price_cents: price(vPrices[i] ?? ''),
      stock: count(vStocks[i] ?? ''),
      sku: (vSkus[i] ?? '').trim() || null,
      image_id: pickImage(vImages[i] ?? ''),
      weight_grams: parsedWeight ?? null,
      ...(netSent ? netOf(vNetQuantities[i] ?? '', vNetUnits[i] ?? '') : {}),
    };
    if (Number.isInteger(id) && id > 0) {
      if (!label) continue; // a cleared label on an existing row → ignore (use Remove to delete)
      const v = await getVariant(db, id);
      if (!v || v.product_id !== productId) continue;
      // Counted, never written back (ticket #292). A row without the value it
      // showed comes from a page opened before the rule: written as it was.
      const shown = readShownStock(vStocksSeen[i]);
      await updateVariant(db, id, { ...fields, stock: shown === null ? fields.stock : null });
      if (shown !== null) {
        const counted = await countStock(db, { kind: 'variant', id }, shown, fields.stock);
        if (counted.status === 'conflict') stockConflicts.push({ label, current: counted.current });
      }
    } else if (label) {
      // A new variant had no stock to show: created with the one typed.
      await createVariant(db, productId, fields);
    }
  }

  // ── Extras ──────────────────────────────────────────────────────────────────
  const eRemove = ids('e_remove');
  for (const eid of eRemove) {
    const e = await getExtra(db, eid);
    if (e && e.product_id === productId) await deleteExtra(db, eid);
  }
  const eIds = str('e_id');
  const eLabels = str('e_label');
  const ePrices = str('e_price');
  for (let i = 0; i < eLabels.length; i++) {
    const id = Number(eIds[i]);
    const label = (eLabels[i] ?? '').trim();
    if (Number.isInteger(id) && eRemove.has(id)) continue;
    const fields = { label, price_delta_cents: price(ePrices[i] ?? '') };
    if (Number.isInteger(id) && id > 0) {
      if (!label) continue;
      const e = await getExtra(db, id);
      if (e && e.product_id === productId) await updateExtra(db, id, fields);
    } else if (label) {
      await createExtra(db, productId, fields);
    }
  }
  return stockConflicts.length > 0 ? { stockConflicts } : {};
}

/** Decrement a variant's stock (clamped at 0) — the variant is the inventory unit. */
export async function decrementVariantStock(
  db: D1Database,
  variantId: number,
  qty: number,
): Promise<void> {
  await db
    .prepare('UPDATE product_variants SET stock = MAX(0, stock - ?) WHERE id = ?')
    .bind(qty, variantId)
    .run();
}
