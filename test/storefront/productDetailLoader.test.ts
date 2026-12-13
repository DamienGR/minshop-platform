import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { D1Database } from '@cloudflare/workers-types';

/**
 * Exercises loadProductDetail itself, not the helper it calls.
 *
 * The earlier version of this file asserted on requirePublicId directly, which
 * would have kept passing if the loader reverted to `public_id ?? ''` — the very
 * defect it was written to prevent. A row reaching a public surface without its
 * public ID is a deploy-order bug, and the page must fail rather than render 200
 * with an empty product_id whose Add to cart breaks later.
 */

const rows = {
  product: {
    id: 42,
    public_id: 'prod_k7m2qx8vn6' as string | null,
    name: 'Sample Tee',
    slug: 'sample-tee',
    description: 'A shirt.',
    price_cents: 2400,
    currency: 'usd',
    image_key: 'media/tee.jpg',
    stock: 7,
    active: 1,
    variant_label: 'Size',
    weight_grams: null,
    requires_shipping: 1,
    gift_card: 0,
    related_ids: null,
    tags: null,
    seo_title: null,
    seo_description: null,
    updated_at: null,
    created_at: '2026-01-01T00:00:00Z',
  } as Record<string, unknown>,
  variants: [] as Array<Record<string, unknown>>,
  options: [] as Array<Record<string, unknown>>,
  extras: [] as Array<Record<string, unknown>>,
  customFields: [] as Array<Record<string, unknown>>,
  images: [] as Array<Record<string, unknown>>,
  categories: [] as Array<Record<string, unknown>>,
  tree: [] as Array<Record<string, unknown>>,
};

vi.mock('../../src/features/products/db', () => ({
  getProductBySlug: vi.fn(async () => rows.product),
}));
// The page's other reads are one D1 batch (reads.ts).
vi.mock('../../src/features/storefront/reads', () => ({
  readProductPageRows: vi.fn(async () => ({
    categories: rows.categories,
    variants: rows.variants,
    options: rows.options,
    extras: rows.extras,
    customFields: rows.customFields,
    images: rows.images,
    related: [],
    tree: rows.tree,
  })),
}));
vi.mock('../../src/features/search', () => ({
  getRelatedStored: vi.fn(async () => []),
  storeRelatedIds: vi.fn(async () => undefined),
}));
vi.mock('../../src/features/payments', () => ({
  enabledMethods: vi.fn(() => []),
}));

const { loadProductDetail } = await import('../../src/features/storefront/productDetail');

const load = (options: Partial<Parameters<typeof loadProductDetail>[1]> = {}) =>
  loadProductDetail({} as D1Database, {
    slug: 'sample-tee',
    searchParams: new URLSearchParams(),
    settings: undefined,
    imageBaseUrl: '',
    delivery: undefined,
    currency: 'usd',
    sale: { today: '2026-01-15', timeZone: 'Europe/Paris' },
    origin: 'https://shop.example.com',
    pathname: '/products/sample-tee',
    storeName: 'Atelier Fil',
    ...options,
  });

const variant = (overrides: Record<string, unknown> = {}) => ({
  id: 7,
  public_id: 'var_aaaaaaaaaa',
  label: 'Small',
  price_cents: 2400,
  stock: 5,
  sku: null,
  position: 0,
  active: 1,
  image_id: null,
  ...overrides,
});

const extra = (overrides: Record<string, unknown> = {}) => ({
  id: 9,
  public_id: 'xtra_cccccccccc',
  label: 'Gift wrap',
  price_delta_cents: 500,
  position: 0,
  active: 1,
  ...overrides,
});

const customField = (overrides: Record<string, unknown> = {}) => ({
  id: 13,
  public_id: 'cfld_ffffffffff',
  product_id: 42,
  label: 'Nom à broder',
  help_text: 'En capitales',
  max_length: 15,
  required: 1,
  position: 0,
  extra_id: null,
  extra_public_id: null,
  ...overrides,
});

const galleryRow = (overrides: Record<string, unknown> = {}) => ({
  id: 11,
  public_id: 'pimg_dddddddddd',
  image_key: 'media/tee-front.jpg',
  position: 0,
  alt: null,
  ...overrides,
});

