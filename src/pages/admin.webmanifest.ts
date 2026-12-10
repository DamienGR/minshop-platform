import type { APIRoute } from 'astro';
import { getConfig } from '../config';
import { MANIFEST_ICONS } from '../features/mobile/icons';
import { webManifest } from '../features/mobile/manifest';

export const prerender = false;

/**
 * GET /admin.webmanifest — what makes the admin's « Mobile » section
 * installable on a phone (ADR 0037, ticket #290).
 *
 * Beside `/admin/`, not under it: a browser asks for a manifest without the
 * admin's cookie, so it stands outside the door, and says nothing but the
 * shop's name. The middleware loads the settings for it as for an admin page.
 */
export const GET: APIRoute = ({ locals }) => {
  const storeName = locals.settings?.storeName ?? getConfig().storeName;
  return new Response(JSON.stringify(webManifest(storeName, MANIFEST_ICONS)), {
    headers: {
      'content-type': 'application/manifest+json; charset=utf-8',
      'cache-control': 'private, no-cache',
    },
  });
};
