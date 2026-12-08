import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { getConfig } from '../../../config';
import { calendarDate } from '../../../features/i18n/format';
import { journalCsv, listJournal } from '../../../features/invoices/journal';

export const prerender = false;

// GET /admin/invoices/journal.csv?annee=2027 — the sales journal of a year
// (ADR 0036): every invoice and credit note issued in it, credit notes
// negative. The current year in the shop's time zone when none is asked.
export const GET: APIRoute = async ({ url, locals }) => {
  const timeZone = locals.settings?.timeZone ?? getConfig().timeZone;
  const asked = Number(url.searchParams.get('annee'));
  const year = Number.isInteger(asked) && asked >= 2000 && asked <= 9999 ? asked : Number(calendarDate(new Date(), timeZone).slice(0, 4));
  const csv = journalCsv(await listJournal(env.DB, year));
  return new Response(csv, {
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="journal-des-ventes-${year}.csv"`,
      'cache-control': 'private, no-store',
    },
  });
};
