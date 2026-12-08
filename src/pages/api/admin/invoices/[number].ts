import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { getDocumentByNumber } from '../../../../features/invoices/db.ts';
import { invoicePdfResponse } from '../../../../features/invoices/files.ts';
import { isDocumentNumber } from '../../../../features/invoices/number.ts';

export const prerender = false;

/**
 * The PDF of an issued invoice or credit note, for the merchant (ADR 0036):
 * drawn from the row's frozen document, the bytes the buyer received.
 * Behind the admin gate like every route under /api/admin.
 */
export const GET: APIRoute = async ({ params }) => {
  const number = params.number;
  if (!isDocumentNumber(number)) return new Response('Not found', { status: 404 });
  const row = await getDocumentByNumber(env.DB, number);
  return (row && invoicePdfResponse(row)) || new Response('Not found', { status: 404 });
};
