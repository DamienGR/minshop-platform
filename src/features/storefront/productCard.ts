import { parseCardSecondImage, parseCardVariants, type ListedProduct } from '../products/cardVariants';
import { readTags } from '../products/tags';
import { productImageSources, type ImageDelivery } from '../products/image';
import { requirePublicId } from '../catalog/serialize';
import { stockState } from '../products/stock';
import { formatMoney } from '../../money';
import { displayPrice } from '../products/displayPrice';
import { sharedUnitTexts } from '../products/netQuantity';
import { parsePriceHistory, soldProduct, type SaleContext } from '../products/sale';
import type { ProductCardModel, StorefrontImage } from './models';
import { swatchAxis, swatches, variantValues } from '../products/options';

/**
 * Builders that turn authoritative product data into the presentation models
 * store-owned templates receive. Pure: no D1, no R2, no request context. Every
 * decision a template must not make — which delivery mode, which width ladder,
 * how money reads, whether the row is purchasable — is made here.
 */

export interface StorefrontImageOptions {
  /** config.images.baseUrl. Empty string keeps original `/images/...` delivery. */
  baseUrl?: string;
  /** The store's runtime image-delivery setting, already read from settings. */
  delivery?: ImageDelivery;
  /** Browser sizing hint for the slot this image occupies. */
  sizes?: string;
  /**
   * Marks the page's likely LCP image. Upstream owns this, not the template:
   * it selects the wider fallback candidate AND the eager/high-priority
   * attributes, and those two must never disagree. Carrying it on the resolved
   * image is what makes desync impossible.
   */
  priority?: boolean;
}

/**
 * Resolve an image key into final URLs. `usage` follows `priority` exactly as
 * ProductImage did — a priority image is the large one on the page, so it takes
 * the detail-sized fallback candidate.
 */
export function buildStorefrontImage(
  imageKey: string | null,
  alt: string,
  options: StorefrontImageOptions = {},
): StorefrontImage {
  const priority = options.priority ?? false;
  const sources = productImageSources(imageKey, {
    baseUrl: options.baseUrl,
    delivery: options.delivery,
    usage: priority ? 'detail' : 'card',
    sizes: options.sizes,
  });

  return {
    src: sources.src,
    ...(sources.srcset ? { srcset: sources.srcset } : {}),
    ...(sources.sizes ? { sizes: sources.sizes } : {}),
    alt,
    priority,
  };
}

export interface ProductCardOptions extends StorefrontImageOptions {
  /**
   * Currency to format the price in. Required, not defaulted: a default would
   * either read the store config — making this builder binding-aware, which is
   * what it must not be — or silently format in the wrong currency. Loaders
   * pass the store's configured currency.
   */
  currency: string;
  /**
   * Today in the shop's calendar (ticket #316): the reductions in force. Required
   * for the same reason as `currency`: a card that forgot it would show the
   * regular price of a product the checkout sells reduced.
   */
  sale: SaleContext;
}


/** A product's storefront URL: its card's `href` and its page's (ticket #84),
 *  built in one place so the two cannot disagree. */
export function productHref(slug: string): string {
  return `/products/${slug}`;
}

/** The query parameter that opens a product page on one of its variants
 *  (ticket #278): its `var_` public ID. */
export const VARIANT_PARAM = 'variant';

/** The page of a product, opened on one of its variants. */
export function variantHref(slug: string, variantId: string): string {
  return `${productHref(slug)}?${VARIANT_PARAM}=${encodeURIComponent(variantId)}`;
}

/**
 * A product row as a card. Throws on a row without a public ID, matching the
 * catalog serializers: that is a deploy-order bug, and failing loudly beats
 * rendering a numeric row ID into a public page.
 *
 * The row must come from a listing that read its variants (`ListedProduct`,
 * features/products/cardVariants.ts): the type is what stops a new listing
 * from quietly rendering every product as if it had none.
 */
function secondaryImage(product: ListedProduct, options: StorefrontImageOptions): StorefrontImage | null {
  const second = parseCardSecondImage(product.card_second_image);
  return second ? buildStorefrontImage(second.image_key, second.alt ?? product.name, options) : null;
}

/**
 * A card's variants (ADR 0041, point 7): one per value of the axis its
 * swatches stand for, in stock while one of its combinations is, with its
 * first photo. A one-axis product reads exactly as before.
 */
function cardSwatches(
  product: ListedProduct,
  variants: ReturnType<typeof parseCardVariants>,
  options: StorefrontImageOptions,
): Pick<ProductCardModel, 'variantLabel' | 'variants'> {
  if (variants.length === 0) return { variantLabel: null, variants: [] };
  const image = (key: string | null, alt: string | null, label: string) =>
    key ? buildStorefrontImage(key, alt ?? `${product.name}, ${label}`, options) : null;
  const sources = variants.map((variant) => ({ ...variant, image: variant.image_key, inStock: variant.stock > 0 }));
  if (!sources.some((variant) => variantValues(variant)[1] !== null)) {
    return {
      variantLabel: product.variant_label,
      variants: variants.map((v) => ({ label: v.label, inStock: v.stock > 0, image: image(v.image_key, v.image_alt, v.label) })),
    };
  }
  const position = swatchAxis(sources);
  return {
    variantLabel: position === 2 ? (product.card_option2_name ?? null) : product.variant_label,
    variants: swatches(sources, position).map((swatch) => ({
      label: swatch.label,
      inStock: swatch.inStock,
      image: image(swatch.image, variants.find((v) => v.image_key === swatch.image)?.image_alt ?? null, swatch.label),
    })),
  };
}

export function buildProductCard(
  product: ListedProduct,
  options: ProductCardOptions,
): ProductCardModel {
  // The prices as sold today (ticket #316): a reduction in force comes off
  // every one, and the lowest may announce its reference.
  const sold = soldProduct(
    product,
    parseCardVariants(product.card_variants),
    parsePriceHistory(product.card_price_history),
    options.sale,
  );
  const variants = sold.variants;
  const hasVariants = variants.length > 0;
  // The product page's rules, so a card and the page it links to agree: with
  // variants, the lowest price, "from" when they differ (displayPrice.ts), and
  // availability from the variants themselves (productDetail.ts).
  const price = displayPrice(sold.product, variants);
  // Variant photos are never the LCP image: the card's own image is.
  const variantImage = { ...options, priority: false };

  return {
    id: requirePublicId(product.public_id, product.id, 'product'),
    name: product.name,
    href: productHref(product.slug),
    image: buildStorefrontImage(product.image_key, product.name, options),
    // The gallery's second photo (ticket #319), resolved like the first but
    // never the LCP image: a theme shows it on hover, if at all.
    secondaryImage: secondaryImage(product, variantImage),
    // The store's currency, not the row's: a product row can carry a legacy
    // currency, and the catalog has always displayed one consistent currency.
    formattedPrice: formatMoney(price.cents, options.currency),
    priceVaries: price.varies,
    compareAtPrice: sold.announcement ? formatMoney(sold.announcement.compareAtCents, options.currency) : null,
    discountPercent: sold.announcement?.discountPercent ?? null,
    // The page's rule too (ticket #310): what every variant agrees on, or null.
    // From the prices as sold: a reduced jar costs less per kilo.
    ...sharedUnitTexts(sold.product, variants, options.currency),
    // Availability only — never the count. `stockState` is the authoritative
    // classification; re-deriving `stock > 0` here would fork that rule.
    inStock: hasVariants
      ? variants.some((variant) => variant.stock > 0)
      : stockState(product.stock) !== 'out',
    ...cardSwatches(product, variants, variantImage),
    tags: readTags(product.tags),
  };
}
