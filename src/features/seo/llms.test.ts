import { describe, expect, it } from 'vitest';
import { LLMS_DESCRIPTION_LENGTH, llmsAgentSection, llmsIntro, llmsProductLine } from './llms';

const origin = 'https://shop.example';
const mcpUrl = 'https://mcp.shop.example/mcp';

/** The links of a section, in order: their text and their address. */
const links = (section: string) => [...section.matchAll(/^- \[([^\]]+)\]\(([^)]+)\)/gm)].map(([, text, url]) => [text, url]);

describe('llmsIntro', () => {
  it('invites agents to buy, as before the setting, while they may', () => {
    expect(llmsIntro('Atelier', 'eur', true)).toBe(
      '> Atelier is an online store you can browse and purchase from programmatically. All prices are in EUR. This file follows the llms.txt convention (https://llmstxt.org). Catalog and category links are live; an agent can complete a purchase via the JSON checkout endpoint under "For agents".',
    );
  });

  it('says the store takes no order from an agent when it does not (ticket #281)', () => {
    const intro = llmsIntro('Atelier', 'eur', false);
    expect(intro).toMatch(/^> Atelier is an online store whose catalog you can browse programmatically\. All prices are in EUR\./);
    expect(intro).toContain('the store takes no order from an agent');
    expect(intro).not.toMatch(/purchase from programmatically|For agents|checkout/);
  });
});

describe('llmsAgentSection', () => {
  it('documents, open, the checkout the JSON catalog leads to, in the order of v0.14.0', () => {
    const section = llmsAgentSection(origin, { agentCheckout: true, mcpUrl: '' });
    expect(section.split('\n')[0]).toBe('## For agents');
    expect(links(section)).toEqual([
      ['List payment methods', `${origin}/api/checkout`],
      ['Browse the catalog as JSON', `${origin}/api/products`],
      ['Create a checkout', `${origin}/api/checkout`],
      ['Search the catalog', `${origin}/search?q=`],
      ['Sitemap', `${origin}/sitemap.xml`],
    ]);
    expect(section).toContain('`POST` with `Content-Type: application/json`');
    expect(section.endsWith('every product, category, and page URL.')).toBe(true);
  });

  it('names the MCP endpoint last, only once one is deployed', () => {
    const section = llmsAgentSection(origin, { agentCheckout: true, mcpUrl: ` ${mcpUrl} ` });
    expect(links(section).at(-1)).toEqual(['Model Context Protocol endpoint', mcpUrl]);
    expect(section).toContain('`create_checkout`');
    for (const none of ['', '   ']) {
      expect(llmsAgentSection(origin, { agentCheckout: true, mcpUrl: none })).not.toContain('Model Context Protocol');
    }
  });

  // The acceptance criterion: agent purchases refused, no « For agents ».
  it('keeps only what reads the catalog when agents may not buy, MCP endpoint or not', () => {
    for (const url of ['', mcpUrl]) {
      const section = llmsAgentSection(origin, { agentCheckout: false, mcpUrl: url });
      expect(section).not.toContain('For agents');
      expect(section.split('\n')[0]).toBe('## Catalog data');
      expect(links(section)).toEqual([
        ['Browse the catalog as JSON', `${origin}/api/products`],
        ['Search the catalog', `${origin}/search?q=`],
        ['Sitemap', `${origin}/sitemap.xml`],
      ]);
      expect(section).not.toMatch(/\/api\/checkout|Model Context Protocol|create_checkout/);
    }
  });

  // One wording for the read-only lines, whichever section carries them.
  it('describes the catalog, the search and the sitemap alike either way', () => {
    const open = llmsAgentSection(origin, { agentCheckout: true, mcpUrl: '' }).split('\n');
    const closed = llmsAgentSection(origin, { agentCheckout: false, mcpUrl: '' }).split('\n');
    for (const line of closed.slice(1)) expect(open).toContain(line);
  });
});

const ORIGIN = 'https://store.test';
// json_array(id, label, price_cents, stock, position, image_key, image_alt),
// as the listing aggregates a row's active variants (cardVariants.ts).
const variants = (...prices: number[]) =>
  JSON.stringify(prices.map((price, i) => [i + 1, `V${i + 1}`, price, 3, i, null, null]));
/** A day: the rows below declare no reduction. */
const NO_SALE = { today: '2026-01-15', timeZone: 'Europe/Paris' };

const product = (fields: Partial<Parameters<typeof llmsProductLine>[0]> = {}) => ({
  name: 'Sac banane',
  slug: 'sac-banane',
  description: null,
  price_cents: 4500,
  card_variants: null,
  sale_percent: null,
  sale_starts_on: null,
  sale_ends_on: null,
  ...fields,
});

describe('llmsProductLine (ticket #280)', () => {
  it('says the product price when it has no variant', () => {
    expect(llmsProductLine(product(), ORIGIN, 'eur', NO_SALE)).toBe(
      `- [Sac banane](${ORIGIN}/products/sac-banane): 45,00 €`,
    );
  });

  it('says the price the page shows, never the base price under variants', () => {
    const line = llmsProductLine(product({ card_variants: variants(3300, 3000, 3500) }), ORIGIN, 'eur', NO_SALE);
    expect(line).toBe(`- [Sac banane](${ORIGIN}/products/sac-banane): from 30,00 €`);
    expect(line).not.toContain('45,00');
  });

  it('says no « from » when every variant has one price', () => {
    expect(llmsProductLine(product({ card_variants: variants(3000, 3000) }), ORIGIN, 'eur', NO_SALE)).toBe(
      `- [Sac banane](${ORIGIN}/products/sac-banane): 30,00 €`,
    );
  });

  it('cuts a long description on a word, never inside one', () => {
    const description = `${'Sa taille ajustable porte le sac en bandoulière ou à la ceinture. '.repeat(4)}Fin.`;
    const line = llmsProductLine(product({ description }), ORIGIN, 'eur', NO_SALE);
    const desc = line.split(' — ')[1];
    expect(desc.length).toBeLessThanOrEqual(LLMS_DESCRIPTION_LENGTH);
    expect(desc.endsWith('…')).toBe(true);
    const words = desc.slice(0, -1).split(' ');
    expect(description.split(' ')).toContain(words[words.length - 1]);
  });

  it('writes the description as plain text', () => {
    const line = llmsProductLine(product({ description: 'Un **sac** en\n\ncoton.' }), ORIGIN, 'eur', NO_SALE);
    expect(line.endsWith(' — Un sac en coton.')).toBe(true);
  });
});
