/**
 * Stable origin for absolute URLs embedded in public, shared responses.
 * A configured value is deployment policy, so fail closed on malformed input
 * instead of silently putting a request-derived hostname into the shared cache.
 *
 * `shopctl provision` and `deploy` render CANONICAL_ORIGIN from the
 * environment's domain (ticket #273), and leave it empty where there is none:
 * workers.dev, a witness build, local development. Empty is then "not
 * configured", as for the other rendered vars.
 *
 * Without a configured value the request's origin is used, but never over
 * plain http outside the developer's own machine: a domain that also answers
 * on http would otherwise name an http copy of the shop as canonical, in its
 * sitemap and in robots.txt, and search engines would index two sites.
 */
export function publicOrigin(
  requestOrigin: string,
  configuredOrigin: string | undefined,
): string {
  const value = configuredOrigin?.trim() ?? '';
  if (!value) return requestOriginOverHttps(requestOrigin);

  const url = new URL(value);
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.pathname !== '/' ||
    url.search ||
    url.hash
  ) {
    throw new Error('CANONICAL_ORIGIN must be an HTTPS origin without a path');
  }
  return url.origin;
}

function requestOriginOverHttps(requestOrigin: string): string {
  const url = new URL(requestOrigin);
  if (url.protocol === 'http:' && !isLoopback(url.hostname)) url.protocol = 'https:';
  return url.origin;
}

/** `astro dev`, `wrangler dev` and the test suites answer here, over http. */
function isLoopback(hostname: string): boolean {
  return (
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    /^127(?:\.\d{1,3}){3}$/.test(hostname) ||
    hostname === '[::1]'
  );
}
