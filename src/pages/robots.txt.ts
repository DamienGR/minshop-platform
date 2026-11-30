import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { publicOrigin } from '../features/http/origin';
import { robotsTxt } from '../features/seo/robots';

export const prerender = false;

export const GET: APIRoute = ({ url, locals }) => {
  const origin = publicOrigin(url.origin, env.CANONICAL_ORIGIN);
  // The same MCP_URL llms.txt advertises: what it invites agents to use,
  // robots.txt lets them read (ticket #281). The merchant's AI policy comes
  // with the settings the middleware read for this path; a settings save
  // purges the shell tag this response carries.
  const body = robotsTxt(origin, { mcpUrl: env.MCP_URL, policy: locals.settings?.aiPolicy ?? null });
  return new Response(body, {
    headers: { 'content-type': 'text/plain; charset=utf-8' },
  });
};
