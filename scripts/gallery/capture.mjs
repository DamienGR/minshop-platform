#!/usr/bin/env node
/**
 * The gallery's captures (ticket #324): for each library theme, build the
 * Worker for it, serve it on an isolated database holding its category's
 * example set (#323), and photograph a fixed list of views on a desk and a
 * phone. Writes `<out>/<theme>/<view>-<width>.webp` and `<out>/manifest.json`,
 * which the gallery page (#325) reads.
 *
 *   npm run gallery:capture -- --all --sets ~/solistashop-jeux --out ~/solistashop-galerie
 *   npm run gallery:capture -- --theme atelier --sets ~/solistashop-jeux --out ~/solistashop-galerie
 *
 * Run by hand, on the machine the sets live on; never in `verify`. Not a gate
 * either: a pixel differs from one machine to the next, which is why the
 * browser gate refuses screenshots as a reference
 * (test/browser/design-signature.spec.mjs). It rebuilds `dist/` for each
 * theme, so the build left behind is the last theme's.
 */
import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { THEMES_DIR, discoverThemeIds, isValidThemeId } from '../themes.mjs';
import { ALCOHOL_BANNER_DEFAULT } from '../../src/features/legal/alcohol.ts';
import { SetError, builtBucket, loadSet, readSet } from './load-set.mjs';
import {
  DEVICES,
  GALLERY_SHEET,
  MANIFEST_FILE,
  SCALE,
  VIEWS,
  captureTargets,
  fitThumb,
  fitWebp,
  judgeSheet,
  manifestEntry,
  mergeManifest,
  thumbFile,
  viewFile,
} from './sheet.mjs';

/** The browser's clock for every capture: a date no content depends on. */
const FROZEN_TIME = new Date('2026-06-15T10:00:00+02:00');
const WEBP_QUALITY = 0.86;
const READY_TIMEOUT_MS = 120_000;
const bin = (name) => resolve('node_modules/.bin', name);
/** Where the built Worker's static files are served from (its `assets`). */
const BUILT_ASSETS = 'dist/client';

class CaptureError extends Error {
  constructor(message, code, details = []) {
    super(message);
    this.code = code;
    this.details = details;
  }
}

/** A theme's sheet, judged; null when the theme has none (not in the library). */
export function readSheet(theme, root = process.cwd()) {
  const file = join(root, THEMES_DIR, theme, GALLERY_SHEET);
  if (!existsSync(file)) return null;
  let doc;
  try {
    doc = JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    throw new CaptureError(`${file} n’est pas du JSON : ${error.message}`, 3);
  }
  const { sheet, issues } = judgeSheet(doc);
  if (!sheet) throw new CaptureError(`${file} est refusé.`, 3, issues.map((i) => `${i.at} : ${i.message}`));
  return sheet;
}

/** Every theme's sheet and set, judged before the first build: a refusal
 *  found after ten minutes of builds is ten minutes lost. */
function planRun(themes, setsDir) {
  const problems = [];
  const runs = [];
  for (const theme of themes) {
    try {
      const sheet = readSheet(theme);
      if (!sheet) {
        problems.push(`${theme} : pas de ${GALLERY_SHEET} dans ${THEMES_DIR}/${theme}/ (le thème n’est pas dans la librairie).`);
        continue;
      }
      const setDir = join(setsDir, sheet.set);
      const set = readSet(setDir);
      const { targets, issues } = captureTargets(set, sheet);
      const banner = set.alcohol ? join(setDir, set.alcohol.banner) : null;
      if (banner && !existsSync(banner)) {
        issues.push(`le bandeau officiel ${set.alcohol.banner} n’est pas dans le jeu (ADR 0039).`);
      }
      if (!targets || issues.length > 0) problems.push(...issues.map((issue) => `${theme} (jeu ${sheet.set}) : ${issue}`));
      else runs.push({ theme, sheet, setDir, targets, banner });
    } catch (error) {
      if (!(error instanceof SetError || error instanceof CaptureError)) throw error;
      problems.push(`${theme} : ${error.message}`, ...error.details.map((detail) => `${theme} :   ${detail}`));
    }
  }
  if (problems.length > 0) throw new CaptureError('rien n’est capturé : la librairie a des fiches ou des jeux refusés.', 3, problems);
  return runs;
}

