import { describe, expect, it } from 'vitest';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import ProductCard from '#theme/ProductCard.astro';
import AltProductCard from './fixtures/product-card/AltProductCard.astro';
import {
  buildProductCard,
  type ProductCardOptions,
} from '../../src/features/storefront/productCard';
import type { ListedProduct } from '../../src/features/products/cardVariants';
import { isShippedTheme, resolveTheme } from '../../scripts/themes.mjs';

/** The core's own themes draw nothing from what the card model newly offers —
 *  tags, variants. A shop's own theme is where those get drawn, so the
 *  assertions that say so hold the shipped themes only. */
const shipped = isShippedTheme(resolveTheme().id);

const product = (overrides: Partial<ListedProduct> = {}): ListedProduct => ({
  id: 42,
  public_id: 'prod_k7m2qx8vn6',
  name: 'Sample Tee',
  slug: 'sample-tee',
  sku: null,
  description: null,
  price_cents: 2400,
  currency: 'eur',
  image_key: 'media/sample-tee.jpg',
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
  ...overrides,
});

/** The listing's JSON column, as SQLite writes it: [id, label, price, stock,
 *  position, image key, image alt] per active variant. */
const variantsColumn = (...rows: unknown[][]) => JSON.stringify(rows);

/** Currency is a required option: the builder is pure, so it cannot read the
 *  store config to guess one. Tests state it once here. */
const cardFor = (p: ListedProduct, options: Partial<ProductCardOptions> = {}) =>
  buildProductCard(p, { currency: 'eur', sale: { today: '2026-01-15', timeZone: 'Europe/Paris' }, ...options });

const render = async (component: unknown, model: unknown) => {
  const container = await AstroContainer.create();
  // No request, no locals. If either template or StoreImage ever needs them,
  // this call is where the contract breaks.
  return container.renderToString(component as never, { props: { card: model } });
};

describe('buildProductCard', () => {
  it('exposes the public ID, never the row ID', () => {
    const card = cardFor(product());

    expect(card.id).toBe('prod_k7m2qx8vn6');
    expect(JSON.stringify(card)).not.toContain('42');
  });

  it('refuses a row without a public ID rather than leaking the row ID', () => {
    expect(() => cardFor(product({ public_id: null }))).toThrow(/no public_id/);
  });

  it('reports availability as a boolean, never a count', () => {
    expect(cardFor(product({ stock: 7 })).inStock).toBe(true);
    expect(cardFor(product({ stock: 3 })).inStock).toBe(true); // low, still purchasable
    expect(cardFor(product({ stock: 0 })).inStock).toBe(false);

    // The quantity must not survive into the model in any form. Asserted on the
    // shape rather than the serialized string: public IDs contain digits, so a
    // substring check quietly matches the wrong thing.
    const card = cardFor(product({ stock: 7 }));
    expect(Object.keys(card)).not.toContain('stock');
    expect(Object.values(card)).not.toContain(7);
  });

  it('resolves original delivery to a plain URL with no ladder', () => {
    const { image } = cardFor(product(), { delivery: 'original' });

    expect(image.src).toBe('/images/media/sample-tee.jpg');
    expect(image.srcset).toBeUndefined();
  });

  it('resolves cloudflare delivery into a real srcset', () => {
    const { image } = cardFor(product(), {
      delivery: 'cloudflare',
      baseUrl: 'https://img.example.com',
      sizes: '(min-width: 1024px) 352px, 50vw',
    });

    expect(image.srcset).toContain('/cdn-cgi/image/');
    expect(image.srcset).toContain('384w');
    expect(image.sizes).toBe('(min-width: 1024px) 352px, 50vw');
    // The key itself must not survive into the model.
    expect(image.src).not.toBe('media/sample-tee.jpg');
  });

  it('hands the theme the product tags (ticket #159)', () => {
    const tagged = cardFor(product({ tags: 'non-cousu,nouveau' }));
    expect(tagged.tags).toEqual(['non-cousu', 'nouveau']);
    expect(cardFor(product()).tags).toEqual([]);
  });

  it.skipIf(!shipped)('leaves the shipped card untouched by the tags (ticket #159)', async () => {
    // The shipped themes draw nothing from a tag: only a store's own theme
    // gives one a meaning, so the default card renders the same either way.
    const tagged = cardFor(product({ tags: 'non-cousu,nouveau' }));
    expect(await render(ProductCard, tagged)).toBe(await render(ProductCard, cardFor(product())));
  });

  it('falls back to the placeholder when a product has no image', () => {
    expect(cardFor(product({ image_key: null })).image.src).toBe('/placeholder.png');
  });

  it('gives the priority image the wider fallback candidate', () => {
    const options = { delivery: 'cloudflare' as const, baseUrl: 'https://img.example.com' };
    const lazy = cardFor(product(), options).image;
    const lcp = cardFor(product(), { ...options, priority: true }).image;

    expect(lazy.src).toContain('width=384');
    expect(lcp.src).toContain('width=768');
    expect(lcp.priority).toBe(true);
  });
});

