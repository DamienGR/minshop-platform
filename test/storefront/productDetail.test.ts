import { describe, expect, it } from 'vitest';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import ProductDetail from '#theme/ProductDetail.astro';
import AltProductDetail from './fixtures/product-detail/AltProductDetail.astro';
import ProductPurchaseForm from '../../src/features/storefront/controls/ProductPurchaseForm.astro';
import ProductGallery from '../../src/features/storefront/controls/ProductGallery.astro';
import type {
  ProductDetailModel,
  ProductPurchaseModel,
  StorefrontGalleryImage,
  StorefrontImage,
} from '../../src/features/storefront/models';

const image = (src: string, alt = 'Sample'): StorefrontImage => ({
  src,
  alt,
  priority: false,
});

const galleryImage = (anchor: string): StorefrontGalleryImage => ({
  anchor,
  hero: { ...image(`/images/${anchor}.jpg`), priority: false },
  thumbnail: { ...image(`/images/${anchor}-thumb.jpg`, ''), priority: false },
  full: `/images/${anchor}-full.jpg`,
});

/** Frames as the loader builds them: the first is the LCP candidate. */
const galleryFrames = (...anchors: string[]): StorefrontGalleryImage[] =>
  anchors.map((anchor, index) => {
    const frame = galleryImage(anchor);
    return { ...frame, hero: { ...frame.hero, priority: index === 0 } };
  });

const purchase = (overrides: Partial<ProductPurchaseModel> = {}): ProductPurchaseModel => ({
  productId: 'prod_k7m2qx8vn6',
  cartAction: '/api/cart',
  expressAction: '/express',
  hasOptions: false,
  soldOut: false,
  showAddToCart: true,
  showBuyNow: true,
  variantLabel: null,
  options: [],
  variants: [],
  extras: [],
  customFields: [],
  ...overrides,
});

const withOptions = (overrides: Partial<ProductPurchaseModel> = {}) =>
  purchase({
    hasOptions: true,
    variantLabel: 'Size',
    variants: [
      {
        id: 'var_aaaaaaaaaa',
        label: 'Small',
        formattedPrice: '$24.00',
        priceCents: 2400,
        compareAtPrice: null,
        discountPercent: null,
        unitPrice: null,
        netQuantity: null,
        soldOut: false,
        defaultSelected: true,
        fromAddress: false,
        imageAnchor: 'pimg_front0001',
        option1: 'Small',
        option2: null,
      },
      {
        id: 'var_bbbbbbbbbb',
        label: 'Large',
        formattedPrice: '$29.00',
        priceCents: 2900,
        compareAtPrice: null,
        discountPercent: null,
        unitPrice: null,
        netQuantity: null,
        soldOut: true,
        defaultSelected: false,
        fromAddress: false,
        imageAnchor: '',
        option1: 'Large',
        option2: null,
      },
    ],
    extras: [
      {
        id: 'xtra_cccccccccc',
        label: 'Gift wrap',
        formattedPriceDelta: '$5.00',
        priceDeltaCents: 500,
      },
    ],
    ...overrides,
  });

const detail = (overrides: Partial<ProductDetailModel> = {}): ProductDetailModel => ({
  id: 'prod_k7m2qx8vn6',
  name: 'Sample Tee',
  href: '/products/sample-tee',
  description: 'A shirt.',
  descriptionHtml: '<p>A shirt.</p>',
  formattedPrice: '$24.00',
  priceCents: 2400,
  compareAtPrice: null,
  discountPercent: null,
  currency: 'usd',
  priceVaries: false,
  unitPrice: null,
  netQuantity: null,
  soldOut: false,
  lowStock: false,
  digitalDelivery: false,
  tags: [],
  categories: [{ text: 'Apparel', href: '/categories/apparel' }],
  images: [],
  heroImage: { ...image('/images/tee.jpg'), priority: true },
  related: [],
  backHref: '/',
  error: null,
  texts: {},
  fields: {},
  ...overrides,
});

const render = async (component: unknown, props: Record<string, unknown>) => {
  const container = await AstroContainer.create();
  // No request, no locals: the detail page renders from its models alone.
  return container.renderToString(component as never, { props });
};