function build(theme) {
  const result = spawnSync(bin('astro'), ['build'], { env: { ...process.env, THEME: theme }, stdio: ['ignore', 'ignore', 'inherit'] });
  if (result.status !== 0) throw new CaptureError(`la construction du thème ${theme} a échoué.`, 5);
}

function freePort() {
  return new Promise((resolvePort, reject) => {
    const server = createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolvePort(port));
    });
  });
}

/**
 * `wrangler dev`'s arguments for the built Worker on `state`. A set that sells
 * alcohol switches the shop's `legal.alcohol` on through the `ALCOHOL` var,
 * the default a store.config.ts that says nothing takes (ADR 0039): the age
 * box, the health message and the banner are captured as a real cave shows
 * them.
 */
export function serveArgs({ state, port, alcohol = false }) {
  const args = ['dev', '--config', 'dist/server/wrangler.json', '--persist-to', state, '--port', String(port), '--ip', '127.0.0.1'];
  if (alcohol) args.push('--var', 'ALCOHOL:on');
  return args;
}
/** The built Worker on `state`, until `stop()`. */
async function serve(state, { alcohol = false } = {}) {
  const port = await freePort();
  const child = spawn(
    bin('wrangler'),
    serveArgs({ state, port, alcohol }),
    // Its own process group, so that stopping it stops workerd with it.
    { detached: true, stdio: ['ignore', 'ignore', 'pipe'] },
  );
  let stderr = '';
  child.stderr.on('data', (chunk) => {
    stderr = (stderr + chunk).slice(-4000);
  });
  const stop = () => {
    try {
      process.kill(-child.pid, 'SIGTERM');
    } catch {
      // Already gone.
    }
  };
  const base = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + READY_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) break;
    try {
      const response = await fetch(`${base}/`, { redirect: 'manual' });
      if (response.status < 500) return { base, stop };
    } catch {
      // Not listening yet.
    }
    await new Promise((wake) => setTimeout(wake, 500));
  }
  stop();
  throw new CaptureError('le Worker construit ne répond pas.', 5, stderr.trim().split('\n').slice(-8));
}

/**
 * Load a set under the theme being captured. The catalogue judges a set's
 * `field.` columns against the theme's technical sheet, and resolveTheme()
 * reads THEME, which only the build's child had: this process fell back on
 * theme.config.json, and Atelier's set was refused (« field.matieres »).
 */
function loadSetAs(theme, options) {
  const previous = process.env.THEME;
  process.env.THEME = theme;
  try {
    return loadSet(options);
  } finally {
    if (previous === undefined) delete process.env.THEME;
    else process.env.THEME = previous;
  }
}

/** Images loaded (the lazy ones too, for a whole page) and fonts ready. */
async function settle(page) {
  await page.evaluate(async () => {
    for (const image of document.images) image.loading = 'eager';
    await document.fonts.ready;
    await Promise.all(
      [...document.images].map((image) =>
        image.complete
          ? null
          : new Promise((done) => {
              image.addEventListener('load', done, { once: true });
              image.addEventListener('error', done, { once: true });
            }),
      ),
    );
    // Loaded is not painted: an image below the fold with decoding="async" is
    // complete, yet a full-page shot drew it blank (Papier's home, the third
    // row on). decode() resolves once the bitmap is ready to paint.
    await Promise.all([...document.images].map((image) => image.decode().catch(() => null)));
  });
  await page.waitForLoadState('networkidle');
}