const baseProduct = { ...rows.product };

beforeEach(() => {
  rows.product = { ...baseProduct };
  rows.variants = [];
  rows.options = [];
  rows.extras = [];
  rows.customFields = [];
  rows.images = [];
  rows.categories = [];
  rows.tree = [];
});

describe('loadProductDetail public-ID policy', () => {
  it('builds a page when every row has its public ID', async () => {
    rows.variants = [variant()];
    rows.extras = [extra()];
    rows.images = [galleryRow(), galleryRow({ id: 12, public_id: 'pimg_eeeeeeeeee' })];

    const loaded = await load();

    expect(loaded.status).toBe('ok');
    if (loaded.status !== 'ok') return;
    expect(loaded.model.id).toBe('prod_k7m2qx8vn6');
    expect(loaded.purchase.productId).toBe('prod_k7m2qx8vn6');
    expect(loaded.purchase.variants[0].id).toBe('var_aaaaaaaaaa');
    expect(loaded.purchase.extras[0].id).toBe('xtra_cccccccccc');
    expect(loaded.model.images[0].anchor).toBe('pimg_dddddddddd');
  });

  it('hands the theme the product tags, and only slugs (ticket #159)', async () => {
    rows.product = { ...rows.product, tags: 'non-cousu,nouveau, Pas Ok ' };
    const loaded = await load();
    expect(loaded.status).toBe('ok');
    if (loaded.status !== 'ok') return;
    expect(loaded.model.tags).toEqual(['non-cousu', 'nouveau']);
    rows.product = { ...rows.product, tags: null };
  });

  it('carries the title and description written for search engines (ticket #216)', async () => {
    const derived = await load();
    expect(derived.status).toBe('ok');
    if (derived.status !== 'ok') return;
    // Empty: the name, for the layout to suffix, and the description's first words.
    expect(derived.seo).toMatchObject({ title: 'Sample Tee', seoTitle: null, description: 'A shirt.' });

    rows.product = {
      ...rows.product,
      seo_title: 'Sac à dos enfant brodé au prénom',
      seo_description: 'Brodé à la main dans notre atelier.',
    };
    const written = await load();
    expect(written.status).toBe('ok');
    if (written.status !== 'ok') return;
    expect(written.seo.seoTitle).toBe('Sac à dos enfant brodé au prénom');
    expect(written.seo.description).toBe('Brodé à la main dans notre atelier.');
    // The page itself, and its structured data, keep the product's own.
    expect(written.model.name).toBe('Sample Tee');
    expect(JSON.parse(written.seo.jsonLd)).toMatchObject({ name: 'Sample Tee', description: 'A shirt.' });
    rows.product = { ...rows.product, seo_title: null, seo_description: null };
  });

  it('hands the theme its technical sheet, every declared key (ticket #309)', async () => {
    const productFields = [
      { key: 'dimensions', label: 'Dimensions', format: 'text', maxLength: 40 },
      { key: 'allergenes', label: 'Allergènes', format: 'markdown', maxLength: 400 },
      { key: 'origine', label: 'Origine', format: 'text', maxLength: 40 },
    ] as const;
    rows.product = {
      ...rows.product,
      fields: JSON.stringify({ allergenes: 'Contient du **lait**.', ancien: 'gardé', dimensions: '32 × 24 cm' }),
    };
    const loaded = await load({ productFields: [...productFields] });
    expect(loaded.status).toBe('ok');
    if (loaded.status !== 'ok') return;
    expect(loaded.model.fields).toEqual({
      dimensions: { text: '32 × 24 cm', html: null },
      allergenes: { text: 'Contient du **lait**.', html: '<p>Contient du <strong>lait</strong>.</p>\n' },
      // Declared, never written: present and empty, for the template to skip.
      origine: { text: '', html: null },
    });

    // A theme that declares none hands nothing, whatever the row holds.
    const none = await load({ productFields: [] });
    if (none.status !== 'ok') throw new Error('not found');
    expect(none.model.fields).toEqual({});
  });

  it('gives each variant its price per kilo, and the page the one they share (ticket #310)', async () => {
    rows.product = { ...rows.product, price_cents: 850, net_quantity: 190, net_unit: 'g' };
    rows.variants = [
      // Its product's 190 g, inherited as a pair.
      variant({ price_cents: 850 }),
      variant({ id: 8, public_id: 'var_bbbbbbbbbb', label: 'Grand', price_cents: 1400, net_quantity: 350, net_unit: 'g' }),
    ];
    const loaded = await load();
    if (loaded.status !== 'ok') throw new Error('not found');
    // This suite's store sells in dollars.
    expect(loaded.purchase.variants.map((v) => [v.netQuantity, v.unitPrice])).toEqual([
      ['190 g', '44,74 $US/kg'],
      ['350 g', '40,00 $US/kg'],
    ]);
    // They disagree: the page's header waits for the chosen one.
    expect(loaded.model.unitPrice).toBeNull();
    expect(loaded.model.netQuantity).toBeNull();

    rows.variants = [];
    const single = await load();
    if (single.status !== 'ok') throw new Error('not found');
    expect(single.model.unitPrice).toBe('44,74 $US/kg');
    expect(single.model.netQuantity).toBe('190 g');
  });

  it('refuses a product without a public ID', async () => {
    rows.product = { ...rows.product, public_id: null };

    await expect(load()).rejects.toThrow(/product row 42 has no public_id/);
  });

  it('refuses a variant without a public ID', async () => {
    rows.variants = [variant({ public_id: null })];

    await expect(load()).rejects.toThrow(/variant row 7 has no public_id/);
  });

  it('refuses an extra without a public ID', async () => {
    rows.extras = [extra({ public_id: null })];

    await expect(load()).rejects.toThrow(/extra row 9 has no public_id/);
  });

  it('hands the purchase form each personalisation field under its public ID', async () => {
    rows.customFields = [customField(), customField({ id: 14, public_id: 'cfld_gggggggggg', required: 0, help_text: null })];

    const loaded = await load();

    expect(loaded.status).toBe('ok');
    if (loaded.status !== 'ok') return;
    // A field alone is an option: the one form must hold it for both buttons.
    expect(loaded.purchase.hasOptions).toBe(true);
    expect(loaded.purchase.customFields).toEqual([
      {
        name: 'custom:cfld_ffffffffff',
        inputId: 'custom-cfld_ffffffffff',
        label: 'Nom à broder',
        help: 'En capitales',
        maxLength: 15,
        required: true,
        extraId: null,
      },
      {
        name: 'custom:cfld_gggggggggg',
        inputId: 'custom-cfld_gggggggggg',
        label: 'Nom à broder',
        help: null,
        maxLength: 15,
        required: false,
        extraId: null,
      },
    ]);
  });

  it('names the extra a field goes with, and leaves out one whose extra is gone (migration 0064)', async () => {
    rows.extras = [extra()];
    rows.customFields = [
      customField({ extra_id: 9, extra_public_id: 'xtra_cccccccccc' }),
      // Its extra deleted, or another product's: no box to tick, never asked.
      customField({ id: 14, public_id: 'cfld_gggggggggg', extra_id: 99, extra_public_id: null }),
    ];

    const loaded = await load();

    expect(loaded.status).toBe('ok');
    if (loaded.status !== 'ok') return;
    expect(loaded.purchase.customFields.map((field) => [field.name, field.extraId])).toEqual([
      ['custom:cfld_ffffffffff', 'xtra_cccccccccc'],
    ]);
  });

  it('is not an option when its only field goes with an extra that is gone', async () => {
    rows.customFields = [customField({ extra_id: 99, extra_public_id: null })];

    const loaded = await load();

    expect(loaded.status).toBe('ok');
    if (loaded.status !== 'ok') return;
    expect(loaded.purchase.customFields).toEqual([]);
    expect(loaded.purchase.hasOptions).toBe(false);
  });

  it('refuses a personalisation field without a public ID', async () => {
    rows.customFields = [customField({ public_id: null })];

    await expect(load()).rejects.toThrow(/custom field row 13 has no public_id/);
  });

  it('refuses a gallery image without a public ID', async () => {
    // The old fallback published the R2 object key as a DOM anchor instead.
    rows.images = [galleryRow({ public_id: null })];

    await expect(load()).rejects.toThrow(/product image row 11 has no public_id/);
  });

  it('refuses the image a variant points at when that image has no public ID', async () => {
    rows.images = [galleryRow({ public_id: null })];
    rows.variants = [variant({ image_id: 11 })];

    await expect(load()).rejects.toThrow(/product image row 11 has no public_id/);
  });

  it('reports not_found rather than throwing for a missing slug', async () => {
    const db = await import('../../src/features/products/db');
    vi.mocked(db.getProductBySlug).mockResolvedValueOnce(null);

    await expect(load()).resolves.toEqual({ status: 'not_found' });
  });

  it('reports not_found for a deactivated product, like the cart and the JSON catalogue', async () => {
    rows.product = { ...rows.product, active: 0 };

    await expect(load()).resolves.toEqual({ status: 'not_found' });
  });
});

