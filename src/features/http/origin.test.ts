import { describe, expect, it } from 'vitest';
import { publicOrigin } from './origin';

describe('publicOrigin', () => {
  it('uses the request origin when a fresh deployment has no canonical origin', () => {
    expect(publicOrigin('https://new-store.example.workers.dev', undefined)).toBe(
      'https://new-store.example.workers.dev',
    );
  });

  it('uses and normalizes the configured HTTPS origin', () => {
    expect(publicOrigin('https://alternate.example', ' https://demo.minshop.dev/ ')).toBe(
      'https://demo.minshop.dev',
    );
  });

  // Ticket #273: a domain that also answers on http published an http copy of
  // itself as canonical, in the sitemap and in robots.txt.
  it('keeps the configured origin for a request that came over http', () => {
    expect(publicOrigin('http://www.boutique.example', 'https://www.boutique.example')).toBe(
      'https://www.boutique.example',
    );
  });

  it('names the request origin in https when none is configured', () => {
    expect(publicOrigin('http://www.boutique.example', undefined)).toBe('https://www.boutique.example');
    expect(publicOrigin('http://www.boutique.example:8080', undefined)).toBe(
      'https://www.boutique.example:8080',
    );
  });

  it('reads an empty value, as every render without a domain writes it, as none configured', () => {
    expect(publicOrigin('https://store.example.workers.dev', '')).toBe('https://store.example.workers.dev');
    expect(publicOrigin('http://www.boutique.example', '  ')).toBe('https://www.boutique.example');
  });

  it("keeps http on the developer's own machine", () => {
    for (const origin of [
      'http://localhost:4321',
      'http://shop.localhost:8787',
      'http://127.0.0.1:8787',
      'http://[::1]:8787',
    ]) {
      expect(publicOrigin(origin, undefined)).toBe(origin);
    }
  });

  it.each([
    'http://demo.minshop.dev',
    'https://demo.minshop.dev/store',
    'https://demo.minshop.dev/?preview=1',
    'https://demo.minshop.dev/#top',
    'https://user:pass@demo.minshop.dev',
  ])('rejects an unsafe configured value: %j', (configured) => {
    expect(() => publicOrigin('https://fallback.example', configured)).toThrow(
      /CANONICAL_ORIGIN/,
    );
  });
});
