/**
 * The structured data the storefront writes (tickets #278 and #279): who
 * sells (the shop, on every page), where a page sits (its breadcrumb), and
 * what a product page offers, on what terms.
 *
 * One rule throughout: a field the shop cannot vouch for is left out. A
 * missing `shippingDetails` costs a rich result; a wrong one is a claim Google
 * holds the merchant to (« Fiches de marchand » in the Search Console), and
 * teaches it to distrust the rest. So the shipping rate is the one the
 * checkout would charge for that product alone, the return policy is the one
 * the merchant wrote in Réglages → Référencement, and a product without a
 * photo has no `image` rather than the placeholder.
 *
 * Pure: the caller resolves settings, shipping and URLs; this shapes them.
 */

import { currencyDecimals, toMajorUnits } from '../../money.ts';
import { LANG } from '../i18n/locale.ts';
import { allowedCountries, shippingZoneFor, type ShippingConfig } from '../shipping/calculator.ts';
import { estimateShipping } from '../shipping/estimate.ts';
import type { DayRange, ReturnPolicy } from './merchant.ts';

const SCHEMA = 'https://schema.org';

/** A node of the graph: what JSON.stringify writes. */
export type JsonLd = { [key: string]: unknown };

/** The shop, the same node on every page: products name it as their seller. */
export const organizationId = (origin: string): string => `${origin}/#organization`;
export const websiteId = (origin: string): string => `${origin}/#website`;

/** Google reads at most this many countries in one return policy. */
const MAX_POLICY_COUNTRIES = 50;

/** The text of a `<script type="application/ld+json">`: `<` escaped, so no
 *  value — a product name, a category — can close the script. */
export function jsonLdText(data: JsonLd): string {
  return JSON.stringify(data).replace(/</g, '\\u003c');
}

/** One value as itself, several as a list: what schema.org readers expect. */
const oneOrMany = <T>(values: T[]): T | T[] => (values.length === 1 ? values[0] : values);

/** Where the shop delivers, by name: the countries of its zones. A catch-all
 *  zone names none, so it is not announced. Empty when shipping is off. */
export function deliveryCountries(shipping: ShippingConfig | null | undefined): string[] {
  return shipping?.enabled ? allowedCountries(shipping) : [];
}

/** The merchant's return policy, for the countries it delivers to. Null
 *  without one or the other: `applicableCountry` is required. */
export function returnPolicyNode(origin: string, policy: ReturnPolicy | null, countries: string[]): JsonLd | null {
  if (!policy || countries.length === 0) return null;
  return {
    '@type': 'MerchantReturnPolicy',
    '@id': `${origin}/#returns`,
    applicableCountry: oneOrMany(countries.slice(0, MAX_POLICY_COUNTRIES)),
    returnPolicyCategory: `${SCHEMA}/MerchantReturnFiniteReturnWindow`,
    merchantReturnDays: policy.days,
    returnMethod: `${SCHEMA}/ReturnByMail`,
    returnFees: policy.fees === 'free' ? `${SCHEMA}/FreeReturn` : `${SCHEMA}/ReturnFeesCustomerResponsibility`,
  };
}

/** A personalised article is not taken back: goods made to the buyer's
 *  specification are outside the withdrawal right (art. L221-28, 3°). */
function noReturnsNode(origin: string, countries: string[]): JsonLd {
  return {
    '@type': 'MerchantReturnPolicy',
    '@id': `${origin}/#no-returns`,
    applicableCountry: oneOrMany(countries.slice(0, MAX_POLICY_COUNTRIES)),
    returnPolicyCategory: `${SCHEMA}/MerchantReturnNotPermitted`,
  };
}

export interface StoreGraphInput {
  origin: string;
  storeName: string;
  /** Absolute URL of the logo set in Réglages, or null. */
  logoUrl: string | null;
  sameAs: string[];
  returnPolicy: ReturnPolicy | null;
  /** The countries the shop delivers to (`deliveryCountries`). */
  countries: string[];
}

/**
 * The shop and its site, on every page. No street address: many merchants
 * work from home, and the shop has never been asked for one.
 */