describe('the card variants (ticket #161)', () => {
  const fabrics = variantsColumn(
    [12, 'Lin', 2600, 0, 1, 'media/lin.jpg', 'Sac en lin'],
    [11, 'Coton', 2400, 3, 0, null, null],
    [13, 'Wax', 2400, 5, 1, 'media/wax.jpg', ''],
  );

  it('lists each variant in the merchant order, with its availability and photo', () => {
    const card = cardFor(product({ variant_label: 'Tissu', card_variants: fabrics }));

    expect(card.variantLabel).toBe('Tissu');
    expect(card.variants.map((v) => [v.label, v.inStock])).toEqual([
      ['Coton', true],
      ['Lin', false],
      ['Wax', true],
    ]);
    expect(card.variants[0].image).toBeNull();
    expect(card.variants[1].image).toMatchObject({ src: '/images/media/lin.jpg', alt: 'Sac en lin', priority: false });
    // An empty gallery alt falls back to something a screen reader can say.
    expect(card.variants[2].image?.alt).toBe('Sample Tee, Wax');
  });

  it('prices and stocks the card the way the product page does', () => {
    const card = cardFor(product({ price_cents: 9900, stock: 0, card_variants: fabrics }));

    // The lowest variant price, "from" because they differ, and in stock
    // because one variant is — the product row's own count is not the unit sold.
    expect(card.formattedPrice).toBe('24,00\u00a0\u20ac');
    expect(card.priceVaries).toBe(true);
    expect(card.inStock).toBe(true);
  });

  it('is sold out when every variant is', () => {
    const card = cardFor(
      product({ stock: 9, card_variants: variantsColumn([1, 'S', 2400, 0, 0, null, null], [2, 'M', 2400, 0, 1, null, null]) }),
    );

    expect(card.inStock).toBe(false);
    expect(card.priceVaries).toBe(false);
  });

  it('collapses two axes to the one whose values carry photos (ADR 0041)', () => {
    // Taille × Couleur, a photo per colour: the swatches are the colours.
    const tee = variantsColumn(
      [1, 'S · Bleu', 2400, 0, 0, 'media/bleu.jpg', 'T-shirt bleu', null, null, 'S', 'Bleu'],
      [2, 'M · Bleu', 2400, 2, 1, 'media/bleu.jpg', 'T-shirt bleu', null, null, 'M', 'Bleu'],
      [3, 'S · Rouge', 2400, 0, 2, 'media/rouge.jpg', null, null, null, 'S', 'Rouge'],
      [4, 'M · Rouge', 2400, 0, 3, 'media/rouge.jpg', null, null, null, 'M', 'Rouge'],
    );
    const card = cardFor(product({ variant_label: 'Taille', card_option2_name: 'Couleur', card_variants: tee }));
    expect(card.variantLabel).toBe('Couleur');
    expect(card.variants.map((v) => [v.label, v.inStock, v.image?.src])).toEqual([
      ['Bleu', true, '/images/media/bleu.jpg'],
      ['Rouge', false, '/images/media/rouge.jpg'],
    ]);
    expect(card.variants[1].image?.alt).toBe('Sample Tee, Rouge');
    // Without photos, the first axis.
    const plain = variantsColumn(
      [1, 'S · Bleu', 2400, 1, 0, null, null, null, null, 'S', 'Bleu'],
      [2, 'S · Rouge', 2400, 1, 1, null, null, null, null, 'S', 'Rouge'],
      [3, 'M · Bleu', 2400, 1, 2, null, null, null, null, 'M', 'Bleu'],
    );
    const sizes = cardFor(product({ variant_label: 'Taille', card_option2_name: 'Couleur', card_variants: plain }));
    expect(sizes.variantLabel).toBe('Taille');
    expect(sizes.variants.map((v) => v.label)).toEqual(['S', 'M']);
  });

  it('reads a product without variants exactly as before', () => {
    for (const column of [null, '[]']) {
      const card = cardFor(product({ variant_label: 'Taille', card_variants: column }));
      expect(card.variants).toEqual([]);
      expect(card.variantLabel).toBeNull();
      expect(card.priceVaries).toBe(false);
      expect(card.formattedPrice).toBe('24,00\u00a0\u20ac');
    }
  });

  it('skips what it cannot read instead of failing the page', () => {
    const card = cardFor(product({ card_variants: '[[1,"S",2400,2,0,null,null],["x"],{"a":1}]' }));
    expect(card.variants.map((v) => v.label)).toEqual(['S']);
    expect(cardFor(product({ card_variants: 'not json' })).variants).toEqual([]);
  });

  it('publishes neither a price nor a quantity per variant', () => {
    const [variant] = cardFor(product({ card_variants: fabrics })).variants;
    expect(Object.keys(variant).sort()).toEqual(['image', 'inStock', 'label']);
  });

  it.skipIf(!shipped)('leaves the shipped card unchanged when it has variants to show', async () => {
    // The shipped themes draw no swatches: the same product renders the same
    // whether or not its variants came along, prices and availability aside.
    const bare = await render(ProductCard, cardFor(product()));
    const listed = await render(
      ProductCard,
      cardFor(product({ card_variants: variantsColumn([1, 'S', 2400, 7, 0, 'media/s.jpg', null]) })),
    );
    expect(listed).toBe(bare);
  });
});

