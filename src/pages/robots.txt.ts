import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { getConfig } from '../config';
import { publicOrigin } from '../features/http/origin';
import { robotsTxt } from '../features/seo/robots';

export const prerender = false;

export const GET: APIRoute = ({ url }) => {
  const origin = publicOrigin(url.origin, env.CANONICAL_ORIGIN);
  // The same MCP_URL llms.txt advertises: what it invites agents to use,
  // robots.txt lets them read. The shop's AI policy writes the groups and
  // decides whether agents are invited to buy at all (ticket #281).
  const body = robotsTxt(origin, { mcpUrl: env.MCP_URL, ai: getConfig().ai });
  return new Response(body, {
    headers: { 'content-type': 'text/plain; charset=utf-8' },
  });
};
