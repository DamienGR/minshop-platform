#!/usr/bin/env node
/**
 * Load an example set (ticket #323) into an isolated local database: the
 * migrations, the catalogue through `shopctl catalog`'s own planner, then the
 * set's complement (set.mjs). The capture tool (#324) calls `loadSet()`; run
 * alone, it fills a state directory the built Worker can then serve:
 *
 *   npm run build
 *   node scripts/gallery/load-set.mjs --set ~/solistashop-jeux/epicerie --persist-to /tmp/jeu-epicerie
 *   npx wrangler dev --config dist/server/wrangler.json --persist-to /tmp/jeu-epicerie
 *
 * Never against `.wrangler/state`, the database `npm run dev` serves: a set is
 * a fictional shop, and loading one over a developer's data would mix the two.
 * A set lives outside this repository (docs/agents/gallery.md).
 */
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { wrangler } from '../../shopctl/src/cloudflare.mjs';
import { readCatalogueFile } from '../../shopctl/src/commands/catalog.mjs';
import { readCatalogImage } from '../../shopctl/src/catalog/media.mjs';
import { planImport } from '../../shopctl/src/catalog/plan.mjs';
import { D1_BINDING, applyStatements, putObject, readCatalogue } from '../../shopctl/src/catalog/store.mjs';
import { SET_FILE, judgeSet, planComplement, setTextReader } from './set.mjs';

/** A refusal the operator acts on: what is wrong, and where. */
export class SetError extends Error {
  constructor(message, details = []) {
    super(message);
    this.details = details;
  }
}

/** The images bucket of the BUILT Worker, which is the one that will serve
 *  the photos: the build renders its own config (test/browser/serve.mjs). */
export function builtBucket(cwd = process.cwd()) {
  const config = join(cwd, 'dist/server/wrangler.json');
  if (!existsSync(config)) {
    throw new SetError('aucune construction à servir : lancez `npm run build` d’abord (le chargeur vise le bucket du Worker construit).');
  }
  const bucket = JSON.parse(readFileSync(config, 'utf8')).r2_buckets?.find((b) => b.binding === 'BUCKET')?.bucket_name;
  if (!bucket) throw new SetError('le Worker construit n’a pas de bucket BUCKET.');
  return bucket;
}

/** Read and judge `set.json`; the set, or a SetError naming each problem. */
export function readSet(setDir) {
  const file = join(setDir, SET_FILE);
  if (!existsSync(file)) throw new SetError(`pas de ${SET_FILE} dans ${setDir}.`);
  let doc;
  try {
    doc = JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    throw new SetError(`${file} n’est pas du JSON : ${error.message}`);
  }
  const { set, issues } = judgeSet(doc);
  if (!set) throw new SetError(`${file} est refusé.`, issues.map((i) => `${i.at} : ${i.message}`));
  return set;
}

/**
 * Apply a set to the database in `persistTo`. Returns what was written, for
 * the caller to report. Throws a SetError before writing anything the set
 * itself refuses (the document, the catalogue's contract, the planner).
 */
export function loadSet({ setDir, persistTo, bucket, currency = 'EUR', cwd = process.cwd(), log = () => {} }) {
  const root = resolve(setDir);
  const set = readSet(root);

  const catalogueFile = join(root, set.catalogue);
  const catalogue = readCatalogueFile(catalogueFile, { currency, root: cwd });
  if (catalogue.issues.length > 0) {
    throw new SetError(
      `${set.catalogue} est refusé par le contrat du catalogue.`,
      catalogue.issues.map((i) => `ligne ${i.line} (${i.column}) : ${i.message}`),
    );
  }
  const complement = planComplement(set, {
    readImage: (path) => readCatalogImage(path, { root }),
    readText: setTextReader(root),
  });
  if (complement.issues.length > 0) {
    throw new SetError(`${SET_FILE} désigne des fichiers absents ou refusés.`, complement.issues.map((i) => `${i.at} : ${i.message}`));
  }

  log(`Migrations de la base (${persistTo})…`);
  // Every migration's table of results, on a fresh state: past the default buffer.
  wrangler(['d1', 'migrations', 'apply', D1_BINDING, '--local', '--persist-to', persistTo], { cwd, maxBuffer: 64 * 1024 * 1024 });

  const plan = planImport(catalogue.products, readCatalogue({ cwd, persistTo }), { currency, createCategories: true });
  if (plan.refusals.length > 0) {
    throw new SetError('le catalogue est refusé par l’import.', plan.refusals.map((r) => r.message ?? JSON.stringify(r)));
  }
  const uploads = new Map([...plan.uploads, ...complement.uploads].map((upload) => [upload.key, upload]));
  log(`Envoi de ${uploads.size} photo(s)…`);
  for (const upload of uploads.values()) putObject(upload, { cwd, bucket, persistTo });
  log(`Catalogue : ${catalogue.products.length} produit(s), ${plan.statements.length} instruction(s).`);
  applyStatements(plan.statements, { cwd, persistTo });
  log(`Complément : ${complement.statements.length} instruction(s).`);
  applyStatements(complement.statements, { cwd, persistTo });

  return { set, products: catalogue.products.length, photos: uploads.size };
}

const USAGE = `Usage : node scripts/gallery/load-set.mjs --set <dossier du jeu> --persist-to <dossier d’état> [--currency EUR]

Charge un jeu d’exemple de la galerie (ticket #323) dans une base locale isolée,
servie ensuite par le Worker construit. Voir docs/agents/gallery.md.`;

async function main(argv) {
  const { values } = parseArgs({
    args: argv,
    options: {
      set: { type: 'string' },
      'persist-to': { type: 'string' },
      currency: { type: 'string', default: 'EUR' },
      help: { type: 'boolean' },
    },
  });
  if (values.help) {
    console.log(USAGE);
    return 0;
  }
  if (!values.set || !values['persist-to']) {
    console.error(USAGE);
    return 2;
  }
  const persistTo = resolve(values['persist-to']);
  if (persistTo === resolve('.wrangler/state') || persistTo.startsWith(`${resolve('.wrangler')}/`)) {
    console.error('load-set : jamais dans .wrangler, la base de `npm run dev`. Donnez un dossier d’état à part.');
    return 3;
  }
  try {
    const loaded = loadSet({
      setDir: values.set,
      persistTo,
      bucket: builtBucket(),
      currency: values.currency,
      log: (line) => console.log(line),
    });
    console.log(`✓ jeu « ${loaded.set.shop.name} » chargé : ${loaded.products} produit(s), ${loaded.photos} photo(s).`);
    return 0;
  } catch (error) {
    // A wrangler that failed is shopctl's external error: its message, code 5.
    if (!(error instanceof SetError || error?.kind === 'external')) throw error;
    console.error(`load-set : ${error.message}`);
    for (const detail of error.details ?? []) console.error(`  - ${detail}`);
    return error.kind === 'external' ? 5 : 3;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  process.exitCode = await main(process.argv.slice(2));
}
