import { describe, it, expect } from 'vitest';
import { lastmod, sitemapLocs as entries, sitemapXml } from './sitemap';

// The addresses alone, as the tests before ticket #277 read them.
const sitemapLocs = (...args: Parameters<typeof entries>) => entries(...args).map((e) => e.loc);

const origin = 'https://shop.example';
const data = {
  categories: [{ slug: 'hats' }],
  products: [{ slug: 'beanie' }],
  pages: [{ slug: 'about' }],
};

describe('sitemapLocs', () => {
  it('lists the catalog at / when the home page is the catalog', () => {
    const locs = sitemapLocs(origin, null, data);
    expect(locs[0]).toBe(`${origin}/`);
    expect(locs).not.toContain(`${origin}/products`);
  });

  // With `/` taken over, it renders the chosen target and canonicals to it — so
  // listing `/` would be a non-canonical duplicate of a URL already in the
  // sitemap, and the real catalog would be absent altogether.
  it('lists the catalog at /products once the home page is overridden', () => {
    const locs = sitemapLocs(origin, 'page:3', data);
    expect(locs[0]).toBe(`${origin}/products`);
    expect(locs).not.toContain(`${origin}/`);
  });

  it('covers every category, product, and published page', () => {
    const locs = sitemapLocs(origin, null, data);
    expect(locs).toContain(`${origin}/categories/hats`);
    expect(locs).toContain(`${origin}/products/beanie`);
    expect(locs).toContain(`${origin}/pages/about`);
    expect(locs).toHaveLength(4);
  });

  // Ticket #274: a theme that draws a showcase at `/` keeps the whole list at
  // /products, its own canonical then.
  it('lists both / and /products when the theme draws a showcase at /', () => {
    const locs = sitemapLocs(origin, null, data, { showcase: true });
    expect(locs.slice(0, 2)).toEqual([`${origin}/`, `${origin}/products`]);
    expect(locs).toHaveLength(5);
  });

  it('lists /products alone when the home page is overridden, showcase or not', () => {
    const locs = sitemapLocs(origin, 'page:3', data, { showcase: true });
    expect(locs[0]).toBe(`${origin}/products`);
    expect(locs).not.toContain(`${origin}/`);
  });

  it('changes nothing for a theme that declares no showcase', () => {
    expect(sitemapLocs(origin, null, data, { showcase: false })).toEqual(sitemapLocs(origin, null, data));
  });

  it('never emits a duplicate URL', () => {
    for (const home of [null, 'page:3', 'product:9']) {
      for (const showcase of [false, true]) {
        const locs = sitemapLocs(origin, home, data, { showcase });
        expect(new Set(locs).size).toBe(locs.length);
      }
    }
  });
});

describe('the sitemap’s dates (ticket #277)', () => {
  const dated = {
    categories: [
      { id: 1, slug: 'sacs', parent_id: null, updated_at: '2026-11-01 10:00:00' },
      { id: 2, slug: 'bananes', parent_id: 1, updated_at: null },
      { id: 3, slug: 'neuve', parent_id: null, updated_at: null },
    ],
    products: [
      { id: 10, slug: 'sac-banane', updated_at: '2026-11-20 08:30:00' },
      { id: 11, slug: 'cabas', updated_at: null },
      { id: 12, slug: 'pochette', updated_at: '2026-10-01 09:00:00' },
    ],
    pages: [{ slug: 'livraison', updated_at: '2026-09-15 12:00:00' }],
    links: [
      { product_id: 10, category_id: 2, updated_at: '2026-11-20 08:30:00' },
      { product_id: 11, category_id: 1, updated_at: null },
      { product_id: 12, category_id: 1, updated_at: '2026-10-01 09:00:00' },
    ],
    productsUpdatedAt: '2026-11-25 18:00:00',
  };
  const at = (loc: string, home: string | null = null) =>
    entries(origin, home, dated, { showcase: true }).find((e) => e.loc === `${origin}${loc}`)?.lastmod;

  it('dates a page by its own change', () => {
    expect(at('/pages/livraison')).toBe('2026-09-15T12:00:00Z');
  });

  it('dates a product by its own change, or a later one of its categories', () => {
    expect(at('/products/sac-banane')).toBe('2026-11-20T08:30:00Z');
    expect(at('/products/cabas')).toBe('2026-11-01T10:00:00Z');
    expect(at('/products/pochette')).toBe('2026-11-01T10:00:00Z');
  });

  it('dates a category by the latest of itself and the products of its branch', () => {
    expect(at('/categories/bananes')).toBe('2026-11-20T08:30:00Z');
    expect(at('/categories/sacs')).toBe('2026-11-20T08:30:00Z');
  });

  it('gives no date to a row that has none, rather than a made-up one', () => {
    expect(at('/categories/neuve')).toBeUndefined();
    const bare = entries(origin, null, { categories: [{ slug: 'a' }], products: [{ slug: 'b' }], pages: [{ slug: 'c' }] });
    expect(bare.every((e) => e.lastmod === undefined)).toBe(true);
  });

  it('dates the list by the latest product, at / and at /products', () => {
    expect(at('/')).toBe('2026-11-25T18:00:00Z');
    expect(at('/products')).toBe('2026-11-25T18:00:00Z');
    expect(at('/products', 'page:3')).toBe('2026-11-25T18:00:00Z');
  });

  it('ignores a hidden category in a product’s date', () => {
    const hidden = { ...dated, categories: dated.categories.filter((c) => c.id !== 1) };
    expect(entries(origin, null, hidden).find((e) => e.loc.endsWith('/cabas'))?.lastmod).toBeUndefined();
  });

  it('writes the stored UTC date in the W3C format, and nothing for what is not a date', () => {
    expect(lastmod('2026-11-30 20:41:45')).toBe('2026-11-30T20:41:45Z');
    expect(lastmod('2026-11-30T20:41:45.123Z')).toBe('2026-11-30T20:41:45Z');
    for (const value of [null, undefined, '', 'hier', '2026-11-30']) expect(lastmod(value)).toBeUndefined();
  });

  it('writes <lastmod> after <loc>, and none where there is no date', () => {
    const xml = sitemapXml([{ loc: `${origin}/`, lastmod: '2026-11-30T20:41:45Z' }, { loc: `${origin}/pages/a` }]);
    expect(xml).toContain(`<url><loc>${origin}/</loc><lastmod>2026-11-30T20:41:45Z</lastmod></url>`);
    expect(xml).toContain(`<url><loc>${origin}/pages/a</loc></url>`);
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">')).toBe(true);
  });

  it('is the same document for the same rows: no date comes from the clock', () => {
    expect(sitemapXml(entries(origin, null, dated))).toBe(sitemapXml(entries(origin, null, dated)));
  });
});