describe('the purchase form', () => {
  it('submits public IDs, never row IDs', async () => {
    const html = await render(ProductPurchaseForm, { model: withOptions() });

    expect(html).toContain('name="product_id" value="prod_k7m2qx8vn6"');
    expect(html).toContain('value="var_aaaaaaaaaa"');
    expect(html).toContain('value="xtra_cccccccccc"');
    expect(html).not.toMatch(/value="\d+"/);
  });

  it('keeps the field names the cart API parses', async () => {
    const html = await render(ProductPurchaseForm, { model: withOptions() });

    expect(html).toContain('name="_action" value="add"');
    expect(html).toContain('name="variant_id"');
    expect(html).toContain('name="extra"');
    expect(html).toContain('action="/api/cart"');
  });

  it('marks buy-now with data-fullpage so the drawer does not capture it', async () => {
    // Without this the shell's cart script intercepts the submit and opens the
    // drawer instead of navigating to /express. Nothing errors; buy-now just
    // silently stops working.
    const options = await render(ProductPurchaseForm, { model: withOptions() });

    expect(options).toContain('data-fullpage');
    expect(options).toContain('formaction="/express"');
    expect(options).toContain('formmethod="GET"');
  });

  it('asks each personalisation field under the name the server reads, with its limits', async () => {
    const html = await render(ProductPurchaseForm, {
      model: purchase({
        hasOptions: true,
        customFields: [
          { name: 'custom:cfld_ffffffffff', inputId: 'custom-cfld_ffffffffff', label: 'Nom à broder', help: 'En capitales', maxLength: 15, required: true, extraId: null },
          { name: 'custom:cfld_gggggggggg', inputId: 'custom-cfld_gggggggggg', label: 'Message', help: null, maxLength: 40, required: false, extraId: null },
        ],
      }),
    });
    const inputs = html.match(/<input[^>]*name="custom:[^"]+"[^>]*>/g) ?? [];

    expect(inputs).toHaveLength(2);
    expect(inputs[0]).toContain('maxlength="15"');
    expect(inputs[0]).toContain('required');
    // One character that is not a space, as the server asks.
    expect(inputs[0]).toContain('pattern=');
    expect(inputs[0]).toContain('aria-describedby="custom-cfld_ffffffffff-help"');
    expect(inputs[1]).not.toContain('required');
    expect(html).toContain('for="custom-cfld_ffffffffff"');
    expect(html).toContain('En capitales');
  });

  it('draws a field that goes with an extra under that box, never required in the markup', async () => {
    const html = await render(ProductPurchaseForm, {
      model: purchase({
        hasOptions: true,
        extras: [
          { id: 'xtra_aaaaaaaaaa', label: 'Emballage cadeau', formattedPriceDelta: '2,00 €', priceDeltaCents: 200 },
          { id: 'xtra_bbbbbbbbbb', label: 'Personnalisation', formattedPriceDelta: '3,00 €', priceDeltaCents: 300 },
        ],
        customFields: [
          { name: 'custom:cfld_ffffffffff', inputId: 'custom-cfld_ffffffffff', label: 'Prénom', help: null, maxLength: 30, required: true, extraId: 'xtra_bbbbbbbbbb' },
          { name: 'custom:cfld_gggggggggg', inputId: 'custom-cfld_gggggggggg', label: 'Date', help: null, maxLength: 10, required: false, extraId: 'xtra_bbbbbbbbbb' },
        ],
      }),
    });
    // One group, around the box it goes with and its fields: base.css hides
    // the fields while the box is unticked, the page's script disables them.
    const groups = html.match(/<div[^>]*data-extra-choice[^>]*>[\s\S]*?<\/fieldset>/g) ?? [];
    expect(groups).toHaveLength(1);
    expect(groups[0]).toContain('value="xtra_bbbbbbbbbb"');
    expect(groups[0]).not.toContain('value="xtra_aaaaaaaaaa"');
    const fields = html.slice(html.indexOf('data-extra-fields'));
    expect(fields).toContain('name="custom:cfld_ffffffffff"');
    expect(fields).toContain('name="custom:cfld_gggggggggg"');
    // Hidden and required, it would stop the form with nothing to show: the
    // script makes it required while the box is ticked.
    const inputs = html.match(/<input[^>]*name="custom:[^"]+"[^>]*>/g) ?? [];
    expect(inputs[0]).not.toMatch(/\srequired/);
    expect(inputs[0]).toContain('data-required');
    expect(inputs[0]).toContain('pattern=');
    expect(inputs[1]).not.toContain('data-required');
    // No « Personnalisation » fieldset when every field goes with an extra.
    expect(html.match(/<legend/g)).toHaveLength(1);
    expect(html).toContain('formmethod="POST"');
  });

  it('posts Buy now when it carries personalisation, so the text is never a URL', async () => {
    const html = await render(ProductPurchaseForm, {
      model: purchase({
        hasOptions: true,
        customFields: [
          { name: 'custom:cfld_ffffffffff', inputId: 'custom-cfld_ffffffffff', label: 'Nom à broder', help: null, maxLength: 15, required: true, extraId: null },
        ],
      }),
    });

    expect(html).toContain('formaction="/express"');
    expect(html).toContain('formmethod="POST"');
    expect(html).not.toContain('formmethod="GET"');
  });

  it('makes a sold-out variant unselectable but still visible', async () => {
    const html = await render(ProductPurchaseForm, { model: withOptions() });

    expect(html).toContain('disabled');
    expect(html).toContain('Large');
  });

  it('pre-selects the first purchasable variant so the form can submit', async () => {
    const html = await render(ProductPurchaseForm, { model: withOptions() });
    // Read the actual radio elements rather than a window around the value:
    // attribute order is the renderer's business, not the contract's.
    const radios = html.match(/<input[^>]*name="variant_id"[^>]*>/g) ?? [];
    const selected = radios.find((tag) => tag.includes('var_aaaaaaaaaa'));
    const soldOut = radios.find((tag) => tag.includes('var_bbbbbbbbbb'));

    expect(radios).toHaveLength(2);
    expect(selected).toContain('checked');
    expect(selected).toContain('required');
    // The sold-out one must not be pre-selected, or the form submits an
    // unpurchasable option by default.
    expect(soldOut).not.toContain('checked');
    expect(soldOut).toContain('disabled');
  });

  it('marks the variant the page’s address named, and only that one (ticket #278)', async () => {
    const model = withOptions();
    const plain = await render(ProductPurchaseForm, { model });
    expect(plain).not.toContain('data-from-address');

    model.variants[0] = { ...model.variants[0], fromAddress: true };
    const named = await render(ProductPurchaseForm, { model });
    const radios = named.match(/<input[^>]*name="variant_id"[^>]*>/g) ?? [];
    expect(radios.find((tag) => tag.includes('var_aaaaaaaaaa'))).toContain('data-from-address');
    expect(radios.find((tag) => tag.includes('var_bbbbbbbbbb'))).not.toContain('data-from-address');
  });

  it('renders no purchase controls at all when sold out', async () => {
    const plain = await render(ProductPurchaseForm, { model: purchase({ soldOut: true }) });
    const options = await render(ProductPurchaseForm, { model: withOptions({ soldOut: true }) });

    expect(plain).not.toContain('action="/express"');
    expect(plain).not.toContain('<button');
    expect(options).not.toContain('data-fullpage');
  });

  it('drops add-to-cart when the store is browse-only but keeps buy-now', async () => {
    // Buy now goes through /express, which skips the cart, so switching the
    // cart off must not take instant purchase with it.
    const html = await render(ProductPurchaseForm, {
      model: purchase({ showAddToCart: false, showBuyNow: true }),
    });

    expect(html).not.toContain('action="/api/cart"');
    expect(html).toContain('action="/express"');
  });

  it('drops buy-now when no rail can take money', async () => {
    const html = await render(ProductPurchaseForm, {
      model: purchase({ showAddToCart: true, showBuyNow: false }),
    });

    expect(html).toContain('action="/api/cart"');
    expect(html).not.toContain('action="/express"');
  });

  it('renders nothing when both paths are off', async () => {
    const html = await render(ProductPurchaseForm, {
      model: purchase({ showAddToCart: false, showBuyNow: false }),
    });

    expect(html).not.toContain('<form');
  });

  it('draws a group per axis for a product on two axes, the server resolving the variant (ADR 0041)', async () => {
    const combination = (id: string, option1: string, option2: string, soldOut: boolean, defaultSelected: boolean) => ({
      ...withOptions().variants[0]!,
      id,
      label: `${option1} · ${option2}`,
      option1,
      option2,
      soldOut,
      defaultSelected,
    });
    const html = await render(ProductPurchaseForm, {
      model: withOptions({
        variantLabel: 'Taille',
        options: [
          { position: 1, name: 'Taille', values: [{ value: 'S', soldOut: false, selected: true }, { value: 'M', soldOut: true, selected: false }] },
          { position: 2, name: 'Couleur', values: [{ value: 'Bleu', soldOut: false, selected: true }] },
        ],
        variants: [combination('var_aaaaaaaaaa', 'S', 'Bleu', false, true), combination('var_bbbbbbbbbb', 'M', 'Bleu', true, false)],
      }),
    });

    expect(html).toContain('Taille');
    expect(html).toContain('Couleur');
    expect(html).toMatch(/<input[^>]*name="option1"[^>]*value="S"[^>]*checked/);
    expect(html).toMatch(/<input[^>]*name="option1"[^>]*value="M"[^>]*disabled/);
    expect(html).toMatch(/<input[^>]*name="option2"[^>]*value="Bleu"[^>]*checked/);
    // The combinations, for the script: every one disabled, so none is sent.
    const combos = [...html.matchAll(/<input[^>]*name="variant_id"[^>]*>/g)].map((m) => m[0]);
    expect(combos).toHaveLength(2);
    for (const combo of combos) expect(combo).toMatch(/\sdisabled/);
    expect(combos[0]).toContain('data-option1="S"');
    expect(combos[0]).toContain('data-option2="Bleu"');
    expect(combos[1]).toContain('data-sold-out');
  });

  it('draws a one-axis product exactly as before', async () => {
    const html = await render(ProductPurchaseForm, {
      model: withOptions({ options: [{ position: 1, name: 'Size', values: [{ value: 'Small', soldOut: false, selected: true }] }] }),
    });
    expect(html).not.toContain('name="option1"');
    expect(html).not.toContain('data-combinations');
    expect(html).toMatch(/<input[^>]*name="variant_id"[^>]*required/);
  });

  it('never publishes a stock count', async () => {
    const html = await render(ProductPurchaseForm, { model: withOptions() });

    expect(html).not.toMatch(/data-stock=/);
    expect(html).not.toMatch(/\b\d+ (left|remaining|in stock)\b/i);
  });
});

