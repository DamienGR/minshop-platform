import { deflateSync, crc32 } from 'node:zlib';
import { expect, test } from './fixtures.mjs';
import { REMOTE } from './pages.mjs';
import { signIn } from './admin.mjs';
import { phoneJpeg, TELLTALES, containsText } from '../helpers/image-metadata.mjs';

/**
 * The admin's « Mobile » section on a phone (ADR 0037, ticket #290).
 *
 * The integration suite proves the routes: a product created inactive with its
 * variants, a photo joined to a variant, the stock never written back. Only a
 * browser runs what happens before a route is called — the canvas that
 * redraws each photo, the queue that sends them one at a time, the list kept
 * in local storage across a reload, the « Réessayer » of a photo whose
 * sending failed — so only a browser can say the photo that reaches the
 * library is a JPEG of at most 2048 px, upright, and without its position.
 *
 * Chromium only: Safari and the installed page are the device recette's
 * (docs/architecture/decisions/0037-gestion-au-telephone.md). The phone
 * project alone: the section is the phone's. The product and the photos
 * created are removed at the end.
 */

test.skip(REMOTE, 'crée un produit et des photos : ne tourne que sur le jeu d’essai');
test.skip(({ isMobile }) => !isMobile, 'la section se teste sur le téléphone');

/** A PNG of `width`×`height`, one colour: large in pixels, small in bytes. */
function solidPng(width, height) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bit depth
  header[9] = 2; // RGB
  const row = Buffer.alloc(1 + width * 3);
  for (let x = 0; x < width; x++) row.set([0x3a, 0x6b, 0x4f], 1 + x * 3);
  const raw = Buffer.concat(Array.from({ length: height }, () => row));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** A JPEG's width and height, from its frame header. */
function jpegSize(bytes) {
  let at = 2;
  while (at < bytes.length) {
    const marker = bytes[at + 1];
    const length = (bytes[at + 2] << 8) | bytes[at + 3];
    if (marker >= 0xc0 && marker <= 0xc3) {
      return { height: (bytes[at + 5] << 8) | bytes[at + 6], width: (bytes[at + 7] << 8) | bytes[at + 8] };
    }
    at += 2 + length;
  }
  return null;
}

const TRAY = 'minshop.mobile.tray.v1';

