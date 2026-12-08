import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { isAccessToken } from '../../../../features/ids/token.ts';
import { resolveAccessToken } from '../../../../features/orders/guestAccess.ts';
import { getOrderByPublicId } from '../../../../features/orders/db.ts';
import { getOrderDocument } from '../../../../features/invoices/db.ts';
import { invoicePdfResponse } from '../../../../features/invoices/files.ts';
import { isDocumentNumber } from '../../../../features/invoices/number.ts';

export const prerender = false;

const NOT_FOUND = { status: 404, headers: { 'cache-control': 'private, no-store', 'referrer-policy': 'no-referrer' } };

/**
 * The buyer's copy of an invoice or a credit note of their order (ADR 0036),
 * reached from the order page by its access token only — a bare `ord_`
 * reference never opens it, like the downloads. A document of another order
 * is the same not-found as an unknown one.
 */
export const GET: APIRoute = async ({ params }) => {
  const { token, number } = params;
  if (!token || !isAccessToken(token) || !isDocumentNumber(number)) return new Response('Not found', NOT_FOUND);
  const access = await resolveAccessToken(env.DB, token);
  const order = access ? await getOrderByPublicId(env.DB, access.order_public_id) : null;
  if (!order) return new Response('Not found', NOT_FOUND);
  const row = await getOrderDocument(env.DB, order.id, number);
  return (row && invoicePdfResponse(row)) || new Response('Not found', NOT_FOUND);
};
