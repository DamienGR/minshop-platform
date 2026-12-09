import type { D1Database } from '@cloudflare/workers-types';
// Explicit .ts: test/integration/media-metadata-pass.mjs loads this module
// through Node's type stripping, which does not resolve extensionless imports.
import { queryHref } from '../../pagination.ts';
import { logSafe } from '../observability/logSafe.ts';
import type { StorageProvider } from '../storage/provider.ts';
import type { Media } from './db.ts';
import { stripImageMetadata } from './metadata.ts';
import { moveToNewKey } from './optimize.ts';
import { sniffImageMime } from './sniff.ts';
import { exactBuffer, mediaKeyFor } from './upload.ts';

/**
 * The photos stored before ticket #291 kept their metadata, the place they
 * were taken included, and `/images/*` serves them to anyone. Médias reads
 * them once and counts what they carry (« Vérifier les photos »), then stores
 * each one again without it (« Retirer ces informations »).
 *
 * Under a NEW key, as « Optimiser » does and for the same reasons (invariant
 * 10, `optimize.ts`): the address is served immutable, and the backups seal an
 * object once per key. The row and every reference move in one batch guarded
 * on the row, the old object goes last, and the first key stays in
 * `media.source_key`, which is how `shopctl catalog` still recognises the
 * photo: its key is the hash of the file as it was received.
 *
 * No `cloudflare:workers` import: the database and the storage are passed in,
 * so the integration suite runs the real statements.
 */

/** What `media.metadata` records (migration 0069). NULL: never read. */
export type MediaMetadataState = 'clean' | 'location' | 'other' | 'unreadable';

/**
 * Photos per request of a pass. Reading one means holding its file in the
 * Worker (up to 5 Mo) and walking it; cleaning one costs six D1 statements,
 * as an optimization does: five keeps both passes within one invocation's
 * budget on the Free plan.
 */
export const METADATA_BATCH = 5;

/**
 * Only keys under `media/`, as « Optimiser » (`OPTIMIZABLE_SQL`): a page names
 * a photo by its address, and the move rewrites `/<key>` in its body, which is
 * safe only for keys no other text contains.
 */
const IN_LIBRARY = `substr(image_key, 1, 6) = 'media/'`;

export type MetadataPass = 'check' | 'clean';

/** The rows each pass reaches, as a WHERE clause. */
export const PASS_SQL: Readonly<Record<MetadataPass, string>> = {
  check: `metadata IS NULL AND ${IN_LIBRARY}`,
  clean: `metadata IN ('location', 'other') AND ${IN_LIBRARY}`,
};

/** What Médias says about the library. */
export interface MetadataSummary {
  /** Never read: stored before ticket #291. */
  unchecked: number;
  location: number;
  other: number;
  unreadable: number;
}

export async function metadataSummary(db: D1Database): Promise<MetadataSummary> {
  const row = await db
    .prepare(
      `SELECT COALESCE(SUM(metadata IS NULL), 0) AS unchecked,
              COALESCE(SUM(metadata = 'location'), 0) AS location,
              COALESCE(SUM(metadata = 'other'), 0) AS other,
              COALESCE(SUM(metadata = 'unreadable'), 0) AS unreadable
         FROM media WHERE ${IN_LIBRARY}`,
    )
    .first<MetadataSummary>();
  return {
    unchecked: row?.unchecked ?? 0,
    location: row?.location ?? 0,
    other: row?.other ?? 0,
    unreadable: row?.unreadable ?? 0,
  };
}

/**
 * The next photos of a pass, after the row id the previous request stopped at:
 * a photo that fails is not marked, and the cursor is what ends the pass.
 */
export async function listForPass(
  db: D1Database,
  pass: MetadataPass,
  afterId: number,
  limit: number,
): Promise<Media[]> {
  const { results } = await db
    .prepare(`SELECT * FROM media WHERE ${PASS_SQL[pass]} AND id > ?1 ORDER BY id LIMIT ?2`)
    .bind(afterId, limit)
    .all<Media>();
  return results ?? [];
}

/** Photos a pass has still to reach. */
export async function countForPassAfter(db: D1Database, pass: MetadataPass, afterId: number): Promise<number> {
  const row = await db
    .prepare(`SELECT COUNT(*) AS count FROM media WHERE ${PASS_SQL[pass]} AND id > ?1`)
    .bind(afterId)
    .first<{ count: number }>();
  return row?.count ?? 0;
}

/**
 * The media row's half of a cleaning. Binds (old key, new key, size, type).
 * Dimensions and orientation do not change: only what the pixels do not need
 * was taken out. The type is the one the bytes say, as the object is stored.
 */
export const METADATA_MOVE_SQL = `UPDATE media
    SET image_key = ?2,
        size_bytes = ?3,
        mime_type = ?4,
        source_key = COALESCE(source_key, ?1),
        metadata = 'clean'
  WHERE image_key = ?1`;

/** A state recorded on a row still at that key; a row that moved meanwhile is left alone. */
async function mark(db: D1Database, key: string, state: MediaMetadataState): Promise<void> {
  await db.prepare('UPDATE media SET metadata = ?2 WHERE image_key = ?1').bind(key, state).run();
}

function logFailure(key: string, reason: string, error?: unknown): void {
  console.error(
    JSON.stringify({
      event: 'media_metadata_failed',
      key,
      reason,
      ...(error === undefined ? {} : { message: logSafe(error) }),
    }),
  );
}