describe('the product gallery', () => {
  it('gives only the first frame LCP treatment', async () => {
    const html = await render(ProductGallery, {
      images: galleryFrames('pimg_one', 'pimg_two'),
      hero: { ...image('/images/tee.jpg'), priority: true },
      soldOut: false,
    });

    expect(html.match(/loading="eager"/g)?.length).toBe(1);
    expect(html).toContain('fetchpriority="high"');
    expect(html.match(/loading="lazy"/g)?.length).toBeGreaterThan(1);
  });

  it('never fades the LCP frame', async () => {
    // An opacity:0 element is not a valid LCP candidate, so fading the eager
    // frame holds the paint back until load and undoes the head start.
    const html = await render(ProductGallery, {
      images: galleryFrames('pimg_one', 'pimg_two'),
      hero: { ...image('/images/tee.jpg'), priority: true },
      soldOut: false,
    });
    const frames = html.match(/<img[^>]*id="pi-[^"]*"[^>]*>/g) ?? [];

    expect(frames).toHaveLength(2);
    expect(frames[0]).toContain('loading="eager"');
    expect(frames[0]).not.toContain('data-image-fade');
    expect(frames[1]).toContain('loading="lazy"');
    expect(frames[1]).toContain('data-image-fade');
  });

  it('anchors each frame so variants and thumbnails can target it', async () => {
    const html = await render(ProductGallery, {
      images: galleryFrames('pimg_one', 'pimg_two'),
      hero: { ...image('/images/tee.jpg'), priority: true },
      soldOut: false,
    });

    expect(html).toContain('id="pi-pimg_one"');
    expect(html).toContain('href="#pi-pimg_one"');
    expect(html).toContain('data-hero-track');
    expect(html).toContain('data-product-hero');
  });

  it('never scrolls its track smoothly', async () => {
    // A smooth scroll slid past every photo between two, twelve of them from
    // the first to the last of thirteen (ticket #235). The product page's
    // script cross-fades instead; without a script, a thumbnail jumps.
    const html = await render(ProductGallery, {
      images: galleryFrames('pimg_one', 'pimg_two'),
      hero: { ...image('/images/tee.jpg'), priority: true },
      soldOut: false,
    });
    const track = html.match(/<div[^>]*data-hero-track[^>]*>/)?.[0] ?? '';

    expect(track).toContain('snap-mandatory');
    expect(track).not.toContain('scroll-smooth');
  });

  it('leaves the mark of the photo on screen to the script', async () => {
    // Without a script nothing follows the shopper's clicks: a mark written
    // here would stay on the first thumbnail while another photo shows.
    const html = await render(ProductGallery, {
      images: galleryFrames('pimg_one', 'pimg_two'),
      hero: { ...image('/images/tee.jpg'), priority: true },
      soldOut: false,
    });

    expect(html).not.toContain('aria-current');
  });

  it('falls back to a single hero when there is nothing to scroll', async () => {
    const html = await render(ProductGallery, {
      images: [galleryImage('pimg_only')],
      hero: { ...image('/images/tee.jpg'), priority: true },
      soldOut: false,
    });

    expect(html).not.toContain('data-hero-track');
    expect(html).toContain('data-product-hero');
    expect(html).toContain('/images/tee.jpg');
  });

  it('publishes no storage keys or row IDs in its anchors', async () => {
    const html = await render(ProductGallery, {
      images: [galleryImage('pimg_one')],
      hero: { ...image('/images/tee.jpg'), priority: true },
      soldOut: false,
    });

    expect(html).not.toMatch(/id="pi-\d+"/);
  });
});