describe('the net quantity and the price per kilo (ticket #310)', () => {
  const jar = { price_cents: 850, net_quantity: 190, net_unit: 'g' };

  it('says the ticket’s jar: 190 g at 8,50 € is 44,74 €/kg', () => {
    const card = cardFor(product(jar));
    expect(card.unitPrice).toBe('44,74 €/kg');
    expect(card.netQuantity).toBe('190 g');
  });

  it('says nothing for a product without a net quantity', () => {
    const card = cardFor(product());
    expect(card.unitPrice).toBeNull();
    expect(card.netQuantity).toBeNull();
  });

  it('says what every variant agrees on, and nothing they disagree on', () => {
    // Two flavours of one 190 g jar: one price per kilo, one quantity.
    const flavours = variantsColumn([1, 'Fraise', 850, 3, 0, null, null], [2, 'Abricot', 850, 3, 1, null, null]);
    expect(cardFor(product({ ...jar, card_variants: flavours }))).toMatchObject({
      unitPrice: '44,74 €/kg',
      netQuantity: '190 g',
    });
    // 190 g and 350 g: neither the quantity nor the price per kilo is one.
    const sizes = variantsColumn(
      [1, '190 g', 850, 3, 0, null, null, 190, 'g'],
      [2, '350 g', 1400, 3, 1, null, null, 350, 'g'],
    );
    expect(cardFor(product({ ...jar, card_variants: sizes }))).toMatchObject({ unitPrice: null, netQuantity: null });
    // 190 g and 380 g at twice the price: one price per kilo, two quantities.
    const doubled = variantsColumn(
      [1, '190 g', 850, 3, 0, null, null, 190, 'g'],
      [2, '380 g', 1700, 3, 1, null, null, 380, 'g'],
    );
    expect(cardFor(product({ ...jar, card_variants: doubled }))).toMatchObject({
      unitPrice: '44,74 €/kg',
      netQuantity: null,
    });
  });

  it.skipIf(!shipped)('prints the price per kilo on the shipped card, and nothing without one', async () => {
    expect(await render(ProductCard, cardFor(product(jar)))).toContain('44,74 €/kg');
    expect(await render(ProductCard, cardFor(product()))).not.toContain('/kg');
  });
});

