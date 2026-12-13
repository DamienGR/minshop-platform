import { expect, test } from './fixtures.mjs';
import { FIXTURE, REMOTE, settle } from './pages.mjs';
import { resolveTheme } from '../../scripts/themes.mjs';

/**
 * A product's photos opened large (ticket #320): `<ProductGallery lightbox>`
 * renders the pages' dialog (ticket #205) over the product page. Only a
 * browser runs the script, moves the focus and closes on Escape.
 *
 * `atelier` is the theme that asks for it; the others keep their gallery as it
 * was (test/storefront/productDetail.test.ts holds them to that). The product
 * is serve.mjs's, so these run on the fixture store only.
 */

test.skip(REMOTE, 'la fiche aux photos est celle du jeu d’essai');
test.skip(resolveTheme().id !== 'atelier', 'seul atelier agrandit les photos de la fiche');

const productPath = () => `/products/${FIXTURE.gallery.slug}`;

test('un clic sur la photo de la fiche l’ouvre en grand, avec les autres, et le clavier y circule', async ({ page }) => {
  await page.goto(productPath());
  await settle(page);
  const links = page.locator('[data-hero-track] a[data-lightbox]');
  const count = await links.count();
  expect(count).toBeGreaterThan(1);
  const dialog = page.locator('[data-page-lightbox]');
  const image = dialog.locator('[data-lightbox-image]');
  const position = dialog.locator('[data-lightbox-position]');
  await expect(dialog).toBeHidden();

  const first = links.first();
  const alt = await first.locator('img').getAttribute('alt');
  const href = await first.getAttribute('href');
  await first.click();
  await expect(dialog).toBeVisible();
  await expect(image).toHaveAttribute('src', new RegExp(`${href?.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`));
  await expect(image).toHaveAttribute('alt', alt ?? '');
  await expect(position).toHaveText(`Photo 1 sur ${count}`);
  expect(await dialog.evaluate((node) => node.contains(document.activeElement))).toBe(true);

  await page.keyboard.press('ArrowRight');
  await expect(position).toHaveText(`Photo 2 sur ${count}`);
  await expect(image).toHaveAttribute('src', new RegExp(`${(await links.nth(1).getAttribute('href'))?.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`));

  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(first).toBeFocused();
});

test('les vignettes changent encore de photo sans ouvrir la photo en grand', async ({ page }) => {
  await page.goto(productPath());
  await settle(page);
  const thumbs = page.locator('[data-product-hero] a[href^="#pi-"]');
  await thumbs.nth(1).click();
  await expect(page.locator('[data-page-lightbox]')).toBeHidden();
  await expect(thumbs.nth(1)).toHaveAttribute('aria-current', 'true');
  // The veil of the cross-fade lands beside the links, never inside one.
  await expect(page.locator('[data-hero-track] a[data-lightbox] [data-hero-veil]')).toHaveCount(0);
});

test.describe('sans JavaScript', () => {
  test.use({ javaScriptEnabled: false });

  test('un clic sur la photo de la fiche ouvre la photo', async ({ page }) => {
    await page.goto(productPath());
    // The page's entrance (`reveal`) must be over: a click Playwright starts
    // during it, without a script, waits for a stable box that never comes.
    await settle(page);
    const first = page.locator('[data-hero-track] a[data-lightbox]').first();
    const href = await first.getAttribute('href');
    await first.click();
    await expect(page).toHaveURL(new RegExp(`${href?.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`));
  });
});