export function storeGraph(input: StoreGraphInput): JsonLd {
  const home = `${input.origin}/`;
  const returns = returnPolicyNode(input.origin, input.returnPolicy, input.countries);
  return {
    '@context': SCHEMA,
    '@graph': [
      {
        '@type': 'OnlineStore',
        '@id': organizationId(input.origin),
        name: input.storeName,
        url: home,
        ...(input.logoUrl ? { logo: input.logoUrl } : {}),
        ...(input.sameAs.length > 0 ? { sameAs: input.sameAs } : {}),
        ...(returns ? { hasMerchantReturnPolicy: returns } : {}),
      },
      {
        '@type': 'WebSite',
        '@id': websiteId(input.origin),
        name: input.storeName,
        url: home,
        inLanguage: LANG,
        publisher: { '@id': organizationId(input.origin) },
      },
    ],
  };
}

export interface Crumb {
  name: string;
  /** Root-relative or absolute. */
  path: string;
}

/** The breadcrumb the page shows, as a list Google can draw in its result. */
export function breadcrumbList(origin: string, crumbs: Crumb[]): JsonLd {
  return {
    '@context': SCHEMA,
    '@type': 'BreadcrumbList',
    itemListElement: crumbs.map((crumb, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: crumb.name,
      item: new URL(crumb.path, origin).href,
    })),
  };
}

interface TreeNode {
  id: number;
  parent_id: number | null;
}

/**
 * A product's place in the tree: of the categories it is in, the deepest,
 * from the root down; the first in the given order on a tie. `visible` is
 * every category a visitor can see — a hidden one hides its branch (ticket
 * #240), so a chain that leaves it is not followed.
 */
export function productTrail<T extends TreeNode>(own: T[], visible: T[]): T[] {
  const byId = new Map(visible.map((category) => [category.id, category]));
  let best: T[] = [];
  for (const category of own) {
    const chain: T[] = [];
    let node = byId.get(category.id);
    let rooted = false;
    // Bounded by the tree's size: a cycle in the rows ends the walk unrooted.
    while (node && chain.length < visible.length) {
      chain.unshift(node);
      if (node.parent_id == null) {
        rooted = true;
        break;
      }
      node = byId.get(node.parent_id);
    }
    if (rooted && chain.length > best.length) best = chain;
  }
  return best;
}

/** What one offer is sold at: the product's, or a variant's. */
export interface OfferInput {
  priceCents: number;
  available: boolean;
  /** The article's weight, the package excluded; null when unknown. */
  weightGrams: number | null;
}

export interface ProductVariantInput {
  name: string;
  sku: string;
  /** Absolute URL of the variant's own photo, or null to show the product's. */
  image: string | null;
  /** The address that opens the page on this variant (`?variant=var_…`):
   *  Google asks each variant of a one-page group for its own (ticket #278). */
  url: string;
  offer: OfferInput;
}

export interface ProductStructuredInput {
  origin: string;
  /** The page's absolute URL. */
  url: string;
  currency: string;
  storeName: string;
  name: string;
  /** Plain text, already cut. */
  description: string | null;
  /** The photos, the first first, as absolute URLs. */
  images: string[];
  sku: string;
  /** False for an article never posted (a gift card sent by e-mail). */
  requiresShipping: boolean;
  /** Every purchase carries the buyer's text: such an article is not taken back. */
  personalised: boolean;
  /** The product's own offer; used when it has no variant. */
  offer: OfferInput;
  /** Its variants, in order: each its own offer (ProductGroup). */
  variants: ProductVariantInput[];
  shipping: ShippingConfig | null;
  handlingDays: DayRange | null;
  returnPolicy: ReturnPolicy | null;
}

/**
 * A node defined in full where it first appears and named by its `@id` after:
 * the variants of one product usually share their shipping and their returns.
 */
function once(defined: Set<string>, node: JsonLd): JsonLd {
  const id = node['@id'] as string;
  if (defined.has(id)) return { '@id': id };
  defined.add(id);
  return node;
}

/**
 * What it costs to send this offer alone, zone by zone: the cheapest home
 * delivery the checkout would quote — the same quote the cart's estimate reads
 * (features/shipping/estimate.ts), so a threshold the price reaches makes it
 * free. A zone whose price depends on a weight the shop does not know is left
 * out, as is a relay or pickup, which the page cannot promise here.
 */
