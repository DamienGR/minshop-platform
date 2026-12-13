import type { Product } from '../products/db';
import type { ProductVariant, ProductExtra } from '../products/variants';
import type { ProductCustomField } from '../products/customization';
import { productImageUrl } from '../products/image';
import { toMajorUnits } from '../../money';
import { displayPrice } from '../products/displayPrice';
import { activeSalePercent, salePriceCents } from '../products/sale';

/** A purchasable variant in catalog form (price in both major + minor units). */
export interface CatalogVariant {
  /** Prefixed public ID (`var_…`) — never a row ID. */
  id: string;
  label: string;
  price: { amount: number; cents: number; currency: string };
  in_stock: boolean;
  sku: string | null;
}

/** A checkbox add-on in catalog form — a price delta layered on the line. */
export interface CatalogExtra {
  /** Prefixed public ID (`xtra_…`) — never a row ID. */
  id: string;
  label: string;
  price_delta: { amount: number; cents: number; currency: string };
}

/**
 * A free-text field the buyer answers (ticket #125): what the JSON checkout's
 * `customization` object must hold for this product, keyed by `id`.
 */
export interface CatalogCustomizationField {
  /** Prefixed public ID (`cfld_…`) — never a row ID. */
  id: string;
  label: string;
  help: string | null;
  /** In characters. */
  max_length: number;
  /** Whether it must be answered — when it is asked at all (`extra_id`). */
  required: boolean;
  /** The extra (`xtra_…`) the field goes with: asked only when that extra is
   *  in the line's `extra_ids`. null = always asked. */
  extra_id: string | null;
}

/**
 * The public, machine-readable shape of a product — what the `/api/products`
 * catalog endpoints return for agents/tools. Stable, self-describing, with
 * ABSOLUTE urls so a consumer needs no base-url knowledge. Pure (no bindings) so
 * it's unit-testable and reusable across the list + detail routes.
 *
 * `variant_label` flags products that have a variant group (so a list consumer
 * knows to fetch the detail). `variants`/`extras`/`customization_fields` are
 * populated only on the detail route — the list stays lightweight.
 *
 * Availability is exposed as `in_stock` only — NOT an exact count. A public,
 * pollable browse endpoint that returned exact quantities would leak sales
 * velocity (poll over time, watch it drop). Agents get the precise remaining
 * amount transactionally, in the checkout stock-shortfall error, not here.
 */
export interface CatalogProduct {
  /** Prefixed public ID (`prod_…`) — never a row ID. */
  id: string;
  slug: string;
  name: string;
  description: string | null;
  /** The price the product page shows (ticket #280): with variants, the
   *  lowest of theirs, never the base price they replace. */
  price: { amount: number; cents: number; currency: string };
  /** True when the variants are not all at one price: `price` is « from ». */
  price_varies: boolean;
  in_stock: boolean;
  variant_label: string | null;
  categories: string[];
  image: string;
  url: string;
  variants?: CatalogVariant[];
  extras?: CatalogExtra[];
  customization_fields?: CatalogCustomizationField[];
}

const money = (cents: number, currency: string) => ({
  amount: toMajorUnits(cents, currency), // major units (e.g. 24.0)
  cents, // minor units (Stripe-style)
  currency: currency.toUpperCase(),
});

/**
 * Serialize a product (+ its category names) into the catalog shape. Pass
 * `options.variants`/`options.extras` (detail route) to embed them; when variants
 * are present they are the inventory unit, so top-level `in_stock` derives from
 * them rather than the product row.
 */
export function toCatalogProduct(
  p: Product,
  categoryNames: string[],
  origin: string,
  options: {
    /** Today in the shop's calendar (ticket #316): every price is the one
     *  paid that day, a reduction in force taken off. No struck price: an
     *  agent that copies a figure copies the one the checkout charges. */
    today: string;
    variants?: ProductVariant[];
    /** A listing's active variants (`card_variants`), for the price and the
     *  availability, when the full variants are not embedded. */
    listedVariants?: readonly Pick<ProductVariant, 'price_cents' | 'stock'>[];
    extras?: ProductExtra[];
    customFields?: ProductCustomField[];
    imageBaseUrl?: string;
  },
): CatalogProduct {
  const percent = activeSalePercent(p, options.today);
  const sold = <T extends { price_cents: number }>(row: T): T => ({
    ...row,
    price_cents: salePriceCents(row.price_cents, percent),
  });
  const variants = options.variants?.map(sold);
  const extras = options.extras;
  // The variants the price and availability come from: the embedded ones, else
  // the listing's. A product read without either has none as far as we know.
  const known = variants ?? options.listedVariants?.map(sold) ?? [];
  const hasVariants = known.length > 0;
  const price = displayPrice(sold(p), known);

  const out: CatalogProduct = {
    id: requirePublicId(p.public_id, p.id, 'product'),
    slug: p.slug,
    name: p.name,
    description: p.description,
    price: money(price.cents, p.currency),
    price_varies: price.varies,
    // With variants, availability comes from them (the variant is the SKU).
    in_stock: hasVariants ? known.some((v) => v.stock > 0) : p.stock > 0,
    variant_label: p.variant_label,
    categories: categoryNames,
    image: new URL(productImageUrl(p.image_key, options.imageBaseUrl ?? ''), origin).href,
    url: new URL(`/products/${p.slug}`, origin).href,
  };

  if (variants) {
    out.variants = variants.map((v) => ({
      id: requirePublicId(v.public_id, v.id, 'variant'),
      label: v.label,
      price: money(v.price_cents, p.currency),
      in_stock: v.stock > 0,
      sku: v.sku,
    }));
  }
  if (extras) {
    out.extras = extras.map((e) => ({
      id: requirePublicId(e.public_id, e.id, 'extra'),
      label: e.label,
      price_delta: money(e.price_delta_cents, p.currency),
    }));
  }
  if (options.customFields) {
    // A field that goes with an extra the product no longer offers is never
    // asked (customization.ts): it is not described either.
    out.customization_fields = options.customFields
      .filter((f) => f.extra_id == null || (extras ?? []).some((e) => e.id === f.extra_id))
      .map((f) => ({
        id: requirePublicId(f.public_id, f.id, 'custom field'),
        label: f.label,
        help: f.help_text,
        max_length: f.max_length,
        required: f.required === 1,
        extra_id: f.extra_id == null ? null : requirePublicId(f.extra_public_id, f.extra_id, 'extra'),
      }));
  }
  return out;
}

/**
 * A row reaching a public serializer without its public ID is a deploy-order
 * bug (backfill must run before cutover) — fail loudly rather than leak the
 * numeric row ID.
 */
export function requirePublicId(publicId: string | null, rowId: number, kind: string): string {
  if (!publicId) throw new Error(`${kind} row ${rowId} has no public_id — run the backfill`);
  return publicId;
}
