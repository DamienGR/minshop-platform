import CoreCategoryPage from './templates/CategoryPage.astro';
import CoreSearchPage from './templates/SearchPage.astro';

/**
 * The templates that draw the category and search pages (ticket #312),
 * resolved at build time: the active theme's `CategoryPage.astro` /
 * `SearchPage.astro` when it has them, else the core's, which draw the pages
 * as they always were.
 *
 * Both are optional: a shop's theme is the merchant's, and a core upgrade
 * cannot add a file to it. A static import of a file that may not exist does
 * not build; a glob through the `#theme` alias matches the active theme's
 * file or nothing, as for its texts (features/themeTexts/active.ts).
 */
type Template = typeof CoreCategoryPage;

const first = (modules: Record<string, { default: unknown }>) =>
  (Object.values(modules)[0]?.default ?? null) as Template | null;

const themeCategoryPage = first(import.meta.glob('#theme/CategoryPage.astro', { eager: true }));
const themeSearchPage = first(import.meta.glob('#theme/SearchPage.astro', { eager: true }));

/** Whether the active theme draws its own category page. */
export const themeDrawsCategoryPage = themeCategoryPage !== null;
/** Whether the active theme draws its own search page. */
export const themeDrawsSearchPage = themeSearchPage !== null;

export const CategoryPageTemplate: Template = themeCategoryPage ?? CoreCategoryPage;
export const SearchPageTemplate: typeof CoreSearchPage = (themeSearchPage as typeof CoreSearchPage | null) ?? CoreSearchPage;
