/**
 * What a theme's embedded fonts must be (ticket #321), held by `theme:check`.
 *
 * A theme may carry its fonts: `src/themes/<id>/fonts/*.woff2`, declared by
 * `@font-face` in its CSS and served by the shop from `/_astro/`. Nothing
 * else checks a font file: the build serves whatever it is given, and a
 * licence nobody kept, a 400 KiB family or a face that leaves the title blank
 * until it arrives all pass every other gate.
 *
 *   - woff2 only: the smallest format every browser the storefront supports
 *     reads, and the one `Layout.astro` preloads;
 *   - a licence beside the files: the SIL Open Font License, in an `OFL.txt`
 *     (or `OFL-<family>.txt` for a second family) of the same directory. The
 *     OFL lets a shop embed and redistribute a font, on condition the licence
 *     goes with it; a commercial licence is the shop's own contract, which no
 *     file here can prove;
 *   - a budget: 150 KiB of woff2 for the whole theme, about four faces of a
 *     latin subset. Past it, a font is no longer an ambience, it is the page's
 *     heaviest download;
 *   - `font-display: swap` in every `@font-face`: the text shows in the
 *     fallback face at once, never blank while the file loads;
 *   - nothing from another domain: no remote `url()` or `@import` in the
 *     theme's CSS, no `<link>` to another site in its templates. A font
 *     service sees every visitor of every page.
 *
 * Plain functions over a directory, so the suite can hold a scratch theme to
 * them (test/scripts/theme-fonts.test.mjs).
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join, relative } from 'node:path';

export const THEME_FONTS_BUDGET_KIB = 150;
const KIB = 1024;

const FONT_FORMATS = new Set(['.woff2', '.woff', '.ttf', '.otf', '.eot']);
const OFL_FILE = /^OFL(-[\w.-]+)?\.txt$/;
const OFL_TEXT = /SIL OPEN FONT LICENSE/i;

/** Every file under `dir`, recursively; a missing directory has none. */
function filesUnder(dir) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries.flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) return filesUnder(full);
    return entry.isFile() ? [full] : [];
  });
}

/** The CSS of a file: a stylesheet whole, a template's `<style>` blocks. */
function cssOf(file, source) {
  if (file.endsWith('.css')) return source;
  if (!file.endsWith('.astro')) return '';
  return [...source.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/g)].map((match) => match[1]).join('\n');
}

const stripCssComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '');

/** A URL that leaves the shop: another scheme's host, or protocol-relative. */
const REMOTE = /^\s*['"]?\s*(?:https?:)?\/\//i;

function cssProblems(file, css) {
  const problems = [];
  const clean = stripCssComments(css);
  for (const [, body] of clean.matchAll(/@font-face\s*\{([^}]*)\}/g)) {
    if (!/font-display\s*:\s*swap\b/.test(body)) {
      problems.push(`${file}\n    declares an @font-face without \`font-display: swap\`: the text would stay blank until the font arrives.`);
    }
  }
  const IMPORT = /@import\s+([^;]+);/g;
  for (const [, target] of clean.matchAll(IMPORT)) {
    if (REMOTE.test(target.replace(/^url\(/, ''))) {
      problems.push(`${file}\n    imports ${target.trim()} from another domain. Put the stylesheet in the theme.`);
    }
  }
  // An import's own url() is the import's problem, reported once above.
  for (const [, target] of clean.replace(IMPORT, '').matchAll(/url\(([^)]*)\)/g)) {
    if (REMOTE.test(target)) {
      problems.push(`${file}\n    loads ${target.trim()} from another domain. Put the file in the theme: the shop serves it.`);
    }
  }
  return problems;
}

function linkProblems(file, source) {
  if (!file.endsWith('.astro')) return [];
  const problems = [];
  for (const [tag] of source.matchAll(/<link\b[^>]*>/g)) {
    const href = tag.match(/\shref\s*=\s*(["'])(.*?)\1/);
    if (href && REMOTE.test(href[2])) {
      problems.push(`${file}\n    links ${href[2]} from another domain. A theme's fonts and stylesheets are its own files.`);
    }
  }
  return problems;
}

/**
 * Every problem with the fonts of one theme directory, one message each, the
 * file named first. `root` is what the messages are written relative to.
 */
export function themeFontProblems(themeDir, root = process.cwd()) {
  const problems = [];
  const files = filesUnder(themeDir);
  const name = (file) => relative(root, file);

  const fonts = files.filter((file) => FONT_FORMATS.has(extname(file).toLowerCase()));
  for (const font of fonts.filter((file) => extname(file).toLowerCase() !== '.woff2')) {
    problems.push(`${name(font)}\n    is not a woff2. Convert it: woff2 is the format every supported browser reads, at its smallest.`);
  }

  const woff2 = fonts.filter((file) => extname(file).toLowerCase() === '.woff2');
  const fontDirs = [...new Set(woff2.map((file) => join(file, '..')))];
  for (const dir of fontDirs) {
    const licences = filesUnder(dir).filter(
      (file) => join(file, '..') === dir && OFL_FILE.test(file.slice(dir.length + 1)),
    );
    const licensed = licences.some((file) => OFL_TEXT.test(readFileSync(file, 'utf8')));
    if (!licensed) {
      problems.push(
        `${name(dir)}/\n    holds a font without its licence. Keep the SIL Open Font License beside it, in OFL.txt\n` +
          `    (OFL-<family>.txt for a second family): the OFL lets a shop embed a font only with it.`,
      );
    }
  }

  const bytes = woff2.reduce((total, file) => total + statSync(file).size, 0);
  if (bytes > THEME_FONTS_BUDGET_KIB * KIB) {
    problems.push(
      `${name(themeDir)}/\n    carries ${(bytes / KIB).toFixed(1)} KiB of fonts; ${THEME_FONTS_BUDGET_KIB} KiB at most. Subset them (latin), or drop a face.`,
    );
  }

  for (const file of files.filter((path) => /\.(css|astro)$/.test(path))) {
    const source = readFileSync(file, 'utf8');
    problems.push(...cssProblems(name(file), cssOf(file, source)), ...linkProblems(name(file), source));
  }
  return problems;
}
