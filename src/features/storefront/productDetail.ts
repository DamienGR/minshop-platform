import type { D1Database } from '@cloudflare/workers-types';
import type { StoreSettings } from '../settings/db';
import { getProductBySlug, type Product } from '../products/db';
import { getRelatedStored, storeRelatedIds } from '../search';
import { readProductPageRows } from './reads';
import { enabledMethods } from '../payments';
import { markdownExcerpt, renderMarkdown } from '../pages/markdown.ts';
import { productImageSources, productImageUrl, type ImageDelivery } from '../products/image';
import { stockState } from '../products/stock';
import { displayPrice } from '../products/displayPrice';
import { netQuantityText, sharedUnitTexts, unitPriceText, variantNetQuantity } from '../products/netQuantity';
import { catalogPath } from '../settings/home';
import { formatMoney } from '../../money';
import { requirePublicId } from '../catalog/serialize';
import { parsePublicId } from '../ids/publicId';
import { buildProductCard, productHref, VARIANT_PARAM, variantHref } from './productCard';
import { parsePriceHistory, soldProduct, type SaleContext } from '../products/sale';
import { saleCacheControl } from '../cache/public';
import { customFieldName } from '../products/customization';
import { readTags } from '../products/tags';
import { resolveUnitWeight } from '../shipping/weight';
import type { ShippingConfig } from '../shipping/calculator';
import { breadcrumbList, jsonLdText, productStructuredData, productTrail } from '../seo/structuredData';
import { t } from '../i18n';
import { resolveProductFields } from '../productFields/fields';
import { activeProductFields } from '../productFields/active';
import { optionNames } from '../products/variants';
import { productAxes, sameValue, variantValues } from '../products/options';
import type {
  ProductDetailModel,
  ProductPurchaseModel,
  ProductSeoModel,
  StorefrontGalleryImage,
  StorefrontImage,
  ThemeProductField,
  ThemeText,
} from './models';

/**
 * The product-detail loader.
 *
 * This route was the densest in the storefront: parallel graph reads, a
 * background backfill, cache tagging, variant and extra availability, gallery
 * derivation, SEO, runtime payment toggles, and two different purchase forms.
 * All of it lives here, so the template receives three finished models and
 * decides only composition.
 *
 * The route keeps what is not presentation: the 404, the metadata tags, the
 * JSON-LD script, and cache tagging.
 */

const RELATED_TARGET = 4;
const HERO_SIZES = '(min-width: 768px) 528px, calc(100vw - 48px)';
const THUMBNAIL_SIZES = '64px';
const RELATED_CARD_SIZES = '(min-width: 1024px) 252px, calc(50vw - 36px)';

export type LoadedProductDetail =
  | { status: 'not_found' }
  | {
      status: 'ok';
      model: ProductDetailModel;
      seo: ProductSeoModel;
      purchase: ProductPurchaseModel;
      /** Cache tags for the response; the route attaches them. */
      cacheTagIds: (string | null)[];
      /** A shorter shared TTL when a reduction on the page changes tonight
       *  (ticket #316, `saleCacheControl()`); null keeps the shared one. */
      cacheControl: string | null;
      /** Set when the semantic-neighbour column was empty and should be
       *  backfilled after the response is sent. */
      backfillRelated: (() => Promise<void>) | null;
    };

export interface ProductDetailOptions {
  slug: string | undefined;
  searchParams: URLSearchParams;
  settings: StoreSettings | undefined;
  imageBaseUrl: string;
  delivery: ImageDelivery | undefined;
  currency: string;
  /** Today in the shop's calendar, for the reductions (ticket #316). */
  sale: SaleContext;
  /** Absolute origin for SEO URLs. */
  origin: string;
  pathname: string;
  /** The shop's name, as the shell prints it: the products' brand. */
  storeName: string;
  /** The shipping in force (`shippingFor()`), for the rates the structured
   *  data announces (ticket #279); null says none. */
  shipping?: ShippingConfig | null;
  /** The theme's texts, already resolved from what middleware read for the
   *  shell (`requestThemeTexts()`, ticket #225): the page reads none of its
   *  own. `{}` when the theme declares none. */
  texts?: Record<string, ThemeText>;
  /** The technical-sheet fields to resolve (ticket #309): the active theme's
   *  unless a test passes its own. */
  productFields?: readonly ThemeProductField[];
}

