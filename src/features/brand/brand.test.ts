import { describe, expect, it } from 'vitest';
import header from './email-icon-64.png?inline';
import mention from './email-icon-32.png?inline';
import app180 from './app-icon-180.png?inline';
import app192 from './app-icon-192.png?inline';
import app512 from './app-icon-512.png?inline';
import logoSvg from './logo.svg?raw';
import faviconSvg from './favicon.svg?raw';
import { ADMIN_LOGO } from './assets.ts';
import { EMAIL_ICONS, POWERED_BY_URL, emailIconUrl } from './brand.ts';
import { brandImage } from './images.ts';

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

const payload = (dataUrl: string): string => dataUrl.slice(dataUrl.indexOf(',') + 1);

const decode = (dataUrl: string): Uint8Array => Uint8Array.from(atob(payload(dataUrl)), (c) => c.charCodeAt(0));

const encode = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes));

/** A PNG's size and colour type, read off its IHDR chunk. */
function png(bytes: Uint8Array): { width: number; height: number; colorType: number } {
  expect([...bytes.subarray(0, 8)]).toEqual(PNG_SIGNATURE);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  expect(String.fromCharCode(...bytes.subarray(12, 16))).toBe('IHDR');
  return { width: view.getUint32(16), height: view.getUint32(20), colorType: bytes[25] };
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
    const sources = { header, mention };
    for (const [icon, { file, size }] of Object.entries(EMAIL_ICONS)) {
      const bytes = brandImage(file);
      expect(bytes, file).not.toBeNull();
      expect(encode(bytes!), file).toBe(payload(sources[icon as keyof typeof sources]));
      const { width, height } = png(bytes!);
      expect([width, height], file).toEqual([size * 2, size * 2]);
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
  it('draws the footer’s logo at the proportions of its file', () => {
    const viewBox = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(logoSvg);
    expect(viewBox).not.toBeNull();
    expect([ADMIN_LOGO.width, ADMIN_LOGO.height]).toEqual([Number(viewBox![1]), Number(viewBox![2])]);
  });

  it('ships the kit’s drawings without the provenance manifest, which the Worker would carry', () => {
    for (const [name, svg] of [['logo.svg', logoSvg], ['favicon.svg', faviconSvg]]) {
      expect(svg, name).not.toMatch(/<metadata|c2pa/);
    }
  });

  it('installs the full square at the three sizes a phone asks for, with no transparency', () => {
    for (const [size, dataUrl] of [[180, app180], [192, app192], [512, app512]] as const) {
      const { width, height, colorType } = png(decode(dataUrl));
      expect([width, height]).toEqual([size, size]);
      // 2 = truecolour without alpha: a home screen that rounds the corners
      // finds no hole in them.
      expect(colorType, `app-icon-${size}.png`).toBe(2);
    }
  });
});
