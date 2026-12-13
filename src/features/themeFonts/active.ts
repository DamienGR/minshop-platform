import { validThemeFontPreloads } from './fonts';

/**
 * The fonts the ACTIVE theme asks to preload (ticket #321), resolved at build
 * time.
 *
 * `fonts.ts` is optional — a theme in system faces declares nothing — and a
 * static import of a file that may not exist does not build. A glob through
 * the `#theme` alias matches the active theme's file or nothing, as for the
 * theme's title codes (features/titleMarks/active.ts).
 *
 * Nothing is preloaded from an unsound declaration: the suite fails on one
 * (test/storefront/themeFonts.test.ts, every theme on disk).
 */
const declarations = Object.values(import.meta.glob<{ preloadFonts?: unknown }>('#theme/fonts.ts', { eager: true }));

export const activeThemeFontPreloads: readonly string[] = validThemeFontPreloads(declarations[0]?.preloadFonts);
