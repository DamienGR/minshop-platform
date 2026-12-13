import { describe, expect, it } from 'vitest';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { activeHomeSelections } from '../../src/features/homeSelections/active';
import { homeSelectionProblems, resolveHomeSelections, validHomeSelections } from '../../src/features/homeSelections/selections';
import { buildPaginationModel, buildSortModel } from '../../src/features/storefront/catalog';
import { buildProductCard } from '../../src/features/storefront/productCard';
import type { ListedProduct } from '../../src/features/products/cardVariants';
import { resolveTheme } from '../../scripts/themes.mjs';
import type { CatalogPageModel, HomeSelectionModel } from '../../src/features/storefront/models';

/**
 * The home selections contract (ticket #313): what a theme may declare in
 * `selections.ts`, and what its home does with `model.selections`. Every theme
 * on disk is held to it, the selected one or not.
 *
 * A theme that declares none draws nothing from `selections`, whatever they
 * hold; one that declares some draws each row that has products, its title
 * and its products' links, and draws nothing for a row left empty, or on
 * `/products`, which receives none. The `atelier` theme carries the witness.
 */

const declarations = import.meta.glob<{ homeSelections?: unknown }>('../../src/themes/*/selections.ts', { eager: true });
const catalogs = import.meta.glob<{ default: unknown }>('../../src/themes/*/Catalog.astro', { eager: true });

const themeOf = (path: string) => /\/themes\/([^/]+)\//.exec(path)?.[1] ?? '';
const declarationOf = (theme: string) => declarations[`../../src/themes/${theme}/selections.ts`]?.homeSelections;

const product = (id: number, slug: string): ListedProduct =>
  ({
    id,
    public_id: `prod_s${id}00000000`,
    name: `Objet ${slug}`,
    slug,
    description: null,
    price_cents: 2500,
    currency: 'eur',
    image_key: null,
    stock: 3,
    active: 1,
    created_at: '2026-12-01 10:00:00',
    tags: null,
    card_variants: null,
  }) as unknown as ListedProduct;

const model = (selections: Record<string, HomeSelectionModel>, route: CatalogPageModel['route'] = 'home'): CatalogPageModel => ({
  route,
  eyebrow: 'Boutique',
  heading: 'Tout',
  categories: [],
  products: [buildProductCard(product(1, 'du-catalogue'), { currency: 'eur', sale: { today: '2026-01-15', timeZone: 'Europe/Paris' } })],
  featured: null,
  texts: {},
  selections,
  sort: buildSortModel('/', 'newest', 'desc'),
  pagination: buildPaginationModel('/', 1, 1, 'newest', 'desc'),
});

const render = async (component: unknown, value: CatalogPageModel) =>
  (await AstroContainer.create()).renderToString(component as never, { props: { model: value } });

/** Each declared row filled with two products of its own, the first row
 *  linked to its category. */
const filled = (theme: string) => {
  const declared = validHomeSelections(declarationOf(theme));
  return resolveHomeSelections(
    declared,
    declared.map((selection, index) => ({
      key: selection.key,
      tag: index === 0 ? null : `etiquette-${index}`,
      category_id: index === 0 ? 4 : null,
      sort: 'newest',
      title: `Titre ${selection.key}`,
      category_name: index === 0 ? 'Une catégorie' : null,
      category_slug: index === 0 ? 'une-categorie' : null,
      category_visible: index === 0 ? 1 : 0,
    })),
    new Map(
      declared.map((selection, index) => [
        selection.key,
        [product(10 + 2 * index, `${selection.key}-a`), product(11 + 2 * index, `${selection.key}-b`)].map((p) =>
          buildProductCard(p, { currency: 'eur', sale: { today: '2026-01-15', timeZone: 'Europe/Paris' } }),
        ),
      ]),
    ),
  );
};

describe('home selection declarations', () => {
  it('looks for them where the themes are', () => {
    expect(Object.keys(catalogs).length).toBeGreaterThan(0);
  });

  it.each(Object.entries(declarations))('%s follows the rules', (_path, module) => {
    expect(homeSelectionProblems(module.homeSelections)).toEqual([]);
  });

  it('reads the active theme’s declaration, or none', () => {
    expect(activeHomeSelections).toEqual(validHomeSelections(declarationOf(resolveTheme().id)));
  });

  it('has its witness in atelier', () => {
    expect(validHomeSelections(declarationOf('atelier')).map((selection) => selection.key)).toEqual([
      'nouveautes',
      'pieces',
    ]);
  });
});

describe('a home and its selections', () => {
  const themes = Object.keys(catalogs).map(themeOf);

  it.each(themes.filter((theme) => declarationOf(theme) === undefined))(
    '%s declares none, and draws nothing from selections',
    async (theme) => {
      const component = catalogs[`../../src/themes/${theme}/Catalog.astro`].default;
      const stray = {
        coffrets: { title: 'Titre égaré', href: '/categories/x', products: [buildProductCard(product(9, 'egare'), { currency: 'eur', sale: { today: '2026-01-15', timeZone: 'Europe/Paris' } })] },
      };
      expect(await render(component, model(stray))).toBe(await render(component, model({})));
    },
  );

  it.each(themes.filter((theme) => declarationOf(theme) !== undefined))(
    '%s draws every row with products, and nothing for an empty one or on /products',
    async (theme) => {
      const component = catalogs[`../../src/themes/${theme}/Catalog.astro`].default;
      const html = await render(component, model(filled(theme)));
      for (const selection of validHomeSelections(declarationOf(theme))) {
        expect(html).toContain(`Titre ${selection.key}`);
        expect(html).toContain(`/products/${selection.key}-a`);
        expect(html).toContain(`/products/${selection.key}-b`);
      }
      const empty = resolveHomeSelections(validHomeSelections(declarationOf(theme)), [], new Map());
      expect(await render(component, model(empty))).toBe(await render(component, model({})));
      expect(await render(component, model({}, 'products'))).not.toContain('Titre ');
    },
  );

  it('links a row to its category with a name that tells the rows apart (atelier)', async () => {
    const component = catalogs['../../src/themes/atelier/Catalog.astro'].default;
    const html = await render(component, model(filled('atelier')));
    expect(html).toContain('href="/categories/une-categorie"');
    expect(html).toContain('aria-label="Tout voir : Titre nouveautes"');
    // A tag lists no page: the second row has no link.
    expect(html.match(/Tout voir/g)?.length).toBe(2);
    expect(html).toMatch(/<section[^>]*aria-labelledby="selection-pieces"/);
  });

  it('cannot be made to inject markup through a title', async () => {
    const component = catalogs['../../src/themes/atelier/Catalog.astro'].default;
    const rows = filled('atelier');
    rows.nouveautes = { ...rows.nouveautes, title: '<img src=x onerror=alert(1)>' };
    const html = await render(component, model(rows));
    // In a quoted attribute (the link's accessible name) `<` opens nothing:
    // what matters is that no tag is written, and that no quote ends the value.
    const outsideAttributes = html.replace(/="[^"]*"/g, '=""');
    expect(outsideAttributes).not.toContain('<img src=x');
    expect(html).toContain('&lt;img src=x');
  });
});
