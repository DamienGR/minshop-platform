import { expect, test } from './fixtures.mjs';
import { REMOTE } from './pages.mjs';
import { signIn } from './admin.mjs';

/**
 * A discount code's internal note, behind the « i » of Admin → Codes promo
 * (ticket #301).
 *
 * The integration gate proves the server half: the note saved, escaped in the
 * form and in the list, tied to its « i », absent from the shop. Only a
 * browser shows where the tooltip opens: under its « i », inside the page on a
 * phone's narrow card, and still under it once the table has scrolled
 * sideways — the box that scrolls it would cut a tooltip it contained.
 *
 * The code is created switched off, so that no shop page grows a promo field
 * while other specs look at it, and deleted at the end.
 */

test.skip(REMOTE, 'crée un code promo : ne tourne que sur le jeu d’essai');

const NOTE = 'Remis à Studio Lin pour la campagne de Noël.\n\nÀ couper fin janvier si moins de dix utilisations.';

/** Where the tooltip stands against its « i » and the window, in CSS pixels. */
async function placement(page, icon, tip) {
  const at = await icon.boundingBox();
  const box = await tip.boundingBox();
  return {
    below: Math.round(box.y - (at.y + at.height)),
    fromIcon: Math.round(box.x - at.x),
    left: box.x,
    right: box.x + box.width,
    width: page.viewportSize().width,
  };
}

test('la note interne s’ouvre sous l’icône « i » de son code, dans la page', async ({ page, isMobile }, testInfo) => {
  await signIn(page);
  const code = `NOTE-${testInfo.project.name.toUpperCase()}`;

  await page.goto('/admin/discounts/new');
  await page.locator('input[name="code"]').fill(code);
  await page.locator('textarea[name="note"]').fill(NOTE);
  await page.locator('input[name="value"]').fill('10');
  await page.locator('input[name="active"]').uncheck();
  await Promise.all([
    page.waitForURL(/\/admin\/discounts\?saved=1/),
    page.getByRole('button', { name: 'Créer le code' }).click(),
  ]);

  const row = page.locator(`[data-discount-row="${code}"]`);
  const icon = row.getByRole('button', { name: 'Note interne' });
  const tip = row.getByRole('tooltip');
  await expect(tip).toBeHidden();
  await expect(icon).toHaveAccessibleDescription(/Remis à Studio Lin/);

  if (isMobile) await icon.tap();
  else await icon.hover();
  await expect(tip).toBeVisible();
  // Its line breaks, as the merchant typed them.
  expect(await tip.innerText()).toBe(NOTE);
  let at = await placement(page, icon, tip);
  expect(at.below, 'the tooltip does not open under its « i »').toBeLessThanOrEqual(2);
  expect(at.below).toBeGreaterThanOrEqual(-2);
  expect(at.left, 'the tooltip leaves the page on the left').toBeGreaterThanOrEqual(0);
  expect(at.right, 'the tooltip leaves the page on the right').toBeLessThanOrEqual(at.width);
  if (!isMobile) expect(Math.abs(at.fromIcon), 'the tooltip does not start at its « i »').toBeLessThanOrEqual(2);

  if (!isMobile) {
    // The keyboard: the focus opens it, Escape closes it.
    await page.mouse.move(0, 0);
    await expect(tip).toBeHidden();
    await icon.focus();
    await expect(tip).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(tip).toBeHidden();

    // Narrower, the table scrolls sideways in its box: the tooltip follows its « i ».
    await page.setViewportSize({ width: 820, height: 900 });
    await page.reload();
    const scrolled = await page
      .locator('table.admin-table')
      .evaluate((table) => {
        table.parentElement.scrollLeft = 40;
        return table.parentElement.scrollLeft;
      });
    expect(scrolled, 'the table does not scroll at this width').toBe(40);
    const spot = await icon.boundingBox();
    await page.mouse.move(spot.x + spot.width / 2, spot.y + spot.height / 2);
    await expect(tip).toBeVisible();
    at = await placement(page, icon, tip);
    expect(Math.abs(at.fromIcon), 'the tooltip stayed where the unscrolled table had its « i »').toBeLessThanOrEqual(2);
    expect(at.below).toBeLessThanOrEqual(2);
  }

  // Never used, the code goes.
  page.once('dialog', (dialog) => dialog.accept());
  await Promise.all([
    page.waitForURL(/\/admin\/discounts\?deleted=1/),
    row.getByRole('button', { name: 'Supprimer' }).click(),
  ]);
  await expect(page.locator(`[data-discount-row="${code}"]`)).toHaveCount(0);
});