describe('the second photo of the gallery (ticket #319)', () => {
  const second = JSON.stringify(['products/porte.jpg', 'Le sac porté']);

  it('is null for a product with one photo, or a listing that did not read it', () => {
    expect(cardFor(product()).secondaryImage).toBeNull();
    expect(cardFor(product({ card_second_image: null })).secondaryImage).toBeNull();
  });

  it('is resolved like the first, never as the LCP image', () => {
    const card = cardFor(product({ card_second_image: second }), { priority: true, sizes: '50vw' });
    expect(card.secondaryImage).toMatchObject({ src: '/images/products/porte.jpg', alt: 'Le sac porté', priority: false });
    expect(card.image.priority).toBe(true);
  });

  it('takes the product’s name where the photo has no text of its own', () => {
    const card = cardFor(product({ card_second_image: JSON.stringify(['products/porte.jpg', null]) }));
    expect(card.secondaryImage?.alt).toBe('Sample Tee');
  });

  it('skips what it cannot read instead of failing the page', () => {
    for (const raw of ['nope', '[]', '[3, "x"]', '{"image_key":"a"}', '[""]']) {
      expect(cardFor(product({ card_second_image: raw })).secondaryImage, raw).toBeNull();
    }
  });

  it('changes nothing in a card that does not draw it', async () => {
    // The active theme's card, whichever it is: atelier draws it (below), and
    // cave, whose bottle gives way to its glass; a theme that does not read
    // the field renders byte for byte as before.
    const withSecond = await render(ProductCard, cardFor(product({ card_second_image: second })));
    const without = await render(ProductCard, cardFor(product()));
    if (['atelier', 'cave'].includes(resolveTheme().id)) {
      expect(withSecond).toContain('/images/products/porte.jpg');
      // Decorative there: the link already names the product.
      // Astro writes an empty alt as the bare attribute, which HTML reads as "".
      expect(withSecond).toMatch(/<img[^>]*src="\/images\/products\/porte\.jpg" alt(="")? /);
      expect(withSecond).toMatch(/<img[^>]*src="\/images\/products\/porte\.jpg"[^>]*loading="lazy"/);
    } else {
      expect(withSecond).toBe(without);
    }
    expect(await render(AltProductCard, cardFor(product({ card_second_image: second })))).toBe(
      await render(AltProductCard, cardFor(product())),
    );
  });
});

describe('the store-owned product card', () => {
  it('renders from props alone', async () => {
    const html = await render(ProductCard, cardFor(product()));

    expect(html).toContain('href="/products/sample-tee"');
    expect(html).toContain('Sample Tee');
    expect(html).toContain('24,00\u00a0\u20ac');
  });

  it('never publishes a stock count, in or out of stock', async () => {
    // Deliberately NOT asserting the words "Sold out" or an opacity class: this
    // suite has to pass for a redesign that rewords and restyles everything.
    // The default template's exact copy is pinned by the extraction baselines.
    const soldOut = await render(ProductCard, cardFor(product({ stock: 0 })));
    const inStock = await render(ProductCard, cardFor(product({ stock: 7 })));

    for (const html of [soldOut, inStock]) {
      expect(html).not.toMatch(/\b7 (left|remaining|in stock)\b/i);
      expect(html).not.toMatch(/data-stock=/);
    }
    // Availability must still be *expressible* — the two states cannot render
    // identically, or a shopper cannot tell them apart.
    expect(soldOut).not.toBe(inStock);
  });

  it('emits eager/high only for the LCP card', async () => {
    const lazy = await render(ProductCard, cardFor(product()));
    const lcp = await render(ProductCard, cardFor(product(), { priority: true }));

    expect(lazy).toContain('loading="lazy"');
    expect(lazy).toContain('fetchpriority="auto"');
    expect(lcp).toContain('loading="eager"');
    expect(lcp).toContain('fetchpriority="high"');
  });

  it('renders a very long name in full, beside its price', async () => {
    // Truncation is a CSS decision, never a rendering one. A template that cut
    // the string server-side would ship the shortened name to the accessibility
    // tree and to every crawler, where no ellipsis can put it back — and the
    // price, which shares the caption line, has to survive it.
    const name =
      'Torchon en lin lavé, tissé et ourlé à la main dans le Nord de la France, grand format';
    const html = await render(ProductCard, cardFor(product({ name })));

    expect(html).toContain(name);
    expect(html).toContain('24,00\u00a0\u20ac');
  });

  it('never fades the LCP image', async () => {
    // An opacity:0 element is not a valid LCP candidate, so fading a priority
    // image would undo the head start `priority` just bought.
    const lcp = await render(ProductCard, cardFor(product(), { priority: true }));

    expect(lcp).not.toContain('data-image-fade');
  });
});

describe('an independently authored card', () => {
  it('satisfies the same contract with different anatomy', async () => {
    const html = await render(AltProductCard, cardFor(product({ stock: 0 })));

    expect(html).toContain('<figure>');
    expect(html).toContain('Sold out');
    expect(html).toContain('href="/products/sample-tee"');
    // Structurally different from the default, which is the point.
    expect(html).not.toContain('reveal group');
  });
});