// Ticket #84. A theme keys its own data by product — a sweet's colour — and
// read it off `card.href` in a list but had nothing to read on the page, so it
// re-derived the slug from the name, which broke at the first rename.
describe('the product page’s own address', () => {
  it('is the href its card links to, from the slug and not the name', async () => {
    rows.product = { ...rows.product, name: 'Renamed Tee' };
    const { buildProductCard } = await import('../../src/features/storefront/productCard');

    const loaded = await load();

    expect(loaded.status).toBe('ok');
    if (loaded.status !== 'ok') return;
    expect(loaded.model.href).toBe('/products/sample-tee');
    const card = buildProductCard({ ...rows.product, card_variants: null } as never, { currency: 'usd', sale: { today: '2026-01-15', timeZone: 'Europe/Paris' } });
    expect(loaded.model.href).toBe(card.href);
  });
});

// Ticket #278. Each variant's offer names the address that opens the page on
// it: the page must then check that variant, or Google reads another price
// and another photo there than the offer says.
describe('the variant the page’s address names', () => {
  const opened = async (query: string) => {
    rows.variants = [
      variant({ label: 'Small' }),
      variant({ id: 8, public_id: 'var_bbbbbbbbbb', label: 'Medium', price_cents: 2600 }),
      variant({ id: 9, public_id: 'var_cccccccccc', label: 'Large', price_cents: 2900, stock: 0 }),
    ];
    const loaded = await load({ searchParams: new URLSearchParams(query) });
    if (loaded.status !== 'ok') throw new Error('not found');
    return loaded.purchase.variants.map((v) => [v.label, v.defaultSelected, v.fromAddress]);
  };

  it('is the one checked, and the gallery is told it was chosen', async () => {
    expect(await opened('variant=var_bbbbbbbbbb')).toEqual([
      ['Small', false, false],
      ['Medium', true, true],
      ['Large', false, false],
    ]);
    // Read as the cart reads a public ID: case and spaces do not matter.
    expect(await opened('variant=%20VAR_BBBBBBBBBB')).toEqual(await opened('variant=var_bbbbbbbbbb'));
  });

  it('leaves the first in stock checked when it names none, a sold-out one or another product’s', async () => {
    const byDefault = [
      ['Small', true, false],
      ['Medium', false, false],
      ['Large', false, false],
    ];
    expect(await opened('')).toEqual(byDefault);
    // A sold-out option is never checked: the form would send what nobody can buy.
    expect(await opened('variant=var_cccccccccc')).toEqual(byDefault);
    expect(await opened('variant=var_zzzzzzzzzz')).toEqual(byDefault);
    expect(await opened('variant=prod_k7m2qx8vn6')).toEqual(byDefault);
    expect(await opened('variant=Medium')).toEqual(byDefault);
  });
});

