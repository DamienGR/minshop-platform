/**
 * The body of robots.txt.
 *
 * What it lets robots read must cover what llms.txt invites agents to do
 * (ticket #281): browse the catalog as JSON and buy through the checkout. An
 * agent that respects robots.txt, as a user's assistant fetching for them may,
 * would otherwise be invited and then turned away. Those two endpoints are
 * opened before `Disallow: /api/` shuts the rest of the API: the admin's, the
 * cart's, the webhooks. Search engines still keep their JSON out of results:
 * the endpoints answer `X-Robots-Tag: noindex`.
 *
 * Google applies the longest matching rule whatever the order; a parser that
 * applies the first match needs the `Allow` lines before the `Disallow`.
 *
 * Pages kept out of the index (the cart, the search results) are not listed
 * here: a crawler robots.txt keeps out never reads their `noindex` (ticket
 * #275).
 */

import { ANSWER_ROBOTS, TRAINING_ROBOTS, contentSignal, effectiveAiPolicy, type AiPolicy } from './aiPolicy.ts';

/** The API paths llms.txt documents under « For agents ». */
export const AGENT_API_PATHS = ['/api/products', '/api/checkout'] as const;

/**
 * The merchant's AI policy (aiPolicy.ts, the second half of ticket #281)
 * shapes the rest. Without one, the file is the one every shop had. With one:
 * a `Content-Signal` line says the three answers; a robot family refused gets
 * its own group, which it reads instead of `*`; and when llms.txt no longer
 * invites agents to buy, the API is shut again, since it announces none of it.
 */
export function robotsTxt(
  origin: string,
  options: { mcpUrl?: string | null; policy?: AiPolicy | null } = {},
): string {
  const policy = effectiveAiPolicy(options.policy);
  const allowed = policy.checkout ? [...AGENT_API_PATHS, ...sameOriginPath(origin, options.mcpUrl)] : [];
  const signal = contentSignal(options.policy);
  const refused = [
    ...(policy.answers ? [] : ANSWER_ROBOTS),
    ...(policy.training ? [] : TRAINING_ROBOTS),
  ];
  return [
    'User-agent: *',
    ...(signal ? [signal] : []),
    'Allow: /',
    ...allowed.map((path) => `Allow: ${path}`),
    'Disallow: /admin',
    'Disallow: /api/',
    // One group for every robot refused: a robot obeys the group naming it
    // and ignores `*`, so the group says everything it may do — nothing.
    ...(refused.length > 0 ? ['', ...refused.map((robot) => `User-agent: ${robot}`), 'Disallow: /', ''] : []),
    `Sitemap: ${origin}/sitemap.xml`,
    '',
  ].join('\n');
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
