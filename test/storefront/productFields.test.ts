import { describe, expect, it } from 'vitest';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { activeProductFields } from '../../src/features/productFields/active';
import { productFieldProblems, resolveProductFields, validProductFields } from '../../src/features/productFields/fields';
import { resolveTheme } from '../../scripts/themes.mjs';
import type { ProductDetailModel, ProductPurchaseModel, ThemeText } from '../../src/features/storefront/models';

/**
 * The technical-sheet contract (ticket #309, ADR 0038): what a theme may
 * declare in `productFields.ts`, and what its product page does with
 * `model.fields`. Every theme on disk is held to it, the selected one or not,
 * so a shop's broken declaration fails here rather than losing a field in
 * front of the merchant.
 *
 * A theme that declares none draws nothing from `fields`, whatever they hold:
 * a sheet filled in under one theme does not leak into another's page. The
 * `atelier` theme carries the witness (dimensions, materials).
 */

const declarations = import.meta.glob<{ productFields?: unknown }>('../../src/themes/*/productFields.ts', { eager: true });
const details = import.meta.glob<{ default: unknown }>('../../src/themes/*/ProductDetail.astro', { eager: true });

const themeOf = (path: string) => /\/themes\/([^/]+)\//.exec(path)?.[1] ?? '';
const declarationOf = (theme: string) => declarations[`../../src/themes/${theme}/productFields.ts`]?.productFields;

const detail = (fields: Record<string, ThemeText>): ProductDetailModel => ({
  id: 'prod_k7m2qx8vn6',
  name: 'Sac Bouillac',
  href: '/products/sac-bouillac',
  description: 'Un sac.',
  descriptionHtml: '<p>Un sac.</p>',
  formattedPrice: '49,00 €',
  priceCents: 4900,
  currency: 'eur',
  priceVaries: false,
  compareAtPrice: null,
  discountPercent: null,
  unitPrice: null,
  netQuantity: null,
  soldOut: false,
  lowStock: false,
  digitalDelivery: false,
  tags: [],
  categories: [],
  images: [],
  heroImage: { src: '/images/sac.jpg', alt: 'Sac Bouillac', priority: true },
  related: [],
  backHref: '/',
  error: null,
  texts: {},
  fields,
});

const purchase: ProductPurchaseModel = {
  productId: 'prod_k7m2qx8vn6',
  cartAction: '/api/cart',
  expressAction: '/express',
  hasOptions: false,
  soldOut: false,
  showAddToCart: true,
  showBuyNow: false,
  variantLabel: null,
  options: [],
  variants: [],
  extras: [],
  customFields: [],
};

const render = async (component: unknown, model: ProductDetailModel) =>
  (await AstroContainer.create()).renderToString(component as never, { props: { model, purchase } });

/** A value in every declared field, each its own, so the render shows which
 *  ones the template draws. */
const filled = (theme: string) =>
  resolveProductFields(
    validProductFields(declarationOf(theme)),
    JSON.stringify(Object.fromEntries(validProductFields(declarationOf(theme)).map((field) => [field.key, `valeur-${field.key}`]))),
  );

describe('technical-sheet declarations', () => {
  it('looks for them where the themes are', () => {
    // The glob above may find few files; this one proves the path still
    // points at the themes, so "none" means none.
    expect(Object.keys(details).length).toBeGreaterThan(0);
  });

  it.each(Object.entries(declarations))('%s follows the rules', (_path, module) => {
    expect(productFieldProblems(module.productFields)).toEqual([]);
  });

  it('reads the active theme’s declaration, or none', () => {
    expect(activeProductFields).toEqual(validProductFields(declarationOf(resolveTheme().id)));
  });

  it('has its witness in atelier', () => {
    expect(validProductFields(declarationOf('atelier')).map((field) => field.key)).toEqual(['dimensions', 'matieres']);
  });
});

describe('a product page and its sheet', () => {
  const themes = Object.keys(details).map(themeOf);

  it.each(themes.filter((theme) => declarationOf(theme) === undefined))(
    '%s declares none, and draws nothing from fields',
    async (theme) => {
      const component = details[`../../src/themes/${theme}/ProductDetail.astro`].default;
      const sheet = { dimensions: { text: 'valeur-dimensions', html: null }, notes: { text: 'n', html: '<p>valeur-notes</p>' } };
      expect(await render(component, detail(sheet))).toBe(await render(component, detail({})));
    },
  );

  it.each(themes.filter((theme) => declarationOf(theme) !== undefined))(
    '%s draws every field it declares, and nothing for an empty sheet',
    async (theme) => {
      const component = details[`../../src/themes/${theme}/ProductDetail.astro`].default;
      const html = await render(component, detail(filled(theme)));
      for (const field of validProductFields(declarationOf(theme))) {
        expect(html).toContain(`valeur-${field.key}`);
        expect(html).toContain(field.label);
      }
      // Declared and empty: the page a product without a sheet always had.
      const empty = resolveProductFields(validProductFields(declarationOf(theme)), null);
      expect(await render(component, detail(empty))).toBe(await render(component, detail({})));
    },
  );

  it('cannot be made to inject markup through a field', async () => {
    const component = details['../../src/themes/atelier/ProductDetail.astro'].default;
    const html = await render(
      component,
      detail(
        resolveProductFields(
          validProductFields(declarationOf('atelier')),
          JSON.stringify({ dimensions: '<img src=x onerror=alert(1)>', matieres: '<script>x</script>' }),
        ),
      ),
    );
    expect(html).not.toMatch(/<img src=x|<script>x/);
    expect(html).toContain('&lt;img src=x');
  });
});
