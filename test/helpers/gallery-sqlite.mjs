/**
 * An example set of the gallery (ticket #323), loaded against a real SQLite
 * engine: the repository's migrations, the set's catalogue through the
 * importer's own planner (catalog-sqlite.mjs), then the set's complement.
 * What the gate checks is the SQL the loader ships, as the catalogue's runner
 * does for the import.
 *
 * A child process for the same reason as catalog-sqlite.mjs: `node:sqlite`
 * wants `--experimental-sqlite` on the lower half of the certified Node line.
 *
 * Reads `{ setDir, queries }` on stdin, writes
 * `{ issues, statements, uploads, queries }` on stdout.
 */
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { readCatalogImage } from '../../shopctl/src/catalog/media.mjs';
import { judgeSet, planComplement, setTextReader, SET_FILE } from '../../scripts/gallery/set.mjs';
import { importOnce, migrate } from './catalog-sqlite.mjs';

export function loadSetScenario({ setDir, queries = {} }) {
  const root = resolve(setDir);
  const { set, issues } = judgeSet(JSON.parse(readFileSync(join(root, SET_FILE), 'utf8')));
  if (!set) return { issues };

  const db = new DatabaseSync(':memory:');
  migrate(db);
  const imported = importOnce(db, { csv: join(root, set.catalogue), currency: 'EUR', options: { createCategories: true } });
  if (imported.issues.length > 0 || imported.refusals.length > 0) {
    return { issues: [...imported.issues, ...imported.refusals] };
  }
  const complement = planComplement(set, {
    readImage: (path) => readCatalogImage(path, { root }),
    readText: setTextReader(root),
  });
  if (complement.issues.length > 0) return { issues: complement.issues };
  // Twice: a set loaded again over itself must neither fail nor duplicate.
  for (const statement of complement.statements) db.exec(statement);
  for (const statement of complement.statements) db.exec(statement);

  const results = {};
  for (const [name, query] of Object.entries(queries)) results[name] = db.prepare(query).all();
  db.close();
  return {
    issues: [],
    statements: complement.statements.length,
    uploads: complement.uploads.map((upload) => upload.key),
    catalogueUploads: imported.uploads,
    queries: results,
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const input = readFileSync(0, 'utf8');
  try {
    process.stdout.write(JSON.stringify(loadSetScenario(JSON.parse(input))));
  } catch (error) {
    process.stdout.write(JSON.stringify({ error: error.message, stack: error.stack }));
  }
}
