/**
 * The body of robots.txt.
 *
 * What it lets robots read must cover what llms.txt invites agents to do
 * (ticket #281): browse the catalog as JSON and, when the shop lets them, buy
 * through the checkout. An agent that respects robots.txt, as a user's
 * assistant fetching for them may, would otherwise be invited and then turned
 * away. Those endpoints are opened before `Disallow: /api/` shuts the rest of
 * the API: the admin's, the cart's, the webhooks. Search engines still keep
 * their JSON out of results: the endpoints answer `X-Robots-Tag: noindex`.
 *
 * Google applies the longest matching rule whatever the order; a parser that
 * applies the first match needs the `Allow` lines before the `Disallow`.
 *
 * Pages kept out of the index (the cart, the search results) are not listed
 * here: a crawler robots.txt keeps out never reads their `noindex` (ticket
 * #275).
 */

/**
 * What the merchant lets AI robots do with the shop (ticket #281):
 * `getConfig().ai`, set in `store.config.ts`.
 *
 * - `answerEngines`: the engines that read the shop to answer a question and
 *   cite it, and the assistants that fetch a page for their user;
 * - `training`: the crawlers that collect its text and photos to train a
 *   model;
 * - `agentCheckout`: an agent buying through the JSON checkout or the MCP
 *   endpoint, as llms.txt invites it to under « For agents ».
 *
 * Open, all three, robots.txt is one group for every robot, as it was before
 * the setting.
 */
export interface AiPolicy {
  answerEngines: boolean;
  training: boolean;
  agentCheckout: boolean;
}

export const OPEN_AI_POLICY: Readonly<AiPolicy> = { answerEngines: true, training: true, agentCheckout: true };

/** The robots that read the shop to answer a question, or fetch a page for a
 *  user. Applebot also feeds Siri and Spotlight. */
export const ANSWER_ENGINE_ROBOTS = [
  'OAI-SearchBot',
  'ChatGPT-User',
  'PerplexityBot',
  'Claude-SearchBot',
  'Claude-User',
  'Applebot',
] as const;

/** The robots that collect content to train a model. Google-Extended and
 *  Applebot-Extended crawl nothing: they are the names under which Google and
 *  Apple ask whether what their search robots read may train a model. Google's
 *  also covers grounding in Gemini apps; Google Search, its AI answers
 *  included, follows `User-agent: *`. */
export const TRAINING_ROBOTS = ['GPTBot', 'ClaudeBot', 'CCBot', 'Google-Extended', 'Applebot-Extended'] as const;

/** The JSON catalog, which llms.txt points agents to whatever the policy. */
export const CATALOG_API_PATH = '/api/products';
/** The JSON checkout, which llms.txt documents when agents may buy. */
export const CHECKOUT_API_PATH = '/api/checkout';
/** Every API path llms.txt can document. */
export const AGENT_API_PATHS = [CATALOG_API_PATH, CHECKOUT_API_PATH] as const;

/** The API paths robots.txt opens, and llms.txt documents, under a policy. */
export function agentApiPaths(policy: AiPolicy): string[] {
  return policy.agentCheckout ? [...AGENT_API_PATHS] : [CATALOG_API_PATH];
}

/**
 * The `Content-Signal` line's value (https://contentsignals.org, a proposal
 * Cloudflare carries, not a standard: a robot that does not know the line
 * skips it), or null while the policy refuses nothing, which keeps robots.txt
 * as it was before the setting. Search always stays open: the shop lives on
 * it. Buying is not one of the three signals, so `agentCheckout` changes the
 * paths, never this line.
 */
export function contentSignal(policy: AiPolicy): string | null {
  if (policy.answerEngines && policy.training) return null;
  const answer = (allowed: boolean) => (allowed ? 'yes' : 'no');
  return `search=yes, ai-input=${answer(policy.answerEngines)}, ai-train=${answer(policy.training)}`;
}

/**
 * Said before the groups whenever a signal is: what each one means, and the
 * reservation of rights a "no" is, in the terms of the text-and-data-mining
 * exception of the 2019 copyright directive. Cloudflare's managed robots.txt
 * writes the same reservation.
 */
const SIGNAL_PREAMBLE = [
  "# Content signals (https://contentsignals.org) say how this site's content may be used:",
  '# search: building a search index and showing links and short excerpts;',
  '# ai-input: giving it to an AI model to answer a question (grounding, retrieval);',
  '# ai-train: training or fine-tuning an AI model.',
  '# A "no", like each robot refused below, is an express reservation of rights under',
  '# Article 4 of Directive (EU) 2019/790 on copyright and related rights in the Digital',
  '# Single Market.',
];

export function robotsTxt(
  origin: string,
  options: { mcpUrl?: string | null; ai?: AiPolicy } = {},
): string {
  const policy = options.ai ?? OPEN_AI_POLICY;
  // The MCP endpoint is a way to buy: opened only when agents may.
  const allowed = [...agentApiPaths(policy), ...(policy.agentCheckout ? sameOriginPath(origin, options.mcpUrl) : [])];
  const signal = contentSignal(policy);
  const everyone = [
    'User-agent: *',
    ...(signal ? [`Content-Signal: ${signal}`] : []),
    'Allow: /',
    ...allowed.map((path) => `Allow: ${path}`),
    'Disallow: /admin',
    'Disallow: /api/',
  ];
  const sitemap = `Sitemap: ${origin}/sitemap.xml`;
  if (!signal) return [...everyone, sitemap, ''].join('\n');

  // One group per family refused. A robot obeys the group that names it, and
  // only that one: the families keep nothing of what `*` opens.
  const refused = [
    ...(policy.answerEngines ? [] : [ANSWER_ENGINE_ROBOTS]),
    ...(policy.training ? [] : [TRAINING_ROBOTS]),
  ].map((robots) => [...robots.map((robot) => `User-agent: ${robot}`), 'Disallow: /'].join('\n'));
  return [SIGNAL_PREAMBLE.join('\n'), everyone.join('\n'), ...refused, `${sitemap}\n`].join('\n\n');
}

/**
 * The MCP endpoint, when llms.txt advertises one under the shop's own API: its
 * path, opened like the JSON endpoints. Usually it is a separate Worker on
 * another host, which this robots.txt does not speak for; elsewhere on this
 * host, `Allow: /` already covers it.
 */
function sameOriginPath(origin: string, url: string | null | undefined): string[] {
  const value = (url ?? '').trim();
  if (!value) return [];
  try {
    const parsed = new URL(value);
    if (parsed.origin !== new URL(origin).origin) return [];
    return parsed.pathname.startsWith('/api/') ? [parsed.pathname] : [];
  } catch {
    return [];
  }
}
