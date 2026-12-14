import { describe, expect, it } from 'vitest';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { buildProductCard } from '../../src/features/storefront/productCard';
import type { ListedProduct } from '../../src/features/products/cardVariants';
import type { ProductDetailModel, ProductPurchaseModel, StorefrontVariant } from '../../src/features/storefront/models';
import ProductPurchaseForm from '../../src/features/storefront/controls/ProductPurchaseForm.astro';
import { saleCacheControl } from '../../src/features/cache/public';
import { secondsToMidnight } from '../../src/features/i18n/format';

/**
 * A reduction on the storefront (ticket #316): the card and the page show the
 * price paid, and the struck reference only where the core computed one.
 * Every theme on disk is held to drawing it, through `<SalePrice>` or its
 * markers; and a product without a reduction renders as it always did.
 */

const cards = import.meta.glob<{ default: unknown }>('../../src/themes/*/ProductCard.astro', { eager: true });
const details = import.meta.glob<{ default: unknown }>('../../src/themes/*/ProductDetail.astro', { eager: true });
const themeOf = (path: string) => /\/themes\/([^/]+)\//.exec(path)?.[1] ?? '';

const SALE = { today: '2026-01-15', timeZone: 'Europe/Paris' };
/** 40 € since November: the reference of a reduction that began on 10 January. */
const HISTORY = JSON.stringify({ p: [[null, 4000, '2025-11-01 10:00:00']], s: [] });
const ON_SALE = { sale_percent: 20, sale_starts_on: '2026-01-10', sale_ends_on: null };

const product = (overrides: Partial<ListedProduct> = {}): ListedProduct => ({
  id: 42,
  public_id: 'prod_k7m2qx8vn6',
  name: 'Confiture de figues',
  slug: 'confiture-de-figues',
  sku: null,
  description: null,
  price_cents: 4000,
  currency: 'eur',
  image_key: null,
  file_key: null,
  file_name: null,
  file_mime: null,
  file_size_bytes: null,
  stock: 7,
  active: 1,
  variant_label: null,
  weight_grams: null,
  requires_shipping: 1,
  gift_card: 0,
  related_ids: null,
  tags: null,
  seo_title: null,
  seo_description: null,
  fields: null,
  net_quantity: null,
  net_unit: null,
  sale_percent: null,
  sale_starts_on: null,
  sale_ends_on: null,
  updated_at: null,
  created_at: '2026-01-01T00:00:00Z',
  card_variants: null,
  card_price_history: null,
  ...overrides,
});

const cardFor = (p: ListedProduct) => buildProductCard(p, { currency: 'eur', sale: SALE });
const container = () => AstroContainer.create();

describe('the card of a product on sale', () => {
  it('shows the price paid, struck against the lowest of the 30 days', () => {
    const card = cardFor(product({ ...ON_SALE, card_price_history: HISTORY }));
    expect(card.formattedPrice).toBe('32,00 €');
    expect(card.compareAtPrice).toBe('40,00 €');
    expect(card.discountPercent).toBe(20);
  });

  it('reduces without striking anything when there is no history to compare with', () => {
    const card = cardFor(product({ ...ON_SALE }));
    expect(card.formattedPrice).toBe('32,00 €');
    expect(card.compareAtPrice).toBeNull();
    expect(card.discountPercent).toBeNull();
  });

  it('is the regular card before the first day and after the last', () => {
    for (const dates of [
      { sale_starts_on: '2026-01-16', sale_ends_on: null },
      { sale_starts_on: '2026-01-01', sale_ends_on: '2026-01-14' },
    ]) {
      const card = cardFor(product({ ...ON_SALE, ...dates, card_price_history: HISTORY }));
      expect(card.formattedPrice).toBe('40,00 €');
      expect(card.compareAtPrice).toBeNull();
    }
  });

  it('announces the lowest variant, the one « from » names', () => {
    const history = JSON.stringify({ p: [[1, 3000, '2025-11-01 10:00:00'], [2, 5000, '2025-11-01 10:00:00']], s: [] });
    const variants = JSON.stringify([
      [1, '250 g', 3000, 4, 0, null, null],
      [2, '500 g', 5000, 4, 1, null, null],
    ]);
    const card = cardFor(product({ ...ON_SALE, card_variants: variants, card_price_history: history }));
    expect(card.formattedPrice).toBe('24,00 €');
    expect(card.priceVaries).toBe(true);
    expect(card.compareAtPrice).toBe('30,00 €');
    expect(card.discountPercent).toBe(20);
  });
});

