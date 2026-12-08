import { describe, expect, it } from 'vitest';
import { breadcrumbList, deliveryCountries, jsonLdText, productTrail, storeGraph } from './structuredData';

const origin = 'https://atelier.example';

describe('the shop’s graph, on every page (ticket #279)', () => {
  it('names the shop and its site, with stable ids, and nothing it was not told', () => {
    expect(storeGraph({ origin, storeName: 'Atelier', logoUrl: null, sameAs: [], returnPolicy: null, countries: [] })).toEqual({
      '@context': 'https://schema.org',
      '@graph': [
        { '@type': 'OnlineStore', '@id': `${origin}/#organization`, name: 'Atelier', url: `${origin}/` },
        {
          '@type': 'WebSite',
          '@id': `${origin}/#website`,
          name: 'Atelier',
          url: `${origin}/`,
          inLanguage: 'fr',
          publisher: { '@id': `${origin}/#organization` },
        },
      ],
    });
  });

  it('adds the logo, the pages elsewhere and the return policy once set', () => {
    const graph = storeGraph({
      origin,
      storeName: 'Atelier',
      logoUrl: `${origin}/images/media/logo.png`,
      sameAs: ['https://www.instagram.com/atelier'],
      returnPolicy: { days: 14, fees: 'customer' },
      countries: ['FR'],
    });
    expect((graph['@graph'] as Record<string, unknown>[])[0]).toMatchObject({
      logo: `${origin}/images/media/logo.png`,
      sameAs: ['https://www.instagram.com/atelier'],
      hasMerchantReturnPolicy: {
        '@id': `${origin}/#returns`,
        applicableCountry: 'FR',
        merchantReturnDays: 14,
        returnFees: 'https://schema.org/ReturnFeesCustomerResponsibility',
      },
    });
  });

  it('has no return policy without a country to apply it to', () => {
    const graph = storeGraph({
      origin,
      storeName: 'Atelier',
      logoUrl: null,
      sameAs: [],
      returnPolicy: { days: 14, fees: 'customer' },
      countries: [],
    });
    expect((graph['@graph'] as Record<string, unknown>[])[0]).not.toHaveProperty('hasMerchantReturnPolicy');
  });

  it('names the countries of the zones, not the catch-all, and none when shipping is off', () => {
    const zones = [
      { countries: ['fr', 'BE'], rates: [], freeOverCents: null },
      { countries: ['*'], rates: [], freeOverCents: null },
    ];
    expect(deliveryCountries({ enabled: true, zones })).toEqual(['FR', 'BE']);
    expect(deliveryCountries({ enabled: false, zones })).toEqual([]);
    expect(deliveryCountries(null)).toEqual([]);
  });
});

describe('the breadcrumb', () => {
  it('lists the crumbs with absolute addresses, from 1', () => {
    expect(breadcrumbList(origin, [{ name: 'Boutique', path: '/' }, { name: 'Sacs', path: '/categories/sacs' }])).toEqual({
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Boutique', item: `${origin}/` },
        { '@type': 'ListItem', position: 2, name: 'Sacs', item: `${origin}/categories/sacs` },
      ],
    });
  });

  it('goes through the deepest of a product’s categories, the first on a tie', () => {
    const tree = [
      { id: 1, parent_id: null },
      { id: 2, parent_id: 1 },
      { id: 3, parent_id: 2 },
      { id: 4, parent_id: null },
      { id: 5, parent_id: 4 },
    ];
    expect(productTrail([tree[1], tree[2]], tree).map((c) => c.id)).toEqual([1, 2, 3]);
    expect(productTrail([tree[4], tree[1]], tree).map((c) => c.id)).toEqual([4, 5]);
    expect(productTrail([], tree)).toEqual([]);
  });

  it('follows no chain out of what a visitor sees, nor round a cycle', () => {
    expect(productTrail([{ id: 2, parent_id: 1 }], [{ id: 2, parent_id: 1 }])).toEqual([]);
    const loop = [
      { id: 1, parent_id: 2 },
      { id: 2, parent_id: 1 },
    ];
    expect(productTrail([loop[0]], loop)).toEqual([]);
  });
});

describe('the script text', () => {
  it('escapes every < so no value closes the script', () => {
    const text = jsonLdText({ name: '</script><script>alert(1)</script>' });
    expect(text).not.toContain('<');
    expect(JSON.parse(text).name).toBe('</script><script>alert(1)</script>');
  });
});
