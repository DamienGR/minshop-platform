import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { scratchDir } from '../helpers/scratch.mjs';
import { THEME_FONTS_BUDGET_KIB, themeFontProblems } from '../../scripts/theme-fonts.mjs';

/**
 * The rules `theme:check` holds a theme's embedded fonts to (ticket #321),
 * each made to fail on a scratch theme. The real themes pass them in
 * test/storefront/boundary.test.mjs, which runs the checker on the tree.
 */

const OFL = 'Copyright 2018 The Example Project Authors\n\nSIL OPEN FONT LICENSE Version 1.1 - 26 February 2007\n';
const FACE = `@font-face {
  font-family: 'Example';
  font-display: swap;
  src: url('./fonts/example.woff2') format('woff2');
}
`;

/** A theme directory with the files given, paths relative to it. */
function theme(files) {
  const dir = scratchDir('theme-fonts-');
  for (const [path, content] of Object.entries(files)) {
    const full = join(dir, path);
    mkdirSync(join(full, '..'), { recursive: true });
    writeFileSync(full, content);
  }
  return dir;
}

/** The bytes of a woff2 for the budget: only its size is read. */
const woff2 = (bytes = 1024) => Buffer.concat([Buffer.from('wOF2'), Buffer.alloc(bytes - 4)]);

describe('a theme’s embedded fonts (ticket #321)', () => {
  it('passes a woff2 with its licence, declared with swap', () => {
    const dir = theme({ 'fonts/example.woff2': woff2(), 'fonts/OFL.txt': OFL, 'tokens.css': FACE });
    expect(themeFontProblems(dir, dir)).toEqual([]);
  });

  it('passes a theme without fonts', () => {
    expect(themeFontProblems(theme({ 'tokens.css': '@theme { --font-sans: system-ui; }\n' }), '/')).toEqual([]);
  });

  it('refuses a font without its licence beside it', () => {
    const bare = theme({ 'fonts/example.woff2': woff2(), 'tokens.css': FACE });
    expect(themeFontProblems(bare, bare)).toEqual([expect.stringContaining('fonts/\n    holds a font without its licence')]);

    // A licence elsewhere in the theme, or a file named OFL that is not one,
    // does not count.
    const elsewhere = theme({ 'fonts/example.woff2': woff2(), 'OFL.txt': OFL, 'fonts/OFL.txt': 'All rights reserved.\n' });
    expect(themeFontProblems(elsewhere, elsewhere)).toHaveLength(1);

    const second = theme({ 'fonts/example.woff2': woff2(), 'fonts/OFL-example.txt': OFL });
    expect(themeFontProblems(second, second)).toEqual([]);
  });

  it('refuses a font that is not a woff2', () => {
    const dir = theme({ 'fonts/example.ttf': 'x', 'fonts/OFL.txt': OFL });
    expect(themeFontProblems(dir, dir)).toEqual([expect.stringContaining('fonts/example.ttf\n    is not a woff2')]);
  });

  it('refuses fonts past the budget, summed over the theme', () => {
    const half = (THEME_FONTS_BUDGET_KIB / 2) * 1024;
    const within = theme({ 'fonts/a.woff2': woff2(half), 'fonts/b.woff2': woff2(half), 'fonts/OFL.txt': OFL });
    expect(themeFontProblems(within, within)).toEqual([]);
    const over = theme({
      'fonts/a.woff2': woff2(half),
      'fonts/b.woff2': woff2(half),
      'more/c.woff2': woff2(1024),
      'fonts/OFL.txt': OFL,
      'more/OFL.txt': OFL,
    });
    expect(themeFontProblems(over, over)).toEqual([expect.stringContaining(`151.0 KiB of fonts; ${THEME_FONTS_BUDGET_KIB} KiB at most`)]);
  });

  it('refuses an @font-face without font-display: swap, in a stylesheet or a template', () => {
    const css = theme({ 'tokens.css': FACE.replace('font-display: swap;', 'font-display: block;') });
    expect(themeFontProblems(css, css)).toEqual([expect.stringContaining('tokens.css\n    declares an @font-face without `font-display: swap`')]);
    const astro = theme({ 'Header.astro': `<header />\n<style>\n${FACE.replace('  font-display: swap;\n', '')}</style>\n` });
    expect(themeFontProblems(astro, astro)).toEqual([expect.stringContaining('Header.astro\n    declares an @font-face')]);
  });

  it('refuses anything loaded from another domain', () => {
    const dir = theme({
      'tokens.css': [
        "@import url('https://fonts.googleapis.com/css2?family=Example');",
        '@font-face { font-family: X; font-display: swap; src: url(//fonts.gstatic.com/x.woff2); }',
        "/* url('https://commented.example/out.woff2') is not a load */",
        ".hero { background: url('data:image/svg+xml,%3Csvg/%3E'); }",
        '',
      ].join('\n'),
      'Layout.astro': '<link rel="stylesheet" href="https://use.typekit.net/abc.css" />\n<a href="https://instagram.com/shop">Instagram</a>\n',
    });
    const problems = themeFontProblems(dir, dir);
    expect(problems).toHaveLength(3);
    expect(problems.join('\n')).toContain('imports');
    expect(problems.join('\n')).toContain('//fonts.gstatic.com/x.woff2');
    expect(problems.join('\n')).toContain('links https://use.typekit.net/abc.css');
    expect(problems.join('\n')).not.toContain('instagram');
    expect(problems.join('\n')).not.toContain('commented');
  });
});