describe('every theme draws the announcement', () => {
  it.each(Object.keys(cards).map(themeOf))('%s card strikes the reference and says the percentage', async (theme) => {
    const component = cards[`../../src/themes/${theme}/ProductCard.astro`].default;
    const render = async (card: unknown) => (await container()).renderToString(component as never, { props: { card } });
    const html = await render(cardFor(product({ ...ON_SALE, card_price_history: HISTORY })));
    expect(html).toMatch(/<del[^>]*data-compare-at-price/);
    expect(html).toContain('40,00 €');
    expect(html).toContain('−20 %');
    expect(html).toContain('Prix de référence');
    // Nothing announced: the card it always was.
    expect(await render(cardFor(product()))).not.toContain('data-compare-at-price');
  });

  const variant = (overrides: Partial<StorefrontVariant>): StorefrontVariant => ({
    id: 'var_aaaaaaaaaa',
    label: '250 g',
    formattedPrice: '24,00 €',
    priceCents: 2400,
    compareAtPrice: '30,00 €',
    discountPercent: 20,
    unitPrice: null,
    netQuantity: null,
    soldOut: false,
    defaultSelected: true,
    fromAddress: false,
    imageAnchor: '',
    option1: '250 g',
    option2: null,
    ...overrides,
  });
  const detail: ProductDetailModel = {
    id: 'prod_k7m2qx8vn6',
    name: 'Confiture de figues',
    href: '/products/confiture-de-figues',
    description: null,
    descriptionHtml: null,
    formattedPrice: '24,00 €',
    priceCents: 2400,
    currency: 'eur',
    priceVaries: true,
    compareAtPrice: '30,00 €',
    discountPercent: 20,
    unitPrice: null,
    netQuantity: null,
    soldOut: false,
    lowStock: false,
    digitalDelivery: false,
    tags: [],
    categories: [],
    images: [],
    heroImage: { src: '/placeholder.svg', alt: 'Confiture de figues', priority: true },
    related: [],
    backHref: '/',
    error: null,
    texts: {},
    fields: {},
  };
  const purchase: ProductPurchaseModel = {
    productId: 'prod_k7m2qx8vn6',
    cartAction: '/api/cart',
    expressAction: '/express',
    hasOptions: true,
    soldOut: false,
    showAddToCart: true,
    showBuyNow: false,
    variantLabel: 'Pot',
    options: [],
    variants: [variant({}), variant({ id: 'var_bbbbbbbbbb', label: '500 g', option1: '500 g', compareAtPrice: null, discountPercent: null, defaultSelected: false })],
    extras: [],
    customFields: [],
  };

  it.each(Object.keys(details).map(themeOf))('%s page keeps the announcement on the chosen variant', async (theme) => {
    const component = details[`../../src/themes/${theme}/ProductDetail.astro`].default;
    const html = await (await container()).renderToString(component as never, { props: { model: detail, purchase } });
    // The page's script finds the line, its two texts, and each variant's.
    expect(html).toMatch(/data-sale-price/);
    expect(html).toContain('data-compare-at-display');
    expect(html).toContain('data-discount-percent');
    expect(html).toContain('30,00 €');
  });

  it('gives each variant its own announcement for the script, empty for one without', async () => {
    const html = await (await container()).renderToString(ProductPurchaseForm as never, { props: { model: purchase } });
    expect(html).toContain('data-compare-at="30,00 €"');
    expect(html).toContain('data-discount="−20 %"');
    // Astro writes an empty value as the bare attribute, which reads as "".
    expect(html).toMatch(/value="var_bbbbbbbbbb"[^>]*data-compare-at(="")?[\s>]/);
  });
});

describe('the cache of a page whose reduction changes tonight', () => {
  const tonight = { ...ON_SALE, sale_ends_on: SALE.today };
  // 23:55 in Paris on 15 January (UTC+1): five minutes to midnight.
  const late = new Date('2026-01-15T22:55:00Z');

  it('keeps the shared directive when nothing changes, or midnight is more than ten minutes away', () => {
    expect(saleCacheControl([product(ON_SALE)], SALE, late)).toBeNull();
    expect(saleCacheControl([product(tonight)], SALE, new Date('2026-01-15T20:00:00Z'))).toBeNull();
  });

  it('expires at the shop’s midnight when a reduction ends or starts then', () => {
    expect(saleCacheControl([product(tonight)], SALE, late)).toBe('public, max-age=0, s-maxage=300');
    const starts = { ...ON_SALE, sale_starts_on: '2026-01-16' };
    expect(saleCacheControl([product(), product(starts)], SALE, late)).toBe('public, max-age=0, s-maxage=300');
  });

  it('counts to midnight in the shop’s zone, not the server’s', () => {
    expect(secondsToMidnight(late, 'Europe/Paris')).toBe(300);
    expect(secondsToMidnight(late, 'UTC')).toBe(3900);
    expect(secondsToMidnight(new Date('2026-07-01T21:59:30Z'), 'Europe/Paris')).toBe(30);
  });
});