describe('the gallery opened large (ticket #320)', () => {
  const frames = galleryFrames('pimg_one', 'pimg_two', 'pimg_three');
  const hero = { ...image('/images/pimg_one.jpg'), priority: true };

  it('opens nothing unless the theme asks', async () => {
    for (const images of [frames, frames.slice(0, 1)]) {
      const html = await render(ProductGallery, { images, hero, soldOut: false });
      expect(html).not.toContain('data-lightbox');
      expect(html).not.toContain('data-page-lightbox');
    }
  });

  it('links each frame to its whole photo, in the track, and brings the dialog once', async () => {
    const html = await render(ProductGallery, { images: frames, hero, soldOut: false, lightbox: true });
    for (const anchor of ['pimg_one', 'pimg_two', 'pimg_three']) {
      // The photo keeps its id inside the link: the thumbnails and the
      // variant selector still name it.
      expect(html).toMatch(new RegExp(`<a href="/images/${anchor}-full\\.jpg" data-lightbox[^>]*><img id="pi-${anchor}"`));
    }
    expect(html).toMatch(/data-hero-track[^>]*data-lightbox-group/);
    expect(html.match(/data-page-lightbox/g)).toHaveLength(1);
    expect(html).toContain('aria-label="Agrandir la photo : Sample"');
    // The first frame is still the LCP image: eager, high priority, no fade.
    expect(html).toMatch(/<img id="pi-pimg_one"[^>]*loading="eager"[^>]*fetchpriority="high"/);
  });

  it('links a single photo too, and never the placeholder', async () => {
    const one = await render(ProductGallery, { images: frames.slice(0, 1), hero, soldOut: false, lightbox: true });
    expect(one).toContain('href="/images/pimg_one-full.jpg"');
    const none = await render(ProductGallery, {
      images: [],
      hero: { ...image('/placeholder.png'), priority: true },
      soldOut: false,
      lightbox: true,
    });
    expect(none).not.toContain('data-lightbox');
    expect(none).not.toContain('data-page-lightbox');
  });
  it('opens large only in a theme that asks: atelier, the witness, and cave', async () => {
    // A label is read up close: cave asks too (ticket #322, category 6).
    const pages = import.meta.glob<{ default: unknown }>('../../src/themes/*/ProductDetail.astro', { eager: true });
    const model = detail({ images: frames, heroImage: hero });
    for (const [path, module] of Object.entries(pages)) {
      const html = await render(module.default, { model, purchase: purchase() });
      const asks = path.includes('/themes/atelier/') || path.includes('/themes/cave/');
      expect(html.includes('data-page-lightbox'), path).toBe(asks);
    }
  });
});

