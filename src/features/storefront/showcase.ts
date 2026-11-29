/**
 * A theme whose home is a showcase (ticket #274).
 *
 * The theme's `Catalog.astro` renders both `/` and `/products`. The core took
 * them for one list, which its own themes draw, so `/products` named `/` as its
 * canonical and the sitemap listed `/` alone. Since ticket #84 a theme can draw
 * something else at `/` (`CatalogPageModel.route`): a showcase, with a featured
 * product, a selection and the merchant's story, while `/products` stays the
 * whole list, sorted and paginated. `/products` is then the one page that lists
 * the catalog, and must be indexed under its own address.
 *
 * The theme says so in its optional `home.ts`:
 *
 *     export const homeShowcase = true;
 *
 * The theme knows what it draws; the merchant has nothing to set. No file, or
 * `false`: `/` is the list, as before.
 */

/** What a theme's `home.ts` exports. */
export interface HomeDeclaration {
  homeShowcase?: unknown;
}

/**
 * Why a theme's `home.ts` is refused, or null. A misspelt export would
 * otherwise declare nothing, silently: test/storefront/catalog.test.ts
 * holds every theme on disk to this.
 */
export function homeDeclarationProblem(declaration: HomeDeclaration): string | null {
  return typeof declaration.homeShowcase === 'boolean'
    ? null
    : 'home.ts must export `homeShowcase`, true or false';
}

/** Whether a theme's `home.ts` makes `/` a showcase. */
export function declaresShowcase(declaration: HomeDeclaration | undefined): boolean {
  return declaration?.homeShowcase === true;
}

/**
 * The canonical path `/products` names, or null for its own address.
 *
 * `/products` defers to `/` only where `/` renders the same list: nothing put
 * in its place in Admin → Réglages (a page, a product), and no showcase drawn by
 * the theme. Otherwise it is its own canonical, and its sorted variants name it
 * too, since the layout's canonical drops the query.
 */
export function productsCanonicalPath(options: {
  homePage: string | null | undefined;
  showcase: boolean;
}): '/' | null {
  return options.homePage || options.showcase ? null : '/';
}