/** What a pass did with one photo. */
export type MetadataResult =
  /** Read, and its state recorded. */
  | { status: 'checked'; state: MediaMetadataState }
  /** Stored again without its metadata, under `newKey`. */
  | { status: 'cleaned'; oldKey: string; newKey: string }
  /** Found unreadable by the cleaning: recorded, left as it is. */
  | { status: 'unreadable' }
  /** Not (or no longer) for this pass, or found clean: nothing moved. */
  | { status: 'skipped' }
  /** Nothing changed; the next pass offers it again. */
  | { status: 'failed'; reason: 'missing' | 'conflict' };

async function readStored(storage: StorageProvider, key: string): Promise<Uint8Array | null> {
  const stored = await storage.get(key);
  if (!stored) {
    logFailure(key, 'missing');
    return null;
  }
  return new Uint8Array(await new Response(stored.body).arrayBuffer());
}

/** « Vérifier » one photo: read it through, record what it carries. */
export async function checkStoredMedia(
  db: D1Database,
  storage: StorageProvider,
  media: Media,
): Promise<MetadataResult> {
  if (media.metadata != null || !media.image_key.startsWith('media/')) return { status: 'skipped' };
  const bytes = await readStored(storage, media.image_key);
  if (!bytes) return { status: 'failed', reason: 'missing' };
  const stripped = stripImageMetadata(bytes);
  const state: MediaMetadataState = !stripped
    ? 'unreadable'
    : !stripped.changed
      ? 'clean'
      : stripped.location
        ? 'location'
        : 'other';
  await mark(db, media.image_key, state);
  return { status: 'checked', state };
}

/** « Retirer ces informations » from one photo, moved by `moveToNewKey()`. */
export async function cleanStoredMedia(
  db: D1Database,
  storage: StorageProvider,
  media: Media,
): Promise<MetadataResult> {
  if ((media.metadata !== 'location' && media.metadata !== 'other') || !media.image_key.startsWith('media/')) {
    return { status: 'skipped' };
  }
  const oldKey = media.image_key;
  const bytes = await readStored(storage, oldKey);
  if (!bytes) return { status: 'failed', reason: 'missing' };
  const stripped = stripImageMetadata(bytes);
  if (!stripped) {
    await mark(db, oldKey, 'unreadable');
    return { status: 'unreadable' };
  }
  if (!stripped.changed) {
    await mark(db, oldKey, 'clean');
    return { status: 'skipped' };
  }

  // The type the bytes say (invariant 13), not the one the row was given.
  const type = sniffImageMime(stripped.bytes) ?? media.mime_type ?? 'application/octet-stream';
  const newKey = mediaKeyFor(new File([], 'photo', { type }));
  const moved = await moveToNewKey(
    db,
    storage,
    {
      oldKey,
      newKey,
      body: exactBuffer(stripped.bytes),
      type,
      mediaMove: db.prepare(METADATA_MOVE_SQL).bind(oldKey, newKey, stripped.bytes.byteLength, type),
    },
    { conflict: (error) => logFailure(oldKey, 'conflict', error), orphanEvent: 'media_metadata_orphan' },
  );
  if (!moved) return { status: 'failed', reason: 'conflict' };
  return { status: 'cleaned', oldKey, newKey };
}

/** What a pass did, in the terms Médias reports. */
export interface MetadataTally {
  /** Read by « Vérifier », whatever was found. */
  checked: number;
  located: number;
  other: number;
  unreadable: number;
  cleaned: number;
  /** Missing from the bucket, or moved by someone else meanwhile. */
  missed: number;
}

const TALLY_FIELDS = ['checked', 'located', 'other', 'unreadable', 'cleaned', 'missed'] as const;

export function emptyMetadataTally(): MetadataTally {
  return { checked: 0, located: 0, other: 0, unreadable: 0, cleaned: 0, missed: 0 };
}

/** Add one result to a tally. A skipped photo counts nowhere. */
export function tallyMetadata(total: MetadataTally, result: MetadataResult): MetadataTally {
  switch (result.status) {
    case 'checked':
      return {
        ...total,
        checked: total.checked + 1,
        located: total.located + (result.state === 'location' ? 1 : 0),
        other: total.other + (result.state === 'other' ? 1 : 0),
        unreadable: total.unreadable + (result.state === 'unreadable' ? 1 : 0),
      };
    case 'unreadable':
      return { ...total, unreadable: total.unreadable + 1 };
    case 'cleaned':
      return { ...total, cleaned: total.cleaned + 1 };
    case 'failed':
      return { ...total, missed: total.missed + 1 };
    default:
      return total;
  }
}

/** A tally from a query string or a form; anything unreadable counts as zero. */
export function readMetadataTally(read: (name: string) => string | null): MetadataTally {
  const total = emptyMetadataTally();
  for (const field of TALLY_FIELDS) {
    const value = Number(read(field));
    total[field] = Number.isSafeInteger(value) && value > 0 ? value : 0;
  }
  return total;
}

/** The same tally as query parameters, carried from one request to the next. */
export function metadataTallyParams(total: MetadataTally): Record<string, string> {
  return Object.fromEntries(TALLY_FIELDS.map((field) => [field, String(total[field])]));
}

/** The pass a form or a query string names; anything else is none. */
export function readPass(value: unknown): MetadataPass | null {
  return value === 'check' || value === 'clean' ? value : null;
}

/**
 * Where Médias reports a pass: `running` has photos still ahead of its cursor
 * (« Continuer », or the page moving on by itself), `done` is the final count.
 */
export function metadataResultHref(report: {
  pass: MetadataPass;
  state: 'running' | 'done';
  total: MetadataTally;
  after?: number;
  remaining?: number;
}): string {
  return queryHref('/admin/media', {
    metadata: report.state,
    pass: report.pass,
    ...metadataTallyParams(report.total),
    after: report.state === 'running' ? report.after : undefined,
    remaining: report.state === 'running' ? report.remaining : undefined,
  });
}
