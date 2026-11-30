import { describe, expect, it } from 'vitest';
import { llmsAgentSection, llmsIntro } from './llms';
import {
  AGENT_API_PATHS,
  ANSWER_ENGINE_ROBOTS,
  CATALOG_API_PATH,
  CHECKOUT_API_PATH,
  OPEN_AI_POLICY,
  TRAINING_ROBOTS,
  agentApiPaths,
  contentSignal,
  robotsTxt,
  type AiPolicy,
} from './robots';

const origin = 'https://shop.example';

/** robots.txt's groups, RFC 9309's way: consecutive `User-agent` lines share
 *  the rules that follow them; comments and other lines (`Sitemap`,
 *  `Content-Signal`) carry no rule. */
const groupsOf = (body: string) => {
  const groups: { agents: string[]; rules: { allow: boolean; rule: string }[] }[] = [];
  let current: (typeof groups)[number] | undefined;
  for (const raw of body.split('\n')) {
    const match = raw.replace(/#.*$/, '').trim().match(/^([A-Za-z-]+):\s*(.*)$/);
    if (!match) continue;
    const [, key, value] = match;
    const field = key.toLowerCase();
    if (field === 'user-agent') {
      if (!current || current.rules.length > 0) groups.push((current = { agents: [], rules: [] }));
      current.agents.push(value.toLowerCase());
    } else if (current && (field === 'allow' || field === 'disallow')) {
      current.rules.push({ allow: field === 'allow', rule: value });
    }
  }
  return groups;
};

/** Whether `robot` may read `path`, Google's way: the group that names the
 *  robot, else `*`; then the longest matching rule, `Allow` winning a tie. */
const allowedFor = (body: string, robot: string, path: string): boolean => {
  const groups = groupsOf(body);
  const named = groups.filter(({ agents }) => agents.includes(robot.toLowerCase()));
  const rules = (named.length > 0 ? named : groups.filter(({ agents }) => agents.includes('*'))).flatMap(
    ({ rules }) => rules,
  );
  const matching = rules.filter(({ rule }) => rule !== '' && path.startsWith(rule));
  if (matching.length === 0) return true;
  const longest = Math.max(...matching.map(({ rule }) => rule.length));
  return matching.some(({ allow, rule }) => allow && rule.length === longest);
};

/** A robot no group names: it obeys `*`. */
const allowed = (body: string, path: string) => allowedFor(body, 'ExampleBot', path);

/** The eight policies the three answers make. */
const POLICIES: AiPolicy[] = [true, false].flatMap((answerEngines) =>
  [true, false].flatMap((training) =>
    [true, false].map((agentCheckout) => ({ answerEngines, training, agentCheckout })),
  ),
);
const named = (policy: AiPolicy) =>
  Object.entries(policy)
    .map(([key, open]) => `${key} ${open ? 'open' : 'refused'}`)
    .join(', ');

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
    for (const policy of POLICIES) {
      const lines = robotsTxt(origin, { ai: policy }).split('\n');
      const firstDisallow = lines.findIndex((line) => line.startsWith('Disallow:'));
      for (const path of agentApiPaths(policy)) {
        expect(lines.indexOf(`Allow: ${path}`), named(policy)).toBeGreaterThan(0);
        expect(lines.indexOf(`Allow: ${path}`), named(policy)).toBeLessThan(firstDisallow);
      }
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

describe('robotsTxt under an AI policy (ticket #281)', () => {
  // The acceptance criterion: without a setting, robots.txt is v0.14.0's.
  it('is, open, the robots.txt of v0.14.0, byte for byte', () => {
    const v0140 = [
      'User-agent: *',
      'Allow: /',
      'Allow: /api/products',
      'Allow: /api/checkout',
      'Disallow: /admin',
      'Disallow: /api/',
      'Sitemap: https://shop.example/sitemap.xml',
      '',
    ].join('\n');
    expect(robotsTxt(origin)).toBe(v0140);
    expect(robotsTxt(origin, { ai: { ...OPEN_AI_POLICY } })).toBe(v0140);
  });

  // The shape a shop that refuses training and agent purchases serves, read
  // whole, so a change to it shows in review.
  it('writes the signal, the reservation and one group for the training robots', () => {
    expect(robotsTxt(origin, { ai: { answerEngines: true, training: false, agentCheckout: false } })).toBe(
      [
        "# Content signals (https://contentsignals.org) say how this site's content may be used:",
        '# search: building a search index and showing links and short excerpts;',
        '# ai-input: giving it to an AI model to answer a question (grounding, retrieval);',
        '# ai-train: training or fine-tuning an AI model.',
        '# A "no", like each robot refused below, is an express reservation of rights under',
        '# Article 4 of Directive (EU) 2019/790 on copyright and related rights in the Digital',
        '# Single Market.',
        '',
        'User-agent: *',
        'Content-Signal: search=yes, ai-input=yes, ai-train=no',
        'Allow: /',
        'Allow: /api/products',
        'Disallow: /admin',
        'Disallow: /api/',
        '',
        'User-agent: GPTBot',
        'User-agent: ClaudeBot',
        'User-agent: CCBot',
        'User-agent: Google-Extended',
        'User-agent: Applebot-Extended',
        'Disallow: /',
        '',
        'Sitemap: https://shop.example/sitemap.xml',
        '',
      ].join('\n'),
    );
  });

  it.each(POLICIES.map((policy) => [named(policy), policy] as const))('%s', (_, policy) => {
    const body = robotsTxt(origin, { ai: policy, mcpUrl: 'https://shop.example/api/mcp' });

    // Each family: shut out of the whole shop when refused, else under `*`.
    for (const robot of ANSWER_ENGINE_ROBOTS) {
      expect(allowedFor(body, robot, '/products/bol-en-gres'), robot).toBe(policy.answerEngines);
      expect(allowedFor(body, robot, '/'), robot).toBe(policy.answerEngines);
    }
    for (const robot of TRAINING_ROBOTS) {
      expect(allowedFor(body, robot, '/products/bol-en-gres'), robot).toBe(policy.training);
    }

    // Everyone else: the storefront and the catalog, the checkout and the MCP
    // endpoint only while agents may buy, never the admin.
    expect(allowed(body, '/products/bol-en-gres')).toBe(true);
    expect(allowed(body, CATALOG_API_PATH)).toBe(true);
    expect(allowed(body, CHECKOUT_API_PATH)).toBe(policy.agentCheckout);
    expect(allowed(body, '/api/mcp')).toBe(policy.agentCheckout);
    expect(allowed(body, '/admin/login')).toBe(false);
    expect(body).toContain('\nDisallow: /admin\n'); // what `shopctl` smoke tests look for

    // The signal: right under `User-agent: *`, as Cloudflare writes it, and
    // only when something is refused.
    const signal = contentSignal(policy);
    const lines = body.split('\n');
    if (signal) {
      expect(lines[lines.indexOf('User-agent: *') + 1]).toBe(`Content-Signal: ${signal}`);
      expect(body).toMatch(/^# Content signals/);
    } else {
      expect(body).not.toContain('Content-Signal');
      expect(body).not.toContain('#');
    }
    expect(lines.filter((line) => line.startsWith('Content-Signal:'))).toHaveLength(signal ? 1 : 0);

    // One sitemap line, last, outside every group.
    expect(lines.filter((line) => line.startsWith('Sitemap:'))).toEqual(['Sitemap: https://shop.example/sitemap.xml']);
    expect(body.endsWith('Sitemap: https://shop.example/sitemap.xml\n')).toBe(true);
  });

  // The acceptance criterion: every path llms.txt announces on the shop's
  // host, robots.txt lets a robot read, and the checkout is announced only
  // while agents may buy.
  it.each(POLICIES.map((policy) => [named(policy), policy] as const))(
    'llms.txt announces only what robots.txt opens: %s',
    (_, policy) => {
      const mcpUrl = 'https://shop.example/api/mcp';
      const robots = robotsTxt(origin, { ai: policy, mcpUrl });
      const llms = [
        llmsIntro('Atelier', 'eur', policy.agentCheckout),
        llmsAgentSection(origin, { agentCheckout: policy.agentCheckout, mcpUrl }),
      ].join('\n\n');
      const paths = [...llms.matchAll(/\]\((https:\/\/shop\.example[^)\s]*)\)/g)].map(([, url]) => new URL(url).pathname);
      expect(paths.length).toBeGreaterThan(0);
      for (const path of paths) expect(allowed(robots, path), path).toBe(true);
      expect(paths.includes(CHECKOUT_API_PATH)).toBe(policy.agentCheckout);
      expect(paths.includes('/api/mcp')).toBe(policy.agentCheckout);
    },
  );
});

describe('contentSignal', () => {
  it('says nothing while nothing is refused, whatever agents may buy', () => {
    expect(contentSignal(OPEN_AI_POLICY)).toBeNull();
    expect(contentSignal({ ...OPEN_AI_POLICY, agentCheckout: false })).toBeNull();
  });

  it('names the three uses once one is refused, search always open', () => {
    expect(contentSignal({ ...OPEN_AI_POLICY, training: false })).toBe('search=yes, ai-input=yes, ai-train=no');
    expect(contentSignal({ ...OPEN_AI_POLICY, answerEngines: false })).toBe('search=yes, ai-input=no, ai-train=yes');
    expect(contentSignal({ answerEngines: false, training: false, agentCheckout: true })).toBe(
      'search=yes, ai-input=no, ai-train=no',
    );
  });
});

describe('agentApiPaths', () => {
  it('keeps the catalog, and the checkout while agents may buy', () => {
    expect(agentApiPaths(OPEN_AI_POLICY)).toEqual([...AGENT_API_PATHS]);
    expect(agentApiPaths({ ...OPEN_AI_POLICY, agentCheckout: false })).toEqual([CATALOG_API_PATH]);
  });
});
