import type { APIRoute } from 'astro';
import { brandImage } from '../../features/brand/images';

export const prerender = false;

/**
 * GET /brand/<file> — the SolistaShop images of the e-mails (ticket #350).
 *
 * An e-mail keeps the address of its image for as long as someone keeps the
 * e-mail, so the address is fixed and on the shop's own domain: never an
 * `/_astro/` file, whose name changes with its bytes and is gone after the
 * next deploy, and never a third party's server, which would learn who opens
 * the shop's e-mails. A week of cache: a changed icon reaches every inbox
 * within one. Anonymous, like the mail client's image proxy that asks for it;
 * the middleware reads no setting for it.
 */
const CACHE_CONTROL = 'public, max-age=604800';

export const GET: APIRoute = ({ params }) => {
  const bytes = brandImage(params.file ?? '');
  if (!bytes) return new Response('Not found', { status: 404 });
  return new Response(bytes, {
    headers: {
      'content-type': 'image/png',
      'content-length': String(bytes.byteLength),
      'cache-control': CACHE_CONTROL,
    },
  });
};
