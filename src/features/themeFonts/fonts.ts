/**
 * The font files a theme asks the page to fetch first (ticket #321).
 *
 * A theme embeds its fonts: `src/themes/<id>/fonts/*.woff2`, declared by
 * `@font-face` in its `tokens.css` and served by the shop from `/_astro/`,
 * never by a font service that would see every visitor go by. A font the
 * stylesheet names is fetched only once the stylesheet is parsed and a text
 * needs it; the one the first screen sets its title in is worth asking for
 * at once. The theme's `fonts.ts` names it, through Vite (`?url`), so the
 * address is the one the build gave the file:
 *
 *   import display from './fonts/display-latin-400.woff2?url';
 *   export const preloadFonts = [display];
 *
 * `Layout.astro` writes each as a `<link rel="preload">`. Two at most: a
 * preload competes with the page's own first requests, and a third face is
 * one the first screen does not need.
 *
 * Pure: the declaration arrives as an argument, so the suite holds every
 * theme on disk to the rules (test/storefront/themeFonts.test.ts). What the
 * files themselves must be (woff2, a licence beside them, a weight budget,
 * `font-display: swap`, nothing from another domain) is `theme:check`'s
 * (scripts/theme-fonts.mjs), which sees the files.
 */

export const THEME_FONT_PRELOADS_MAX = 2;

/** An address on the shop itself, of a woff2: what Vite gives a theme's file,
 *  `/_astro/<name>.<hash>.woff2` built, `/src/themes/…` in dev. */
const LOCAL_WOFF2 = /^\/(?!\/)[^?#\s]*\.woff2$/;

/**
 * What is wrong with a declaration, one sentence per problem, in English: the
 * reader is the theme's developer, in a failing test, not the merchant.
 */
export function themeFontPreloadProblems(declared: unknown): string[] {
  if (declared === undefined) return [];
  if (!Array.isArray(declared)) return ['`preloadFonts` must be an array of addresses.'];
  const problems: string[] = [];
  if (declared.length > THEME_FONT_PRELOADS_MAX) {
    problems.push(`${declared.length} fonts to preload; ${THEME_FONT_PRELOADS_MAX} at most.`);
  }
  const seen = new Set<string>();
  declared.forEach((href, index) => {
    if (typeof href !== 'string' || !LOCAL_WOFF2.test(href)) {
      problems.push(
        `font ${index + 1} (${JSON.stringify(href)}): a woff2 of the theme, imported with \`?url\`, so the shop serves it.`,
      );
    } else if (seen.has(href)) {
      problems.push(`"${href}" is declared twice.`);
    }
    if (typeof href === 'string') seen.add(href);
  });
  return problems;
}

/** The addresses to preload: none unless the whole declaration is sound. */
export function validThemeFontPreloads(declared: unknown): readonly string[] {
  if (themeFontPreloadProblems(declared).length > 0 || !Array.isArray(declared)) return [];
  return declared as string[];
}
