import { expect, test } from './fixtures.mjs';
import { settle } from './pages.mjs';
import { resolveTheme } from '../../scripts/themes.mjs';

/**
 * A theme's embedded fonts (ticket #321), as a browser gets them: from the
 * shop, never from a font service; the file the page preloads is the one its
 * stylesheet uses, so it is fetched once; and the face is in use once the
 * page has settled. theme:check holds the files (licence, budget, swap); only
 * a browser says what is fetched, from where, and what the title is set in.
 *
 * Runs under every theme: one in system faces must fetch no font at all from
 * elsewhere either. Against a deployed shop too, where the CDN serves the file.
 */

const theme = resolveTheme().id;

test('les polices viennent de la boutique, et celle qui est préchargée sert', async ({ page }) => {
  const fonts = [];
  page.on('request', (request) => {
    if (request.resourceType() === 'font') fonts.push(request.url());
  });
  await page.goto('/');
  await settle(page);

  const origin = new URL(page.url()).origin;
  for (const url of fonts) expect(new URL(url).origin, url).toBe(origin);

  const preloads = await page.locator('link[rel="preload"][as="font"]').evaluateAll((links) =>
    links.map((link) => ({ href: link.href, type: link.type, crossOrigin: link.crossOrigin })),
  );
  expect(preloads.length).toBeLessThanOrEqual(2);
  // The witness preloads its one face; a theme in system faces, none.
  if (theme === 'atelier') expect(preloads).toHaveLength(1);
  for (const { href, type, crossOrigin } of preloads) {
    expect(new URL(href).origin).toBe(origin);
    expect(type).toBe('font/woff2');
    // Without CORS mode the preload is not reused by the @font-face, and the
    // file is fetched twice.
    expect(crossOrigin).toBe('anonymous');
    const response = await page.request.get(href);
    expect(response.status()).toBe(200);
    expect(response.headers()['content-type']).toContain('font/woff2');
    expect(response.headers()['cache-control'] ?? '').toContain('immutable');
    // Fetched once: the stylesheet's url() is the preloaded address.
    expect(fonts.filter((url) => url === href)).toHaveLength(1);
  }
});

test('atelier écrit ses titres dans sa serif embarquée', async ({ page }) => {
  test.skip(theme !== 'atelier', 'seul atelier embarque une police');
  await page.goto('/');
  await settle(page);
  await page.evaluate(() => document.fonts.ready);
  const title = page.locator('h1').first();
  expect(await title.evaluate((node) => getComputedStyle(node).fontFamily)).toMatch(/^"?Crimson Pro"?,/);
  expect(await page.evaluate(() => document.fonts.check('400 16px "Crimson Pro"'))).toBe(true);
  const loaded = await page.evaluate(() =>
    [...document.fonts].filter((face) => face.family.replace(/"/g, '') === 'Crimson Pro').map((face) => face.status),
  );
  expect(loaded).toContain('loaded');
});
