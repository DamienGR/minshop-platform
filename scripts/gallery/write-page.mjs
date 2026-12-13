#!/usr/bin/env node
/**
 * Write the gallery page (ticket #325) from the captures (#324): a folder
 * holding `index.html` and its `images/`, to drop into the agency's static
 * site as it is. Rerun after each series of captures.
 *
 *   npm run gallery:page -- --captures ~/solistashop-galerie --out ~/site/themes \
 *     --choose 'https://exemple.fr/contact/?theme={theme}' [--template gabarit.html]
 *
 * `--template` is an HTML page of the site (its header, footer and style)
 * holding `<!-- galerie-themes -->` where the gallery goes; without one, the
 * page stands alone with its own style.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { MANIFEST_FILE, MANIFEST_VERSION } from './sheet.mjs';
import { DEFAULT_TITLE, galleryPage, judgeChooseUrl, pageImages } from './page.mjs';

const USAGE = `Usage : npm run gallery:page -- --captures <dossier des captures> --out <dossier à déposer> --choose <adresse avec {theme} ou {nom}>
       [--template <gabarit.html>] [--title <titre>] [--intro <phrase>]

Écrit la page catalogue des thèmes (ticket #325) et copie ses images.
Voir docs/agents/gallery.md.`;

class PageError extends Error {
  constructor(message, details = []) {
    super(message);
    this.details = details;
  }
}

/** Write the page and copy its images; returns what was written. */
export function writePage({ captures, out, choose, template = null, title = DEFAULT_TITLE, intro = null }) {
  const problem = judgeChooseUrl(choose);
  if (problem) throw new PageError(`--choose : ${problem}`);
  const manifestPath = join(captures, MANIFEST_FILE);
  if (!existsSync(manifestPath)) throw new PageError(`pas de ${MANIFEST_FILE} dans ${captures} : lancez d’abord npm run gallery:capture.`);
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  if (manifest.version !== MANIFEST_VERSION || !Array.isArray(manifest.themes) || manifest.themes.length === 0) {
    throw new PageError(`${manifestPath} n’est pas un manifeste de captures (version ${MANIFEST_VERSION}) ou ne tient aucun thème.`);
  }
  const images = pageImages(manifest);
  const missing = images.filter((file) => !existsSync(join(captures, file)));
  if (missing.length > 0) throw new PageError('des images du manifeste manquent : relancez les captures.', missing);

  let html;
  try {
    html = galleryPage(manifest, { choose, title, intro, template: template === null ? null : readFileSync(template, 'utf8') });
  } catch (error) {
    throw new PageError(error.message);
  }
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, 'index.html'), html);
  for (const file of images) {
    mkdirSync(dirname(join(out, 'images', file)), { recursive: true });
    copyFileSync(join(captures, file), join(out, 'images', file));
  }
  return { themes: manifest.themes.length, images: images.length };
}

async function main(argv) {
  const { values } = parseArgs({
    args: argv,
    options: {
      captures: { type: 'string' },
      out: { type: 'string' },
      choose: { type: 'string' },
      template: { type: 'string' },
      title: { type: 'string' },
      intro: { type: 'string' },
      help: { type: 'boolean' },
    },
  });
  if (values.help) {
    console.log(USAGE);
    return 0;
  }
  if (!values.captures || !values.out || !values.choose) {
    console.error(USAGE);
    return 2;
  }
  try {
    const out = resolve(values.out);
    const written = writePage({
      captures: resolve(values.captures),
      out,
      choose: values.choose,
      template: values.template ? resolve(values.template) : null,
      title: values.title ?? DEFAULT_TITLE,
      intro: values.intro ?? null,
    });
    console.log(`✓ ${join(out, 'index.html')} : ${written.themes} thème(s), ${written.images} image(s).`);
    return 0;
  } catch (error) {
    if (!(error instanceof PageError)) throw error;
    console.error(`gallery:page : ${error.message}`);
    for (const detail of error.details) console.error(`  - ${detail}`);
    return 3;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  process.exitCode = await main(process.argv.slice(2));
}