test('photographier, puis créer un produit à variantes, chaque variante avec sa photo', async ({ page }) => {
  await signIn(page);
  await page.goto('/admin/mobile');
  await expect(page.getByRole('heading', { name: 'Photos prises' })).toBeVisible();

  // The library button: two at once. A phone photo lying on its side
  // (orientation 6) that carries a GPS position, and a panorama too wide.
  await page.locator('[data-capture-input][multiple]').setInputFiles([
    { name: 'IMG_0001.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(phoneJpeg({ orientation: 6, gps: true })) },
    { name: 'panorama.png', mimeType: 'image/png', buffer: solidPng(3000, 1000) },
  ]);
  const items = page.locator('[data-capture-list] li');
  await expect(items).toHaveCount(2);
  await expect(items.filter({ hasText: 'Envoyée' })).toHaveCount(2, { timeout: 15_000 });

  // Kept on the phone: a reload, as iOS does when the camera hands back,
  // loses nothing that was sent.
  await page.reload();
  await expect(page.locator('[data-capture-list] li').filter({ hasText: 'Envoyée' })).toHaveCount(2);
  const tray = await page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? '[]'), TRAY);
  expect(tray).toHaveLength(2);

  // What reached the library: a JPEG, upright, at most 2048 px, and nothing
  // the camera wrote into it.
  const [portrait, panorama] = await Promise.all(
    tray.map(async (photo) => new Uint8Array(await (await page.request.get(photo.url)).body())),
  );
  for (const bytes of [portrait, panorama]) {
    expect([bytes[0], bytes[1]]).toEqual([0xff, 0xd8]);
    for (const telltale of TELLTALES) expect(containsText(bytes, telltale), telltale).toBe(false);
  }
  // The 16×8 photo turned upright by its orientation: 8 wide, 16 high.
  expect(jpegSize(portrait)).toEqual({ width: 8, height: 16 });
  expect(jpegSize(panorama)).toEqual({ width: 2048, height: 683 });

  // « Nouveau produit », with two variants, each with its photo.
  await page.getByRole('link', { name: /Nouveau produit/ }).click();
  await page.getByLabel('Nom', { exact: true }).fill('Bol photographié');
  await page.getByLabel(/^Prix/).first().fill('18,50');
  await page.getByLabel(/Ce produit a des variantes/).check();
  await expect(page.locator('[data-without-variants]')).toBeHidden();
  await page.getByLabel('Nom du groupe de variantes').fill('Couleur');
  const rows = page.locator('[data-variant-row]');
  await rows.nth(0).getByLabel('Libellé').fill('Vert');
  await rows.nth(0).getByLabel('Stock').fill('2');
  await rows.nth(0).getByLabel('Photo').selectOption({ label: 'Photo 1' });
  await rows.nth(1).getByLabel('Libellé').fill('Bleu');
  await rows.nth(1).getByLabel('Stock').fill('1');
  await rows.nth(1).getByLabel(/^Prix/).fill('20');
  await rows.nth(1).getByLabel('Photo').selectOption({ label: 'Photo 2' });
  await page.getByRole('button', { name: 'Ajouter une variante' }).click();
  await expect(rows).toHaveCount(4);
  await Promise.all([
    page.waitForURL(/\/admin\/mobile\/products\/prod_[0-9a-z]+\?created=1/),
    page.getByRole('button', { name: 'Créer le produit' }).click(),
  ]);
  const productId = /prod_[0-9a-z]+/.exec(page.url())[0];

  try {
    await expect(page.getByRole('status')).toContainText('Produit créé, hors vente');
    await expect(page.locator('#photos img')).toHaveCount(2);
    await expect(page.locator('#photos')).toContainText('Photo de « Vert »');
    await expect(page.locator('#photos')).toContainText('Photo de « Bleu »');
    // Given to the product, the photos leave the list kept on the phone.
    await expect.poll(() => page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? '[]').length, TRAY)).toBe(0);

    // « ajuster » a variant's stock, then « compter » the other's.
    const green = page.locator('[data-stock-card]').filter({ hasText: 'Vert' });
    await green.getByRole('button', { name: '+1' }).click();
    await expect(page.getByRole('status')).toContainText('Stock de « Bol photographié — Vert » : 3.');
    const blue = page.locator('[data-stock-card]').filter({ hasText: 'Bleu' });
    await blue.getByLabel('J’en ai').fill('4');
    await blue.getByRole('button', { name: 'Enregistrer le compte' }).click();
    await expect(page.locator('[data-stock-card]').filter({ hasText: 'Bleu' })).toContainText('En stock : 4');
  } finally {
    const origin = new URL(page.url()).origin;
    await page.request.post(`/api/admin/products/${productId}`, {
      headers: { origin },
      form: { _action: 'delete' },
      maxRedirects: 0,
    });
    for (const photo of tray) {
      await page.request.post(`/api/admin/media/${photo.id}`, { headers: { origin }, form: { _action: 'delete' }, maxRedirects: 0 });
    }
  }
});

test('une photo qui n’est pas partie reste à l’écran, et « Réessayer » l’envoie', async ({ page }) => {
  await signIn(page);
  await page.goto('/admin/mobile');
  let refused = 0;
  await page.route('**/api/admin/media', async (route) => {
    if (refused === 0) {
      refused++;
      await route.abort('internetdisconnected');
      return;
    }
    await route.continue();
  });
  await page.locator('[data-capture-input][multiple]').setInputFiles({
    name: 'IMG_0002.jpg',
    mimeType: 'image/jpeg',
    buffer: Buffer.from(phoneJpeg()),
  });
  const item = page.locator('[data-capture-list] li');
  await expect(item).toContainText('La photo n’est pas partie');
  await item.getByRole('button', { name: 'Réessayer' }).click();
  await expect(item).toContainText('Envoyée');
  const [photo] = await page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? '[]'), TRAY);
  await page.request.post(`/api/admin/media/${photo.id}`, {
    headers: { origin: new URL(page.url()).origin },
    form: { _action: 'delete' },
    maxRedirects: 0,
  });
});

test('une photo que le navigateur ne sait pas lire est refusée sur le téléphone', async ({ page }) => {
  await signIn(page);
  await page.goto('/admin/mobile');
  const sent = [];
  page.on('request', (request) => {
    if (new URL(request.url()).pathname === '/api/admin/media') sent.push(request.url());
  });
  // A HEIC as Chrome on Android receives it: a file it cannot decode.
  await page.locator('[data-capture-input][multiple]').setInputFiles({
    name: 'IMG_0003.HEIC',
    mimeType: 'image/heic',
    buffer: Buffer.from('\0\0\0\x18ftypheic\0\0\0\0mif1heic'),
  });
  const item = page.locator('[data-capture-list] li');
  await expect(item).toContainText('Ce navigateur ne sait pas lire cette photo');
  await expect(item.getByRole('button', { name: 'Réessayer' })).toHaveCount(0);
  expect(sent).toEqual([]);
});