function heroImage(
  product: Product,
  options: ProductDetailOptions,
): StorefrontImage {
  const sources = productImageSources(product.image_key, {
    baseUrl: options.imageBaseUrl,
    delivery: options.delivery,
    usage: 'detail',
    sizes: HERO_SIZES,
  });
  return {
    src: sources.src,
    ...(sources.srcset ? { srcset: sources.srcset } : {}),
    ...(sources.sizes ? { sizes: sources.sizes } : {}),
    alt: product.name,
    // The product hero is the page's LCP candidate.
    priority: true,
  };
}

export async function loadProductDetail(
  db: D1Database,
  options: ProductDetailOptions,
): Promise<LoadedProductDetail> {
  const product = options.slug ? await getProductBySlug(db, options.slug) : null;
  // A deactivated product is gone from the shop, as the JSON catalogue and the
  // cart already said: its old URL served a page nobody could buy from
  // (certification, step 10).
  if (!product || !product.active) return { status: 'not_found' };

  // Independent once the product is known: one D1 batch (reads.ts says why),
  // beside the stored neighbours, which only a semantic-search shop has. The
  // category top-up is read whether or not they fill the row — twice the
  // target covers any shortfall, and inside the batch it costs no call.
  const [{ priceHistory, categories, variants: regularVariants, options: axisRows, extras, customFields, images: gallery, related: byCategory, tree }, storedRelated] =
    await Promise.all([
      readProductPageRows(db, product.id, RELATED_TARGET * 2),
      getRelatedStored(product, RELATED_TARGET),
    ]);

  const semantic = storedRelated ?? [];
  let related = semantic;
  if (related.length < RELATED_TARGET) {
    const seen = new Set(related.map((p) => p.id));
    related = [...related, ...byCategory.filter((p) => !seen.has(p.id))].slice(0, RELATED_TARGET);
  }

  // Every price below as sold today (ticket #316): a reduction in force comes
  // off the product's and each variant's, the page, its JSON-LD and its form
  // alike, as the cart and the checkout charge it.
  const sold = soldProduct(product, regularVariants, parsePriceHistory(priceHistory), options.sale);
  const variants = sold.variants;
  const hasVariants = variants.length > 0;
  // The extras the page offers, by row id: a personalisation field that goes
  // with one is asked under it, and one whose extra is gone is not asked at
  // all — no box to tick, as the cart and the checkout judge it
  // (customization.ts, migration 0064).
  const extraIds = new Map(extras.map((extra) => [extra.id, requirePublicId(extra.public_id, extra.id, 'extra')]));
  const askedFields = customFields.filter((field) => field.extra_id == null || extraIds.has(field.extra_id));
  const state = stockState(product.stock);
  // With variants the inventory unit is the variant, so availability comes from
  // them; otherwise from the product's own stock.
  const soldOut = hasVariants ? variants.every((v) => v.stock <= 0) : state === 'out';

  // The rule every surface shares (ticket #280): llms.txt and the JSON
  // catalogue say the same price as this page.
  const price = displayPrice(sold.product, variants);
  const displayPriceCents = price.cents;
  const priceVaries = price.varies;

  // A variant's linked image reaches the markup as the gallery anchor — a pimg_
  // public ID, never the row FK and never the storage key. The old image_key
  // fallback published R2 object names into DOM ids and data-image-id, which is
  // the same boundary violation as leaking a row ID: a public page should say
  // nothing about how the store names its objects.
  const galleryAnchor = (imageId: number | null): string => {
    const image = imageId == null ? undefined : gallery.find((g) => g.id === imageId);
    return image ? requirePublicId(image.public_id, image.id, 'product image') : '';
  };
  const firstInStockIndex = variants.findIndex((v) => v.stock > 0);
  // The variant the page's address names (`?variant=var_…`, ticket #278): the
  // address each variant's offer gives search engines, which Google requires
  // of a group whose variants share one page. Checked when it can be bought,
  // so its price and photo are the page's; a sold-out one never is (the form
  // would send an option nobody can buy), nor one of another product.
  const named = parsePublicId(options.searchParams.get(VARIANT_PARAM), 'variant');
  const namedIndex = named ? variants.findIndex((v) => v.public_id === named && v.stock > 0) : -1;
  const selectedIndex = namedIndex >= 0 ? namedIndex : firstInStockIndex;
  // The axes (ADR 0041): a value sells while one of its combinations does;
  // the one checked is the default variant's.
  const defaultValues = selectedIndex >= 0 ? variantValues(variants[selectedIndex]!) : null;
  const axes = productAxes(optionNames(axisRows, product.variant_label), variants).map((axis) => ({
    position: axis.position,
    name: axis.name,
    values: axis.values.map((value) => ({
      value,
      soldOut: !variants.some((v) => v.stock > 0 && sameValue(variantValues(v)[axis.position - 1], value)),
      selected: defaultValues !== null && sameValue(defaultValues[axis.position - 1], value),
    })),
  }));

  const images: StorefrontGalleryImage[] = gallery.map((image, index) => {
    const hero = productImageSources(image.image_key, {
      baseUrl: options.imageBaseUrl,
      delivery: options.delivery,
      usage: 'detail',
      sizes: HERO_SIZES,
    });
    const thumbnail = productImageSources(image.image_key, {
      baseUrl: options.imageBaseUrl,
      delivery: options.delivery,
      usage: 'thumbnail',
      sizes: THUMBNAIL_SIZES,
    });
    return {
      anchor: requirePublicId(image.public_id, image.id, 'product image'),
      // The first frame is what a shopper sees before scrolling, so it is the
      // page's LCP candidate. Saying so on the model keeps the rendered
      // attributes and the fade decision from drifting apart.
      hero: { ...hero, alt: image.alt || product.name, priority: index === 0 },
      thumbnail: { ...thumbnail, alt: '', priority: false },
      // The original, as a page's photo links to it (ticket #320): the
      // ladder stops at the hero's width, and a lightbox is for looking closer.
      full: productImageUrl(image.image_key, options.imageBaseUrl),
    };
  });

  const offered = options.settings ? enabledMethods(options.settings) : [];
  const canCheckout = offered.length > 0;
  const cartEnabled = options.settings?.cartEnabled ?? true;
  const buyNowEnabled = options.settings?.buyNowEnabled ?? true;

  const imagePath = productImageUrl(product.image_key, options.imageBaseUrl);
  const pageUrl = new URL(options.pathname, options.origin).href;
  const absolute = (key: string) => new URL(productImageUrl(key, options.imageBaseUrl), options.origin).href;
  // Every photo of the gallery, the merchant's first first, at the address the
  // social card uses (ticket #278). None rather than the placeholder.
  const photoKeys = [...new Set([product.image_key, ...gallery.map((image) => image.image_key)].filter((key): key is string => key !== null))];
  const variantPhoto = (imageId: number | null): string | null => {
    const image = imageId == null ? undefined : gallery.find((g) => g.id === imageId);
    return image ? absolute(image.image_key) : null;
  };
  const jsonLd = productStructuredData({
    origin: options.origin,
    url: pageUrl,
    currency: options.currency,
    storeName: options.storeName,
    name: product.name,
    description: product.description ? markdownExcerpt(product.description, 5000) : null,
    images: photoKeys.map(absolute),
    sku: product.sku || requirePublicId(product.public_id, product.id, 'product'),
    requiresShipping: product.requires_shipping === 1,
    // Every purchase carries the buyer's text only when a required field is
    // asked whatever the options: one that goes with an extra can be avoided.
    personalised: askedFields.some((field) => field.required === 1 && field.extra_id == null),
    offer: { priceCents: displayPriceCents, available: !soldOut, weightGrams: product.weight_grams },
    variants: variants.map((variant) => ({
      name: `${product.name} — ${variant.label}`,
      sku: variant.sku || requirePublicId(variant.public_id, variant.id, 'variant'),
      image: variantPhoto(variant.image_id),
      url: new URL(
        variantHref(product.slug, requirePublicId(variant.public_id, variant.id, 'variant')),
        options.origin,
      ).href,
      offer: {
        priceCents: variant.price_cents,
        available: variant.stock > 0,
        weightGrams: resolveUnitWeight(product.weight_grams, variant.weight_grams),
      },
    })),
    shipping: options.shipping ?? null,
    handlingDays: options.settings?.handlingDays ?? null,
    returnPolicy: options.settings?.returnPolicy ?? null,
  });
  // The breadcrumb a theme draws (Boutique › catégorie › produit), from the
  // deepest of the product's categories.
  const backHref = catalogPath(options.settings?.homePage);
  const breadcrumb = breadcrumbList(options.origin, [
    { name: t('shell.nav.store'), path: backHref },
    ...productTrail(categories, tree).map((category) => ({ name: category.name, path: `/categories/${category.slug}` })),
    { name: product.name, path: options.pathname },
  ]);

  return {
    status: 'ok',
    cacheTagIds: [product.public_id, ...related.map((candidate) => candidate.public_id)],
    cacheControl: saleCacheControl([product, ...related], options.sale),
    backfillRelated:
      storedRelated === null ? () => storeRelatedIds(product.id, RELATED_TARGET) : null,
    seo: {
      title: product.name,
      seoTitle: product.seo_title,
      // Meta/og description: the merchant's (ticket #216), else plain text
      // from the description, truncated on a word boundary. The JSON-LD above
      // keeps the product's own name and description.
      description:
        product.seo_description ?? (product.description ? markdownExcerpt(product.description, 160) : null),
      imagePath,
      jsonLd: jsonLdText(jsonLd),
      breadcrumbJsonLd: jsonLdText(breadcrumb),
    },
    model: {
      id: requirePublicId(product.public_id, product.id, 'product'),
      name: product.name,
      href: productHref(product.slug),
      description: product.description,
      descriptionHtml: product.description
        ? renderMarkdown(product.description, { baseUrl: options.imageBaseUrl })
        : null,
      formattedPrice: formatMoney(displayPriceCents, options.currency),
      priceCents: sold.product.price_cents,
      currency: options.currency,
      priceVaries,
      compareAtPrice: sold.announcement ? formatMoney(sold.announcement.compareAtCents, options.currency) : null,
      discountPercent: sold.announcement?.discountPercent ?? null,
      // The card's rule (ticket #310); each variant below carries its own.
      ...sharedUnitTexts(sold.product, variants, options.currency),
      soldOut,
      // Deliberately never shown for a product with variants: the product-level
      // count means nothing when the variant is the inventory unit.
      lowStock: !hasVariants && state === 'low',
      digitalDelivery: Boolean(product.file_key),
      tags: readTags(product.tags),
      categories: categories.map((category) => ({
        text: category.name,
        href: `/categories/${category.slug}`,
      })),
      images,
      heroImage: heroImage(product, options),
      related: related.map((candidate) =>
        buildProductCard(candidate, {
          baseUrl: options.imageBaseUrl,
          delivery: options.delivery,
          currency: options.currency,
          sale: options.sale,
          sizes: RELATED_CARD_SIZES,
        }),
      ),
      backHref,
      error: options.searchParams.get('error'),
      texts: options.texts ?? {},
      fields: resolveProductFields(options.productFields ?? activeProductFields, product.fields, {
        baseUrl: options.imageBaseUrl,
      }),
    },
    purchase: {
      productId: requirePublicId(product.public_id, product.id, 'product'),
      cartAction: '/api/cart',
      expressAction: '/express',
      hasOptions: hasVariants || extras.length > 0 || askedFields.length > 0,
      soldOut,
      showAddToCart: cartEnabled,
      // Buy now is express (it skips the cart), so it survives the cart being
      // switched off — but not the absence of any rail that can take money.
      showBuyNow: buyNowEnabled && canCheckout,
      variantLabel: product.variant_label,
      options: axes,
      variants: variants.map((variant, index) => ({
        id: requirePublicId(variant.public_id, variant.id, 'variant'),
        label: variant.label,
        formattedPrice: formatMoney(variant.price_cents, options.currency),
        priceCents: variant.price_cents,
        compareAtPrice: sold.variantAnnouncements[index]
          ? formatMoney(sold.variantAnnouncements[index].compareAtCents, options.currency)
          : null,
        discountPercent: sold.variantAnnouncements[index]?.discountPercent ?? null,
        unitPrice: unitPriceText(variant.price_cents, variantNetQuantity(variant, product), options.currency),
        netQuantity: netQuantityText(variantNetQuantity(variant, product)),
        soldOut: variant.stock <= 0,
        defaultSelected: index === selectedIndex,
        fromAddress: index === namedIndex,
        imageAnchor: galleryAnchor(variant.image_id),
        option1: variantValues(variant)[0],
        option2: variantValues(variant)[1],
      })),
      extras: extras.map((extra) => ({
        id: requirePublicId(extra.public_id, extra.id, 'extra'),
        label: extra.label,
        formattedPriceDelta: formatMoney(extra.price_delta_cents, options.currency),
        priceDeltaCents: extra.price_delta_cents,
      })),
      customFields: askedFields.map((field) => {
        const id = requirePublicId(field.public_id, field.id, 'custom field');
        return {
          name: customFieldName(id),
          inputId: `custom-${id}`,
          label: field.label,
          help: field.help_text,
          maxLength: field.max_length,
          required: field.required === 1,
          extraId: field.extra_id == null ? null : (extraIds.get(field.extra_id) ?? null),
        };
      }),
    },
  };
}
