import { describe, expect, it } from 'vitest';
import { THEME_FONT_PRELOADS_MAX, themeFontPreloadProblems, validThemeFontPreloads } from './fonts';

describe('the fonts a theme preloads (ticket #321)', () => {
  it('takes nothing declared as nothing to preload', () => {
    expect(themeFontPreloadProblems(undefined)).toEqual([]);
    expect(validThemeFontPreloads(undefined)).toEqual([]);
    expect(validThemeFontPreloads([])).toEqual([]);
  });

  it('keeps the addresses Vite gives a theme’s woff2, built and in dev', () => {
    const declared = ['/_astro/crimson-pro-latin-400-normal.B3x9kQ.woff2', '/src/themes/atelier/fonts/a.woff2'];
    expect(themeFontPreloadProblems(declared)).toEqual([]);
    expect(validThemeFontPreloads(declared)).toEqual(declared);
  });

  it('refuses a font from another domain, another format, or a fragment', () => {
    for (const href of [
      'https://fonts.gstatic.com/s/crimson.woff2',
      '//fonts.gstatic.com/s/crimson.woff2',
      'fonts/a.woff2',
      '/_astro/a.ttf',
      '/_astro/a.woff',
      '/_astro/a.woff2?v=2',
      7,
    ]) {
      expect(themeFontPreloadProblems([href]), String(href)).toHaveLength(1);
      expect(validThemeFontPreloads([href])).toEqual([]);
    }
  });

  it('holds a theme to two, without repeats', () => {
    const three = ['/_astro/a.woff2', '/_astro/b.woff2', '/_astro/c.woff2'];
    expect(THEME_FONT_PRELOADS_MAX).toBe(2);
    expect(themeFontPreloadProblems(three)).toEqual(['3 fonts to preload; 2 at most.']);
    expect(validThemeFontPreloads(three)).toEqual([]);
    expect(themeFontPreloadProblems(['/_astro/a.woff2', '/_astro/a.woff2'])).toEqual([
      '"/_astro/a.woff2" is declared twice.',
    ]);
    expect(themeFontPreloadProblems('/_astro/a.woff2')).toEqual(['`preloadFonts` must be an array of addresses.']);
  });
});
