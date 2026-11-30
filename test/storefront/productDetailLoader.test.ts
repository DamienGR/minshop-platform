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
    related_ids: null,
    tags: null,
    seo_title: null,
    seo_description: null,
    updated_at: null,
    created_at: '2026-01-01T00:00:00Z',
  } as Record<string, unknown>,
  variants: [] as Array<Record<string, unknown>>,
  extras: [] as Array<Record<string, unknown>>,
  customFields: [] as Array<Record<string, unknown>>,
  images: [] as Array<Record<string, unknown>>,
};

vi.mock('../../src/features/products/db', () => ({
  getProductBySlug: vi.fn(async () => rows.product),
}));
// The page's other reads are one D1 batch (reads.ts).
vi.mock('../../src/features/storefront/reads', () => ({
  readProductPageRows: vi.fn(async () => ({
    categories: [],
    variants: rows.variants,
    extras: rows.extras,
    customFields: rows.customFields,
    images: rows.images,
    related: [],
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

const load = (options: { texts?: Record<string, { text: string; html: string | null }> } = {}) =>
  loadProductDetail({} as D1Database, {
    slug: 'sample-tee',
    searchParams: new URLSearchParams(),
    settings: undefined,
    imageBaseUrl: '',
    delivery: undefined,
    currency: 'usd',
    origin: 'https://shop.example.com',
    pathname: '/products/sample-tee',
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

beforeEach(() => {
  rows.product = { ...rows.product, public_id: 'prod_k7m2qx8vn6', active: 1 };
  rows.variants = [];
  rows.extras = [];
  rows.customFields = [];
  rows.images = [];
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
    const card = buildProductCard({ ...rows.product, card_variants: null } as never, { currency: 'usd' });
    expect(loaded.model.href).toBe(card.href);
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