/** Add the product to the cart: the shell's drawer opens on it. */
async function openCart(page) {
  await page.locator('form[action="/api/cart"] button[type="submit"]:not([data-fullpage])').first().click();
  await page.locator('[data-cart-panel]:not(.translate-x-full)').waitFor({ state: 'visible', timeout: 15_000 });
  await page.locator('[data-cart-body] [data-cart-count]').waitFor({ state: 'attached', timeout: 15_000 });
}

/**
 * PNG → WebP in the browser itself: Playwright writes PNG or JPEG, and a
 * canvas encodes WebP without a new dependency. The page is served from one
 * routed origin, so the canvas is never tainted.
 */
async function webpConverter(browser) {
  const context = await browser.newContext();
  const page = await context.newPage();
  let current = null;
  await page.route('http://capture.invalid/**', (route) =>
    new URL(route.request().url()).pathname === '/shot.png'
      ? route.fulfill({ body: current, contentType: 'image/png' })
      : route.fulfill({ body: '<!doctype html><title>webp</title>', contentType: 'text/html' }),
  );
  await page.goto('http://capture.invalid/');
  return {
    /** The PNG as a WebP of the size `fit` gives its own (IHDR) size. */
    async convert(png, fit) {
      current = png;
      const size = fit(png.readUInt32BE(16), png.readUInt32BE(20));
      const url = await page.evaluate(
        async ({ width, height, quality, stamp }) => {
          const image = new Image();
          image.src = `/shot.png?${stamp}`;
          await image.decode();
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const context = canvas.getContext('2d');
          context.imageSmoothingQuality = 'high';
          context.drawImage(image, 0, 0, width, height);
          return canvas.toDataURL('image/webp', quality);
        },
        { ...size, quality: WEBP_QUALITY, stamp: Date.now() },
      );
      if (!url.startsWith('data:image/webp;base64,')) throw new CaptureError('le navigateur n’encode pas le WebP.', 5);
      return { bytes: Buffer.from(url.slice(url.indexOf(',') + 1), 'base64'), ...size };
    },
    close: () => context.close(),
  };
}

async function photograph({ browser, converter, base, theme, targets, out, log }) {
  const shots = [];
  for (const device of DEVICES) {
    const context = await browser.newContext({
      viewport: { width: device.width, height: device.height },
      deviceScaleFactor: SCALE,
      isMobile: device.mobile,
      hasTouch: device.mobile,
      reducedMotion: 'reduce',
      colorScheme: 'light',
      locale: 'fr-FR',
      timezoneId: 'Europe/Paris',
    });
    await context.clock.setFixedTime(FROZEN_TIME);
    const page = await context.newPage();
    for (const view of VIEWS) {
      await page.goto(`${base}${view.path(targets)}`, { waitUntil: 'networkidle' });
      if (view.cart) await openCart(page);
      await settle(page);
      const png = await page.screenshot({ fullPage: Boolean(view.full), animations: 'disabled', caret: 'hide' });
      const full = await converter.convert(png, fitWebp);
      const thumb = await converter.convert(png, fitThumb);
      const file = viewFile(theme, view, device);
      const thumbName = thumbFile(theme, view, device);
      mkdirSync(dirname(join(out, file)), { recursive: true });
      writeFileSync(join(out, file), full.bytes);
      writeFileSync(join(out, thumbName), thumb.bytes);
      shots.push({
        view: view.id,
        device: device.id,
        file,
        width: full.width,
        height: full.height,
        thumb: { file: thumbName, width: thumb.width, height: thumb.height },
      });
      log(`  ${file} (${full.width} × ${full.height})`);
    }
    await context.close();
  }
  return shots;
}

