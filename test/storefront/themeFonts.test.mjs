import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { themeFontPreloadProblems } from '../../src/features/themeFonts/fonts';

/**
 * Every theme on disk against the preload rules (ticket #321), whichever
 * theme the run selects: a theme's `fonts.ts` is optional, and a sound one
 * names only fonts its own stylesheet declares — a preload nobody uses is a
 * download the page waits for and a warning in the console.
 *
 * What the files must be (woff2, licence, budget, swap, nothing remote) is
 * `theme:check`'s: test/scripts/theme-fonts.test.mjs.
 *
 * .mjs, as the other tests that read a stylesheet: vitest empties a CSS
 * import, `?raw` included, so the theme's tokens.css is read from disk.
 */
const declarations = import.meta.glob('../../src/themes/*/fonts.ts', { eager: true });

const themeOf = (path) => path.split('/').at(-2) ?? path;
const tokensOf = (theme) => readFileSync(`src/themes/${theme}/tokens.css`, 'utf8');

describe('the fonts each theme preloads (ticket #321)', () => {
  it('finds the witness, atelier', () => {
    expect(Object.keys(declarations).map(themeOf)).toContain('atelier');
  });

  for (const [path, module] of Object.entries(declarations)) {
    const theme = themeOf(path);

    it(`${theme}: a sound declaration`, () => {
      expect(themeFontPreloadProblems(module.preloadFonts)).toEqual([]);
    });

    it(`${theme}: preloads only what its stylesheet declares, with swap`, () => {
      const css = tokensOf(theme).replace(/\/\*[\s\S]*?\*\//g, '');
      for (const href of module.preloadFonts ?? []) {
        // Vite serves the file from the theme in a test run: its name is the
        // one the stylesheet's @font-face points at.
        const file = href.split('/').at(-1) ?? href;
        const face = [...css.matchAll(/@font-face\s*\{([^}]*)\}/g)].find(([, body]) => body.includes(`fonts/${file}`));
        expect(face, `${theme} preloads ${file}, which no @font-face of its tokens.css declares`).toBeDefined();
        expect(face?.[1]).toMatch(/font-display:\s*swap/);
      }
    });
  }
});
