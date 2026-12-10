import { describe, expect, it } from 'vitest';
import { MOBILE_START_URL, webManifest } from './manifest';

describe('webManifest', () => {
  const icons = [
    { src: '/_astro/icon-192.abc.png', sizes: '192x192' },
    { src: '/_astro/icon-512.def.png', sizes: '512x512' },
  ];

  it('opens the section, in the admin’s scope, as an application', () => {
    const manifest = webManifest('Atelier Lune', icons);
    expect(manifest.start_url).toBe(MOBILE_START_URL);
    expect(manifest.start_url).toBe('/admin/mobile');
    // The login page is inside the scope: the installed page signs in itself.
    expect('/admin/login'.startsWith(manifest.scope)).toBe(true);
    expect(manifest.display).toBe('standalone');
  });

  it('says the shop’s name and nothing else about it', () => {
    const manifest = webManifest('  Atelier Lune ', icons);
    expect(manifest.name).toBe('Atelier Lune');
    expect(manifest.short_name).toBe('Atelier Lune');
    expect(Object.keys(manifest).sort()).toEqual(
      ['background_color', 'dir', 'display', 'icons', 'id', 'lang', 'name', 'orientation', 'scope', 'short_name', 'start_url', 'theme_color'].sort(),
    );
  });

  it('gives each PNG icon for both purposes', () => {
    const manifest = webManifest('Atelier Lune', icons);
    expect(manifest.icons).toEqual([
      { src: icons[0]!.src, sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: icons[0]!.src, sizes: '192x192', type: 'image/png', purpose: 'maskable' },
      { src: icons[1]!.src, sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: icons[1]!.src, sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ]);
  });
});