describe('the store-owned product detail', () => {
  it('renders from its models alone', async () => {
    const html = await render(ProductDetail, {
      model: detail(),
      purchase: purchase(),
    });

    expect(html).toContain('Sample Tee');
    expect(html).toContain('$24.00');
    expect(html).toContain('href="/categories/apparel"');
  });

  it('marks low stock without pinning the wording', async () => {
    const without = await render(ProductDetail, { model: detail(), purchase: purchase() });
    const withNudge = await render(ProductDetail, {
      model: detail({ lowStock: true }),
      purchase: purchase(),
    });
    const marker = withNudge.match(/<[^>]*data-low-stock[^>]*>([\s\S]*?)<\//);

    expect(without).not.toContain('data-low-stock');
    expect(marker).not.toBeNull();
    // Non-empty, but the copy itself is the design's to choose.
    expect(marker?.[1].trim().length).toBeGreaterThan(0);
    // Scarcity must never become a published count.
    expect(withNudge).not.toMatch(/\b\d+ (left|remaining|in stock)\b/i);
  });

  it('carries the live-price hooks the script reads', async () => {
    const html = await render(ProductDetail, { model: detail(), purchase: purchase() });

    expect(html).toContain('data-price-display');
    expect(html).toContain('data-base="2400"');
    expect(html).toContain('data-currency="usd"');
  });

  it('carries the net quantity and the price per kilo the script keeps on the variant (ticket #310)', async () => {
    const without = await render(ProductDetail, { model: detail(), purchase: purchase() });
    expect(without).not.toContain('data-unit-line');

    const jar = await render(ProductDetail, {
      model: detail({ unitPrice: '44,74 €/kg', netQuantity: '190 g' }),
      purchase: purchase(),
    });
    expect(jar).toMatch(/data-net-quantity-display[^>]*>\s*190 g\s*</);
    expect(jar).toMatch(/data-unit-price-display[^>]*>\s*44,74 €\/kg\s*</);

    // Variants that disagree: the line is there, empty and hidden, for the
    // script to fill with the chosen one; each radio carries its own.
    const sizes = withOptions();
    sizes.variants[0] = { ...sizes.variants[0], unitPrice: '44,74 €/kg', netQuantity: '190 g' };
    const html = await render(ProductDetail, { model: detail(), purchase: sizes });
    expect(html).toMatch(/data-unit-price-display[^>]*hidden/);
    expect(html).toContain('data-unit-price="44,74 €/kg"');
    expect(html).toContain('data-net-quantity="190 g"');
  });

  it('surfaces a validated error message when one is present', async () => {
    const html = await render(ProductDetail, {
      model: detail({ error: 'Please choose a Size.' }),
      purchase: purchase(),
    });

    expect(html).toContain('Please choose a Size.');
  });
});

describe('an independently authored product page', () => {
  it('satisfies the same models with the purchase form above the gallery', async () => {
    // The gallery and the purchase form are coupled through DOM anchors, so a
    // composition that reverses them proves the coupling lives in the contract
    // rather than in the default template's ordering.
    const html = await render(AltProductDetail, {
      model: detail({ images: galleryFrames('pimg_one', 'pimg_two') }),
      purchase: withOptions(),
    });

    expect(html.indexOf('name="variant_id"')).toBeLessThan(html.indexOf('data-hero-track'));
    expect(html).toContain('data-fullpage');
    expect(html).toContain('id="pi-pimg_one"');
    // Its own wording for the sold-out badge, via the documented prop.
    expect(html).toContain('alt-detail');
  });

  it('renders related products without ProductCard', async () => {
    const html = await render(AltProductDetail, {
      model: detail({
        related: [
          {
            id: 'prod_related001',
            name: 'Other Thing',
            href: '/products/other-thing',
            image: image('/images/other.jpg'),
            secondaryImage: null,
            formattedPrice: '$12.00',
            priceVaries: false,
            compareAtPrice: null,
            discountPercent: null,
            unitPrice: null,
            netQuantity: null,
            inStock: true,
            variantLabel: null,
            variants: [],
            tags: [],
          },
        ],
      }),
      purchase: purchase(),
    });

    expect(html).toContain('data-related="prod_related001"');
    expect(html).toContain('href="/products/other-thing"');
    expect(html).not.toContain('reveal group');
  });
});
describe('description markdown', () => {
  it('renders the sanitized HTML inside the prose styles', async () => {
    const html = await render(ProductDetail, {
      model: detail({
        description: '**Soft** cotton\n\n- pre-shrunk',
        descriptionHtml: '<p><strong>Soft</strong> cotton</p>\n<ul>\n<li>pre-shrunk</li>\n</ul>',
      }),
      purchase: purchase(),
    });
    expect(html).toContain('<strong>Soft</strong>');
    expect(html).toContain('<li>pre-shrunk</li>');
    expect(html).toContain('markdown-content');
    // The RAW source must never reach the page.
    expect(html).not.toContain('**Soft**');
  });

  it('omits the block entirely without a description', async () => {
    const html = await render(ProductDetail, {
      model: detail({ description: null, descriptionHtml: null }),
      purchase: purchase(),
    });
    expect(html).not.toContain('markdown-content');
  });
});
