/**
 * A series picks up after its archive, never under it (ADR 0036).
 *
 * A database brought back to an earlier moment — `shopctl restore`, or D1's
 * Time Travel — no longer holds the documents issued since. Their buyers do,
 * and so does the archive under `invoices/` in the private files bucket, which
 * the cron writes a few minutes after each one (files.ts). Before the shop
 * numbers again, it reads that archive and sets, for every series the archive
 * has gone further in, a floor (`invoice_floors`, migration 0068) that every
 * allocation takes the higher of (issue.ts, credit.ts). A number given to a
 * buyer is never given again.
 *
 * The restore asks for this pass by writing the setting `invoice_floors_pending`
 * (a Time Travel, by the runbook's one command). The pass reads the archive
 * once, writes the floors and clears the setting in one batch; the paid order
 * and the refund that come first run it themselves (context.ts), and the cron
 * runs it otherwise. A pass that cannot read the archive leaves the setting:
 * nothing is numbered until one can.
 *
 * Takes the database and the storage as parameters, like files.ts.
 */
import type { D1Database } from '@cloudflare/workers-types';
import type { StorageProvider } from '../storage/provider';
import { isDocumentNumber } from './number.ts';

/** The setting a restore writes to ask for the pass. */
export const FLOORS_PENDING_KEY = 'invoice_floors_pending';

/** Where the archive keeps the documents. */
const ARCHIVE_PREFIX = 'invoices/';

/** Pages of a thousand keys read at most: two keys a document, half a million documents. */
const MAX_PAGES = 1000;

/** A key of the archive as the series and rank of its document, or null for any other key. */
export function archivedRank(key: string): { series: string; seq: number } | null {
  const match = /^invoices\/(.+)\.(?:pdf|json)$/.exec(key);
  if (!match || !isDocumentNumber(match[1])) return null;
  const number = match[1];
  const at = number.lastIndexOf('-');
  return { series: number.slice(0, at), seq: Number(number.slice(at + 1)) };
}

/** The highest rank each series reaches among these keys. */
export function seriesEnds(keys: Iterable<string>): Map<string, number> {
  const ends = new Map<string, number>();
  for (const key of keys) {
    const rank = archivedRank(key);
    if (rank && rank.seq > (ends.get(rank.series) ?? 0)) ends.set(rank.series, rank.seq);
  }
  return ends;
}

/** Whether a restore asked for the pass and it has not run yet. */
export async function floorsPending(db: D1Database): Promise<boolean> {
  const row = await db.prepare('SELECT 1 AS pending FROM settings WHERE key = ?').bind(FLOORS_PENDING_KEY).first();
  return row !== null;
}

/**
 * Read the archive and set the floors it calls for, then clear the request.
 * Returns the floors written: the series the archive had gone further in than
 * the database, and the rank it had reached.
 */
export async function reconcileFloors(
  db: D1Database,
  storage: StorageProvider,
): Promise<Array<{ series: string; seq: number }>> {
  const keys: string[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    const listed = await storage.list(ARCHIVE_PREFIX, cursor);
    keys.push(...listed.keys);
    cursor = listed.cursor;
    if (!cursor) break;
  }
  if (cursor) throw new Error('The invoices archive is longer than one pass reads.');

  const known = await db
    .prepare(
      `SELECT series, MAX(seq) AS seq FROM (
         SELECT series, seq FROM invoices
         UNION ALL
         SELECT series, seq FROM invoice_floors
       ) GROUP BY series`,
    )
    .all<{ series: string; seq: number }>();
  const reached = new Map((known.results ?? []).map((row) => [row.series, Number(row.seq)]));
  const floors = [...seriesEnds(keys)]
    .filter(([series, seq]) => seq > (reached.get(series) ?? 0))
    .map(([series, seq]) => ({ series, seq }))
    .sort((a, b) => a.series.localeCompare(b.series));

  await db.batch([
    ...floors.map((floor) =>
      db
        .prepare(
          `INSERT INTO invoice_floors (series, seq) VALUES (?, ?)
             ON CONFLICT(series) DO UPDATE SET seq = MAX(seq, excluded.seq)`,
        )
        .bind(floor.series, floor.seq),
    ),
    db.prepare('DELETE FROM settings WHERE key = ?').bind(FLOORS_PENDING_KEY),
  ]);
  return floors;
}
