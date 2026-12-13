/**
 * The technical-sheet fields of the shop's theme (ticket #309, ADR 0038), and
 * the judgement of every `field.<key>` cell of a catalogue — by the Worker's
 * own module.
 *
 * The fields are declared in `src/themes/<id>/productFields.ts`, and what a
 * value may hold (its length, no image in Markdown, how it is trimmed) is
 * decided by `src/features/productFields/fields.ts`, the code the admin form
 * runs. A child Node with type stripping imports both from the shop's tree,
 * like `shopctl admin` does for the password hash: wrap, never reimplement —
 * a second copy of the rule would end up accepting what the admin refuses.
 *
 * One child per file, only when the file has a `field.` column: a catalogue
 * without a sheet reads no TypeScript and needs no `node_modules`.
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { externalError } from '../errors.mjs';
import { capture } from '../process.mjs';
import { resolveTheme } from '../../../scripts/themes.mjs';

export const FIELDS_MODULE = 'src/features/productFields/fields.ts';

/** The prefix of a sheet column: `field.dimensions`. */
export const FIELD_COLUMN_PREFIX = 'field.';

/**
 * @param {string} root the shop's tree
 * @param {Array<{ key: string, value: string }>} cells every sheet cell of the file
 * @returns {{ theme: string, fields: Array<{ key: string, label: string, format: string, maxLength: number }>,
 *   judge: (field: { key: string }, raw: string) => ({ value: string } | { error: string }) }}
 */
export function themeProductFields(root, cells) {
  const theme = resolveTheme(root);
  const declaration = join(theme.dir, 'productFields.ts');
  const script = [
    "import { existsSync, readFileSync } from 'node:fs';",
    `import { judgeProductFieldValue, validProductFields } from ${JSON.stringify(pathToFileURL(join(root, FIELDS_MODULE)).href)};`,
    `const declared = ${existsSync(declaration)} ? (await import(${JSON.stringify(pathToFileURL(declaration).href)})).productFields : undefined;`,
    'const fields = validProductFields(declared);',
    "const cells = JSON.parse(readFileSync(0, 'utf8'));",
    'const results = cells.map(({ key, value }) => {',
    '  const field = fields.find((candidate) => candidate.key === key);',
    '  return field ? judgeProductFieldValue(field, value) : null;',
    '});',
    'process.stdout.write(JSON.stringify({ fields, results }));',
  ].join('\n');
  const result = capture(
    process.execPath,
    ['--experimental-strip-types', '--no-warnings', '--input-type=module', '--eval', script],
    { cwd: root, input: JSON.stringify(cells), allowFailure: true },
  );
  let read = null;
  try {
    read = JSON.parse(result.stdout);
  } catch {
    read = null;
  }
  if (result.status !== 0 || !Array.isArray(read?.fields) || !Array.isArray(read?.results)) {
    throw externalError(
      `la lecture de la fiche technique du thème « ${theme.id} » par ${FIELDS_MODULE} a échoué.`,
      result.stderr.trim().split('\n').find(Boolean) ?? 'Node 22.12 ou plus est requis (--experimental-strip-types), et `npm ci` dans la boutique.',
    );
  }
  const judged = new Map(cells.map((cell, index) => [`${cell.key}\u0000${cell.value}`, read.results[index]]));
  return {
    theme: theme.id,
    fields: read.fields,
    judge: (field, raw) =>
      judged.get(`${field.key}\u0000${raw}`) ?? { error: `la valeur de « ${field.key} » n'a pas été jugée.` },
  };
}
