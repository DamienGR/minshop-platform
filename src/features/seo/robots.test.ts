import { describe, expect, it } from 'vitest';
import { AGENT_API_PATHS, robotsTxt } from './robots';
import { ANSWER_ROBOTS, TRAINING_ROBOTS, parseAiPolicy, serializeAiPolicy } from './aiPolicy';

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

/** The lines of the group a robot obeys: the one naming it, else `*`. */
const groupOf = (body: string, robot: string): string => {
  const groups = body.split('\n\n').filter((group) => group.startsWith('User-agent:'));
  const named = groups.find((group) => group.split('\n').includes(`User-agent: ${robot}`));
  return named ?? groups.find((group) => group.split('\n').includes('User-agent: *'))!;
};

describe('robotsTxt with the AI policy (ticket #281)', () => {
  const policy = (answers: boolean, training: boolean, checkout: boolean) => ({ answers, training, checkout });

  it('is the file every shop had while the merchant never chose', () => {
    const body = robotsTxt(origin, { policy: null });
    expect(body).toBe(robotsTxt(origin));
    expect(body).not.toContain('Content-Signal');
    expect(body.split('\n').filter((line) => line.startsWith('User-agent:'))).toEqual(['User-agent: *']);
  });

  it('writes the three answers once the merchant chose, in the group every robot reads', () => {
    const body = robotsTxt(origin, { policy: policy(true, false, true) });
    expect(groupOf(body, 'Googlebot')).toContain('Content-Signal: search=yes, ai-input=yes, ai-train=no\n');
    expect(robotsTxt(origin, { policy: policy(false, true, true) })).toContain(
      'Content-Signal: search=yes, ai-input=no, ai-train=yes',
    );
  });

  for (const answers of [true, false]) {
    for (const training of [true, false]) {
      for (const checkout of [true, false]) {
        it(`answers ${answers}, training ${training}, checkout ${checkout}`, () => {
          const body = robotsTxt(origin, { policy: policy(answers, training, checkout), mcpUrl: `${origin}/api/mcp` });
          for (const robot of ANSWER_ROBOTS) {
            expect(allowed(groupOf(body, robot), '/products/bol'), robot).toBe(answers);
          }
          for (const robot of TRAINING_ROBOTS) {
            expect(allowed(groupOf(body, robot), '/products/bol'), robot).toBe(training);
          }
          // Search engines read the shop whatever the merchant answered.
          expect(allowed(groupOf(body, 'Googlebot'), '/products/bol')).toBe(true);
          for (const path of [...AGENT_API_PATHS, '/api/mcp']) {
            expect(allowed(groupOf(body, 'Googlebot'), path), path).toBe(checkout);
          }
          expect(allowed(groupOf(body, 'Googlebot'), '/api/cart')).toBe(false);
          expect(body.endsWith(`Sitemap: ${origin}/sitemap.xml\n`)).toBe(true);
        });
      }
    }
  }
});

describe('the stored AI policy', () => {
  it('reads back what it wrote', () => {
    for (const value of ['1,1,1', '1,0,1', '0,0,0', '0,1,0']) {
      expect(serializeAiPolicy(parseAiPolicy(value)!)).toBe(value);
    }
  });

  it('reads nothing from an absent or foreign value', () => {
    for (const value of [null, undefined, '', '1,1', 'yes,no,yes', '1,1,1,1']) {
      expect(parseAiPolicy(value)).toBeNull();
    }
  });
});