// Ticket #225. The page receives the theme's texts the shell received, read
// once by middleware: the loader hands them on and reads none of its own.
describe('the theme’s texts on the product page', () => {
  it('are the record it was given, `{}` without one', async () => {
    const texts = { 'product.shipping': { text: 'Expédié sous 3 à 5 jours', html: null } };

    const loaded = await load({ texts });
    expect(loaded.status).toBe('ok');
    if (loaded.status !== 'ok') return;
    expect(loaded.model.texts).toBe(texts);

    const bare = await load();
    expect(bare.status === 'ok' && bare.model.texts).toEqual({});
  });
});

// Tickets #278 and #279: the page's structured data says what the page says —
// every price, every photo — and the terms the shop set, never more.
describe('the product page’s structured data', () => {
  const jsonLd = async (options: Partial<Parameters<typeof loadProductDetail>[1]> = {}) => {
    const loaded = await load(options);
    if (loaded.status !== 'ok') throw new Error('not found');
    return JSON.parse(loaded.seo.jsonLd);
  };
  const settings = (fields: Record<string, unknown>) => fields as never;
  const shipping = {
    enabled: true,
    zones: [
      {
        name: 'France',
        countries: ['FR', 'MC'],
        rates: [
          { label: 'Colissimo', pricing: { type: 'flat' as const, amountCents: 490 } },
          { label: 'Retrait', pricing: { type: 'pickup' as const, amountCents: 0 } },
        ],
        freeOverCents: 6000,
      },
      {
        name: 'Europe',
        countries: ['BE', 'DE', 'FR'],
        rates: [{ label: 'Colis', pricing: { type: 'weight' as const, bands: [{ upToGrams: null, amountCents: 1290 }] } }],
        freeOverCents: null,
      },
      { name: 'Monde', countries: ['*'], rates: [{ label: 'Monde', amountCents: 2500 }], freeOverCents: null },
    ],
  };

  it('is a Product with one Offer when there is no variant, the shop as brand and seller', async () => {
    const data = await jsonLd();
    expect(data).toEqual({
      '@context': 'https://schema.org',
      '@type': 'Product',
      name: 'Sample Tee',
      description: 'A shirt.',
      url: 'https://shop.example.com/products/sample-tee',
      image: ['https://shop.example.com/images/media/tee.jpg'],
      brand: { '@type': 'Brand', name: 'Atelier Fil' },
      sku: 'prod_k7m2qx8vn6',
      offers: {
        '@type': 'Offer',
        price: '24.00',
        priceCurrency: 'USD',
        availability: 'https://schema.org/InStock',
        url: 'https://shop.example.com/products/sample-tee',
        itemCondition: 'https://schema.org/NewCondition',
        seller: { '@id': 'https://shop.example.com/#organization' },
      },
    });
  });

  it('takes the catalogue SKU when there is one, and leaves out a photo it does not have', async () => {
    rows.product = { ...rows.product, sku: 'TEE-01', image_key: null };
    const data = await jsonLd();
    expect(data.sku).toBe('TEE-01');
    expect(data).not.toHaveProperty('image');
  });

  it('lists every photo of the gallery, the merchant’s first first, once each', async () => {
    rows.images = [
      galleryRow({ image_key: 'media/tee.jpg' }),
      galleryRow({ id: 12, public_id: 'pimg_eeeeeeeeee', image_key: 'media/tee-back.jpg' }),
    ];
    expect((await jsonLd()).image).toEqual([
      'https://shop.example.com/images/media/tee.jpg',
      'https://shop.example.com/images/media/tee-back.jpg',
    ]);
  });

  it('is a ProductGroup with an Offer per variant: its price, its stock, its photo (ticket #278)', async () => {
    rows.images = [galleryRow({ id: 12, public_id: 'pimg_eeeeeeeeee', image_key: 'media/tee-back.jpg' })];
    rows.variants = [
      variant({ label: 'Papillons', price_cents: 3000, stock: 0 }),
      variant({ id: 8, public_id: 'var_bbbbbbbbbb', label: 'Fleurs', price_cents: 3300, sku: 'TEE-F', image_id: 12 }),
      variant({ id: 9, public_id: 'var_cccccccccc', label: 'Étoiles', price_cents: 3500 }),
    ];
    const data = await jsonLd();
    expect(data['@type']).toBe('ProductGroup');
    expect(data.productGroupID).toBe('prod_k7m2qx8vn6');
    expect(data).not.toHaveProperty('offers');
    expect(
      data.hasVariant.map((v: Record<string, any>) => [v.name, v.sku, v.image, v.offers.price, v.offers.availability]),
    ).toEqual([
      ['Sample Tee — Papillons', 'var_aaaaaaaaaa', 'https://shop.example.com/images/media/tee.jpg', '30.00', 'https://schema.org/OutOfStock'],
      ['Sample Tee — Fleurs', 'TEE-F', 'https://shop.example.com/images/media/tee-back.jpg', '33.00', 'https://schema.org/InStock'],
      ['Sample Tee — Étoiles', 'var_cccccccccc', 'https://shop.example.com/images/media/tee.jpg', '35.00', 'https://schema.org/InStock'],
    ]);
    // One page for the group, and an address of its own for each variant's
    // offer, the one that opens the page on it: Google requires both of a
    // group whose variants share a page.
    expect(data.url).toBe('https://shop.example.com/products/sample-tee');
    expect(data.hasVariant.map((v: Record<string, any>) => v.offers.url)).toEqual([
      'https://shop.example.com/products/sample-tee?variant=var_aaaaaaaaaa',
      'https://shop.example.com/products/sample-tee?variant=var_bbbbbbbbbb',
      'https://shop.example.com/products/sample-tee?variant=var_cccccccccc',
    ]);
  });

  it('keeps the page’s own address on the offer of a product without variants', async () => {
    const data = await jsonLd();
    expect(data.offers.url).toBe('https://shop.example.com/products/sample-tee');
  });

  it('says what one parcel costs, zone by zone, as the checkout would quote it (ticket #279)', async () => {
    const data = await jsonLd({ shipping, settings: settings({ handlingDays: { min: 1, max: 3 } }) });
    expect(data.offers.shippingDetails).toEqual({
      '@type': 'OfferShippingDetails',
      '@id': 'https://shop.example.com/products/sample-tee#shipping-1-490',
      shippingRate: { '@type': 'MonetaryAmount', value: 4.9, currency: 'USD' },
      // France is priced in the first zone it is listed in; the weight-priced
      // zone needs a weight the product does not have; « * » names no country.
      shippingDestination: [
        { '@type': 'DefinedRegion', addressCountry: 'FR' },
        { '@type': 'DefinedRegion', addressCountry: 'MC' },
      ],
      deliveryTime: {
        '@type': 'ShippingDeliveryTime',
        handlingTime: { '@type': 'QuantitativeValue', minValue: 1, maxValue: 3, unitCode: 'DAY' },
      },
    });

    rows.product = { ...rows.product, weight_grams: 300, price_cents: 6500 };
    const zones = (await jsonLd({ shipping })).offers.shippingDetails;
    expect(zones.map((zone: Record<string, any>) => [zone['@id'], zone.shippingRate.value])).toEqual([
      // Free from 60 € in France: a 65 € article travels free.
      ['https://shop.example.com/products/sample-tee#shipping-1-0', 0],
      ['https://shop.example.com/products/sample-tee#shipping-2-1290', 12.9],
    ]);
    expect(zones[1].shippingDestination).toEqual([
      { '@type': 'DefinedRegion', addressCountry: 'BE' },
      { '@type': 'DefinedRegion', addressCountry: 'DE' },
    ]);
    expect(zones[0]).not.toHaveProperty('deliveryTime');
  });

  it('says nothing of shipping or returns for an article never posted', async () => {
    rows.product = { ...rows.product, requires_shipping: 0 };
    const data = await jsonLd({ shipping, settings: settings({ returnPolicy: { days: 14, fees: 'customer' } }) });
    expect(data.offers).not.toHaveProperty('shippingDetails');
    expect(data.offers).not.toHaveProperty('hasMerchantReturnPolicy');
  });

  it('says nothing of shipping when it is switched off, nor of returns before the merchant set them', async () => {
    const data = await jsonLd({ shipping: { ...shipping, enabled: false } });
    expect(data.offers).not.toHaveProperty('shippingDetails');
    expect((await jsonLd({ shipping })).offers).not.toHaveProperty('hasMerchantReturnPolicy');
  });

  it('carries the merchant’s return policy, for the countries the shop names', async () => {
    const data = await jsonLd({ shipping, settings: settings({ returnPolicy: { days: 30, fees: 'free' } }) });
    expect(data.offers.hasMerchantReturnPolicy).toEqual({
      '@type': 'MerchantReturnPolicy',
      '@id': 'https://shop.example.com/#returns',
      applicableCountry: ['FR', 'MC', 'BE', 'DE'],
      returnPolicyCategory: 'https://schema.org/MerchantReturnFiniteReturnWindow',
      merchantReturnDays: 30,
      returnMethod: 'https://schema.org/ReturnByMail',
      returnFees: 'https://schema.org/FreeReturn',
    });
  });

  it('takes back no personalised article, but one whose text goes with an option is not one', async () => {
    const terms = { shipping, settings: settings({ returnPolicy: { days: 14, fees: 'customer' } }) };
    rows.customFields = [customField()];
    expect((await jsonLd(terms)).offers.hasMerchantReturnPolicy).toEqual({
      '@type': 'MerchantReturnPolicy',
      '@id': 'https://shop.example.com/#no-returns',
      applicableCountry: ['FR', 'MC', 'BE', 'DE'],
      returnPolicyCategory: 'https://schema.org/MerchantReturnNotPermitted',
    });

    rows.extras = [extra()];
    rows.customFields = [customField({ extra_id: 9, extra_public_id: 'xtra_cccccccccc' })];
    expect((await jsonLd(terms)).offers.hasMerchantReturnPolicy.returnPolicyCategory).toBe(
      'https://schema.org/MerchantReturnFiniteReturnWindow',
    );
  });

  it('defines shared terms on the first variant and names them by @id on the next', async () => {
    rows.variants = [variant(), variant({ id: 8, public_id: 'var_bbbbbbbbbb', label: 'Large' })];
    const data = await jsonLd({ shipping, settings: settings({ returnPolicy: { days: 14, fees: 'customer' } }) });
    const [first, second] = data.hasVariant.map((v: Record<string, any>) => v.offers);
    expect(first.shippingDetails['@type']).toBe('OfferShippingDetails');
    expect(second.shippingDetails).toEqual({ '@id': first.shippingDetails['@id'] });
    expect(second.hasMerchantReturnPolicy).toEqual({ '@id': 'https://shop.example.com/#returns' });
  });

  it('has the breadcrumb a theme draws, through the deepest of its categories', async () => {
    const category = (id: number, name: string, parent_id: number | null) => ({ id, name, slug: name.toLowerCase(), parent_id });
    rows.tree = [category(1, 'Sacs', null), category(2, 'Bananes', 1), category(3, 'Cadeaux', null)];
    rows.categories = [category(2, 'Bananes', 1), category(3, 'Cadeaux', null)];
    const loaded = await load();
    if (loaded.status !== 'ok') throw new Error('not found');
    expect(JSON.parse(loaded.seo.breadcrumbJsonLd)).toEqual({
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Boutique', item: 'https://shop.example.com/' },
        { '@type': 'ListItem', position: 2, name: 'Sacs', item: 'https://shop.example.com/categories/sacs' },
        { '@type': 'ListItem', position: 3, name: 'Bananes', item: 'https://shop.example.com/categories/bananes' },
        { '@type': 'ListItem', position: 4, name: 'Sample Tee', item: 'https://shop.example.com/products/sample-tee' },
      ],
    });
  });

  it('keeps a name from closing its script', async () => {
    rows.product = { ...rows.product, name: '</script><script>alert(1)</script>' };
    const loaded = await load();
    if (loaded.status !== 'ok') throw new Error('not found');
    expect(loaded.seo.jsonLd).not.toContain('<');
    expect(loaded.seo.breadcrumbJsonLd).not.toContain('<');
  });
});