function shippingDetails(input: ProductStructuredInput, offer: OfferInput, defined: Set<string>): JsonLd[] {
  const cfg = input.shipping;
  if (!input.requiresShipping || !cfg?.enabled) return [];
  const decimals = currencyDecimals(input.currency);
  const details: JsonLd[] = [];
  cfg.zones.forEach((zone, index) => {
    // The countries this zone actually serves: one listed in an earlier zone
    // is priced there.
    const countries = [
      ...new Set(
        zone.countries
          .filter((code) => code !== '*' && shippingZoneFor(code, cfg.zones) === zone)
          .map((code) => code.toUpperCase()),
      ),
    ];
    if (countries.length === 0) return;
    const estimate = estimateShipping(cfg, {
      subtotalCents: offer.priceCents,
      country: countries[0],
      itemWeightGrams: offer.weightGrams,
    });
    const delivery = estimate?.delivery;
    if (!delivery) return;
    const cents = 'free' in delivery ? 0 : delivery.fromCents;
    details.push(
      once(defined, {
        '@type': 'OfferShippingDetails',
        '@id': `${input.url}#shipping-${index + 1}-${cents}`,
        shippingRate: {
          '@type': 'MonetaryAmount',
          value: Number(toMajorUnits(cents, input.currency).toFixed(decimals)),
          currency: input.currency.toUpperCase(),
        },
        shippingDestination: oneOrMany(countries.map((code) => ({ '@type': 'DefinedRegion', addressCountry: code }))),
        ...(input.handlingDays
          ? {
              deliveryTime: {
                '@type': 'ShippingDeliveryTime',
                handlingTime: {
                  '@type': 'QuantitativeValue',
                  minValue: input.handlingDays.min,
                  maxValue: input.handlingDays.max,
                  unitCode: 'DAY',
                },
              },
            }
          : {}),
      }),
    );
  });
  return details;
}

function returnPolicyFor(input: ProductStructuredInput, defined: Set<string>): JsonLd | null {
  if (!input.requiresShipping || !input.returnPolicy) return null;
  const countries = deliveryCountries(input.shipping);
  if (countries.length === 0) return null;
  const node = input.personalised
    ? noReturnsNode(input.origin, countries)
    : returnPolicyNode(input.origin, input.returnPolicy, countries);
  return node ? once(defined, node) : null;
}

function offerNode(
  input: ProductStructuredInput,
  offer: OfferInput,
  defined: Set<string>,
  url = input.url,
): JsonLd {
  const shipping = shippingDetails(input, offer, defined);
  const returns = returnPolicyFor(input, defined);
  return {
    '@type': 'Offer',
    // The SAME currency the page displays. These previously disagreed: the
    // header formatted in the store currency while JSON-LD and the live-price
    // script announced the product row's, so a legacy row advertised one
    // currency and rendered another.
    price: toMajorUnits(offer.priceCents, input.currency).toFixed(currencyDecimals(input.currency)),
    priceCurrency: input.currency.toUpperCase(),
    availability: offer.available ? `${SCHEMA}/InStock` : `${SCHEMA}/OutOfStock`,
    url,
    itemCondition: `${SCHEMA}/NewCondition`,
    seller: { '@id': organizationId(input.origin) },
    ...(shipping.length > 0 ? { shippingDetails: oneOrMany(shipping) } : {}),
    ...(returns ? { hasMerchantReturnPolicy: returns } : {}),
  };
}

/**
 * A product page's data. Without variants, a Product and its Offer. With
 * them, a ProductGroup whose every variant is a Product with its own Offer:
 * its price, its availability (« Papillons — épuisé » is said), its photo.
 * Google's merchant listings take this shape, and refuse an AggregateOffer
 * (ticket #278, Damien's choice).
 *
 * All the variants live on one page, so the group keeps the page's address
 * and each offer names the address that opens the page on its variant: Google
 * requires a one-page group to let each variant be preselected by its own URL,
 * and reads that offer's price and photo there.
 */
export function productStructuredData(input: ProductStructuredInput): JsonLd {
  const defined = new Set<string>();
  const common = {
    name: input.name,
    // Structured data wants prose, not Markdown syntax characters.
    ...(input.description ? { description: input.description } : {}),
    url: input.url,
    ...(input.images.length > 0 ? { image: input.images } : {}),
    brand: { '@type': 'Brand', name: input.storeName },
  };
  if (input.variants.length === 0) {
    return {
      '@context': SCHEMA,
      '@type': 'Product',
      ...common,
      sku: input.sku,
      offers: offerNode(input, input.offer, defined),
    };
  }
  return {
    '@context': SCHEMA,
    '@type': 'ProductGroup',
    ...common,
    productGroupID: input.sku,
    hasVariant: input.variants.map((variant) => {
      const image = variant.image ?? input.images[0] ?? null;
      return {
        '@type': 'Product',
        name: variant.name,
        sku: variant.sku,
        ...(image ? { image } : {}),
        offers: offerNode(input, variant.offer, defined, variant.url),
      };
    }),
  };
}
