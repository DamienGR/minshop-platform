import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { EMAIL_ICONS, POWERED_BY_URL, emailIconUrl } from './brand.ts';
import { brandImage } from './images.ts';

const file = (name: string): Buffer => readFileSync(fileURLToPath(new URL(`./${name}`, import.meta.url)));

/** A PNG's signature, size and colour type, read off its IHDR chunk. */
function png(bytes: Uint8Array): { width: number; height: number; colorType: number } {
  const view = Buffer.from(bytes);
  expect(view.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  expect(view.subarray(12, 16).toString('latin1')).toBe('IHDR');
  return { width: view.readUInt32BE(16), height: view.readUInt32BE(20), colorType: view[25] };
}

describe('the e-mails’ SolistaShop images', () => {
  it('lives at a fixed, absolute address on the shop’s own domain', () => {
    expect(emailIconUrl('https://boutique.test', 'header')).toBe('https://boutique.test/brand/icon-64.png');
    expect(emailIconUrl('https://boutique.test/', 'mention')).toBe('https://boutique.test/brand/icon-32.png');
    // The outbox passes an origin; a page passes its own address: same domain.
    expect(emailIconUrl('https://boutique.test/pay/abc?x=1', 'mention')).toBe('https://boutique.test/brand/icon-32.png');
  });

  it('has no address where the origin gives none, and the text stands alone', () => {
    for (const origin of ['', '/', 'boutique.test', 'javascript:alert(1)', 'mailto:a@b.fr', 'file:///etc']) {
      expect(emailIconUrl(origin, 'header'), origin).toBeNull();
    }
  });

  it('serves each image as the PNG beside this module, at twice the size it is drawn', () => {
    const sources = { header: 'email-icon-64.png', mention: 'email-icon-32.png' } as const;
    for (const [icon, { file: name, size }] of Object.entries(EMAIL_ICONS)) {
      const bytes = brandImage(name);
      expect(bytes, name).not.toBeNull();
      expect(Buffer.from(bytes!)).toEqual(file(sources[icon as keyof typeof sources]));
      const { width, height } = png(bytes!);
      expect([width, height], name).toEqual([size * 2, size * 2]);
    }
  });

  it('serves no other name, whatever it is shaped like', () => {
    for (const name of ['', 'icon-16.png', 'email-icon-64.png', '../package.json', '..%2fpackage.json', '__proto__', 'constructor', 'toString']) {
      expect(brandImage(name), name).toBeNull();
    }
  });

  it('links the mention to the product’s page', () => {
    expect(POWERED_BY_URL).toBe('https://studiomaestro.fr/solistashop');
  });
});

describe('the admin’s SolistaShop icons', () => {
  it('installs the full square at the three sizes a phone asks for, with no transparency', () => {
    for (const size of [180, 192, 512]) {
      const { width, height, colorType } = png(file(`app-icon-${size}.png`));
      expect([width, height]).toEqual([size, size]);
      // 2 = truecolour without alpha: a home screen that rounds the corners
      // finds no hole in them.
      expect(colorType, `app-icon-${size}.png`).toBe(2);
    }
  });
});
