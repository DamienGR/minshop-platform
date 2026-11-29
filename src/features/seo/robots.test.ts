import { describe, expect, it } from 'vitest';
import { AGENT_API_PATHS, robotsTxt } from './robots';

const origin = 'https://shop.example';

/** The rule a robot applies to a path, Google's way: the longest match wins,
 *  and `Allow` wins a tie. */
const allowed = (body: string, path: string): boolean => {
  const rules = body
    .split('\n')
    .map((line) => line.match(/^(Allow|Disallow): (.+)$/))
    .filter((match): match is RegExpMatchArray => match !== null)
    .map(([, kind, rule]) => ({ allow: kind === 'Allow', rule }))
    .filter(({ rule }) => path.startsWith(rule));
  const longest = Math.max(...rules.map(({ rule }) => rule.length));
  return rules.some(({ allow, rule }) => allow && rule.length === longest);
};

describe('robotsTxt', () => {
  it('opens the JSON endpoints llms.txt announces to agents, and shuts the rest of the API', () => {
    const body = robotsTxt(origin);
    expect(allowed(body, '/api/products')).toBe(true);
    expect(allowed(body, '/api/products/bol-en-gres')).toBe(true);
    expect(allowed(body, '/api/checkout')).toBe(true);
    expect(allowed(body, '/api/cart')).toBe(false);
    expect(allowed(body, '/api/admin/products')).toBe(false);
    expect(allowed(body, '/api/webhook')).toBe(false);
    expect(allowed(body, '/admin/login')).toBe(false);
  });

  // A parser that applies the first match reads them in order.
  it('puts every Allow before the Disallow lines', () => {
    const lines = robotsTxt(origin).split('\n');
    const firstDisallow = lines.findIndex((line) => line.startsWith('Disallow:'));
    for (const path of AGENT_API_PATHS) {
      expect(lines.indexOf(`Allow: ${path}`)).toBeGreaterThan(0);
      expect(lines.indexOf(`Allow: ${path}`)).toBeLessThan(firstDisallow);
    }
  });

  it('leaves the storefront open, the cart and the search included', () => {
    const body = robotsTxt(origin);
    for (const path of ['/', '/products', '/cart', '/search?q=bol', '/pages/livraison']) {
      expect(allowed(body, path), path).toBe(true);
    }
  });

  it('names the sitemap on the origin it is given', () => {
    expect(robotsTxt(origin)).toContain('Sitemap: https://shop.example/sitemap.xml\n');
  });

  it('opens an MCP endpoint served under the API on the same host', () => {
    expect(allowed(robotsTxt(origin, { mcpUrl: 'https://shop.example/api/mcp' }), '/api/mcp')).toBe(true);
  });

  it('adds nothing for an MCP endpoint on another host, or none', () => {
    const plain = robotsTxt(origin);
    expect(robotsTxt(origin, { mcpUrl: 'https://mcp.shop.example/mcp' })).toBe(plain);
    expect(robotsTxt(origin, { mcpUrl: '' })).toBe(plain);
    expect(robotsTxt(origin, { mcpUrl: 'not a url' })).toBe(plain);
    expect(robotsTxt(origin, { mcpUrl: 'https://shop.example/mcp' })).toBe(plain);
  });
});
