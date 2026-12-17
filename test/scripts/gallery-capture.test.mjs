/**
 * The gallery's captures (ticket #324), the pure half: the theme sheets the
 * library ships, the views, the size a capture is written at, and the
 * manifest. capture.mjs itself runs by hand, never here.
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { discoverThemeIds, THEMES_DIR } from '../../scripts/themes.mjs';
import { judgeSet } from '../../scripts/gallery/set.mjs';
import { serveArgs } from '../../scripts/gallery/capture.mjs';
import {
  BRAND_PAGE,
  DEVICES,
  GALLERY_SHEET,
  VIEWS,
  THUMB_WIDTH,
  WEBP_MAX,
  captureTargets,
  fitThumb,
  fitWebp,
  judgeSheet,
  manifestEntry,
  mergeManifest,
  thumbFile,
  viewFile,
} from '../../scripts/gallery/sheet.mjs';

const ROOT = new URL('../../', import.meta.url).pathname;

const SHEET = { name: 'Marché', category: 5, ambiance: 'Dense et net', description: 'Pour l’épicerie.', set: 'epicerie' };

const SET = judgeSet({
  category: 5,
  generator: 'Outil d’essai',
  shop: { name: 'Maison Vernet' },
  featured: 'miel-chataignier',
  categories: [{ slug: 'confitures' }, { slug: 'miels' }],
  pages: [{ slug: BRAND_PAGE, title: 'La marque', text: 'Depuis 1987.' }],
}).set;

describe('the library’s theme sheets', () => {
  const sheets = discoverThemeIds(ROOT)
    .map((theme) => [theme, join(ROOT, THEMES_DIR, theme, GALLERY_SHEET)])
    .filter(([, file]) => existsSync(file));

  it('covers the five themes the core ships', () => {
    expect(sheets.map(([theme]) => theme)).toEqual(
      expect.arrayContaining(['atelier', 'cave', 'default', 'market', 'studio']),
    );
  });

  it.each(sheets)('%s has a sheet the gallery accepts', (_theme, file) => {
    const { issues } = judgeSheet(JSON.parse(readFileSync(file, 'utf8')));
    expect(issues).toEqual([]);
  });
});

describe('a theme’s sheet (ticket #324)', () => {
  it('names every missing field', () => {
    const { sheet, issues } = judgeSheet({ category: 0, description: 'x'.repeat(201), set: '../jeux' });
    expect(sheet).toBeNull();
    expect(issues.map((issue) => issue.at)).toEqual(['name', 'category', 'ambiance', 'description', 'set']);
  });

  it('keeps a valid one, trimmed', () => {
    expect(judgeSheet({ ...SHEET, name: ' Marché ' }).sheet).toEqual(SHEET);
  });
});

describe('the views', () => {
  it('takes its pages from the set', () => {
    const { targets, issues } = captureTargets(SET, SHEET);
    expect(issues).toEqual([]);
    expect(VIEWS.map((view) => view.path(targets))).toEqual([
      '/',
      '/',
      '/categories/confitures',
      '/products/miel-chataignier',
      '/pages/la-marque',
      '/products/miel-chataignier',
    ]);
  });

  it('refuses a set it cannot photograph whole, or of another category', () => {
    const bare = { ...SET, category: 2, featured: null, categories: [], pages: [{ slug: BRAND_PAGE, published: false }] };
    const { targets, issues } = captureTargets(bare, SHEET);
    expect(targets).toBeNull();
    expect(issues).toHaveLength(4);
  });

  it('names each file after its view and the viewport’s width', () => {
    expect(DEVICES.flatMap((device) => VIEWS.map((view) => viewFile('market', view, device)))).toEqual([
      'market/accueil-1440.webp',
      'market/accueil-complet-1440.webp',
      'market/categorie-1440.webp',
      'market/produit-1440.webp',
      'market/marque-1440.webp',
      'market/panier-1440.webp',
      'market/accueil-390.webp',
      'market/accueil-complet-390.webp',
      'market/categorie-390.webp',
      'market/produit-390.webp',
      'market/marque-390.webp',
      'market/panier-390.webp',
    ]);
  });

  it('scales a page longer than WebP allows down whole, and nothing else', () => {
    expect(fitWebp(2880, 1800)).toEqual({ width: 2880, height: 1800 });
    expect(fitWebp(780, 40000)).toEqual({ width: Math.round(780 * (WEBP_MAX / 40000)), height: WEBP_MAX });
  });

  it('writes each view’s thumbnail beside it, at most THUMB_WIDTH wide', () => {
    expect(thumbFile('market', VIEWS[0], DEVICES[1])).toBe('market/accueil-390-vignette.webp');
    expect(fitThumb(2880, 1800)).toEqual({ width: THUMB_WIDTH, height: 450 });
    expect(fitThumb(780, 3182)).toEqual({ width: THUMB_WIDTH, height: Math.round(3182 * (THUMB_WIDTH / 780)) });
    expect(fitThumb(600, 400)).toEqual({ width: 600, height: 400 });
  });
});

describe('the served shop', () => {
  it('sells alcohol only for a set that declares it (ADR 0039)', () => {
    const plain = serveArgs({ state: '/tmp/etat', port: 8790 });
    expect(plain).toEqual(['dev', '--config', 'dist/server/wrangler.json', '--persist-to', '/tmp/etat', '--port', '8790', '--ip', '127.0.0.1']);
    // The var `legal.alcohol` takes under a store.config.ts that says nothing (src/config.ts).
    expect(serveArgs({ state: '/tmp/etat', port: 8790, alcohol: true })).toEqual([...plain, '--var', 'ALCOHOL:on']);
    expect(readFileSync(join(ROOT, 'src/config.ts'), 'utf8')).toContain("alcohol: env.ALCOHOL === 'on'");
  });
});

describe('the manifest', () => {
  const thumb = { file: 'x/t.webp', width: 5, height: 10 };
  const shot = (view, device) => ({ view, device, file: `x/${view}-${device}.webp`, width: 10, height: 20, thumb });

  it('describes a theme, its category and each view', () => {
    const entry = manifestEntry('market', SHEET, [shot('accueil', 'bureau')], '0.19.0');
    expect(entry).toEqual({
      id: 'market',
      core: '0.19.0',
      name: 'Marché',
      category: 5,
      categoryName: 'Épicerie fine et terroir',
      ambiance: 'Dense et net',
      description: 'Pour l’épicerie.',
      views: [{ view: 'accueil', label: 'Accueil', device: 'bureau', file: 'x/accueil-bureau.webp', width: 10, height: 20, thumb }],
    });
  });

  it('replaces the themes a run photographed and keeps the others, in category order', () => {
    const atelier = { id: 'atelier', name: 'Atelier', category: 1, core: '0.18.0', views: [] };
    const oldMarket = { id: 'market', name: 'Marché', category: 5, core: '0.18.0', views: [] };
    const studio = { id: 'studio', name: 'Studio', category: 2, core: '0.18.0', views: [] };
    const market = manifestEntry('market', SHEET, [], '0.19.0');
    const manifest = mergeManifest({ themes: [oldMarket, atelier, studio] }, [market], '0.19.0');
    expect(manifest.core).toBe('0.19.0');
    expect(manifest.themes.map((theme) => [theme.id, theme.core])).toEqual([
      ['atelier', '0.18.0'],
      ['studio', '0.18.0'],
      ['market', '0.19.0'],
    ]);
  });
});