/** Photograph the given themes; returns the manifest written. */
export async function capture({ themes, setsDir, out, skipBuild = false, log = () => {} }) {
  const runs = planRun(themes, resolve(setsDir));
  const core = JSON.parse(readFileSync('package.json', 'utf8')).version;
  const { chromium } = await import('@playwright/test');
  const browser = await chromium.launch();
  const entries = [];
  try {
    const converter = await webpConverter(browser);
    for (const run of runs) {
      log(`${run.theme} : ${run.sheet.name}, jeu ${run.sheet.set}`);
      if (!skipBuild) {
        log('  construction…');
        build(run.theme);
      }
      const state = mkdtempSync(join(tmpdir(), 'minshop-gallery-'));
      // The official banner, where the Worker serves it from: a file of the
      // shop's public/, which the build copies into its static files.
      const banner = run.banner ? join(BUILT_ASSETS, ALCOHOL_BANNER_DEFAULT) : null;
      try {
        log('  chargement du jeu…');
        loadSetAs(run.theme, { setDir: run.setDir, persistTo: state, bucket: builtBucket() });
        if (banner) {
          mkdirSync(dirname(banner), { recursive: true });
          copyFileSync(run.banner, banner);
        }
        const server = await serve(state, { alcohol: Boolean(banner) });
        try {
          const shots = await photograph({ browser, converter, base: server.base, theme: run.theme, targets: run.targets, out, log });
          entries.push(manifestEntry(run.theme, run.sheet, shots, core));
        } finally {
          server.stop();
        }
      } finally {
        rmSync(state, { recursive: true, force: true });
        if (banner) rmSync(banner, { force: true });
      }
    }
    await converter.close();
  } finally {
    await browser.close();
  }
  const manifestPath = join(out, MANIFEST_FILE);
  const previous = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, 'utf8')) : null;
  const manifest = mergeManifest(previous, entries, core);
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  return manifest;
}

const USAGE = `Usage : npm run gallery:capture -- (--theme <id> … | --all) --sets <dossier des jeux> --out <dossier des images> [--no-build]

Capture les vues de chaque thème de la librairie, au bureau et au téléphone,
sur le jeu d’exemple de sa catégorie (ticket #324). Voir docs/agents/gallery.md.
--no-build : un seul thème, et dist/ déjà construit pour lui.`;

async function main(argv) {
  const { values } = parseArgs({
    args: argv,
    options: {
      theme: { type: 'string', multiple: true },
      all: { type: 'boolean' },
      sets: { type: 'string' },
      out: { type: 'string' },
      'no-build': { type: 'boolean' },
      help: { type: 'boolean' },
    },
  });
  if (values.help) {
    console.log(USAGE);
    return 0;
  }
  const named = values.theme ?? [];
  if (!values.sets || !values.out || (named.length > 0) === Boolean(values.all) || named.some((id) => !isValidThemeId(id))) {
    console.error(USAGE);
    return 2;
  }
  const themes = values.all ? discoverThemeIds().filter((id) => existsSync(join(THEMES_DIR, id, GALLERY_SHEET))) : named;
  if (themes.length === 0 || (values['no-build'] && themes.length !== 1)) {
    console.error(themes.length === 0 ? 'gallery:capture : aucun thème n’a de fiche gallery.json.' : USAGE);
    return 2;
  }
  try {
    const out = resolve(values.out);
    const manifest = await capture({ themes, setsDir: values.sets, out, skipBuild: Boolean(values['no-build']), log: (line) => console.log(line) });
    console.log(`✓ ${themes.length} thème(s) capturé(s) ; ${manifest.themes.length} dans ${join(out, MANIFEST_FILE)}.`);
    return 0;
  } catch (error) {
    // A wrangler that failed is shopctl's external error: its message, code 5.
    if (!(error instanceof CaptureError || error instanceof SetError || error?.kind === 'external')) throw error;
    console.error(`gallery:capture : ${error.message}`);
    for (const detail of error.details ?? []) console.error(`  - ${detail}`);
    return error.kind === 'external' ? 5 : (error.code ?? 3);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  process.exitCode = await main(process.argv.slice(2));
}
