import type { D1Database } from '@cloudflare/workers-types';
import type { StockRow } from './stockCount.ts';

/**
 * The « ajuster » gesture of ADR 0037 (ticket #290): « +5 reçus », « −1 cassé ».
 *
 * A difference, never a figure: the stock becomes `MAX(0, stock + delta)` in
 * ONE statement, so a sale or a cart's hold that lands in between is kept
 * whatever the merchant saw. Its sibling « compter » (`countStock()`) is the
 * gesture for a figure, guarded on the value shown.
 *
 * No `cloudflare:workers` import: the database is passed in, so
 * test/integration/mobile.mjs runs the real statements beside a real
 * reservation.
 */

/** Larger than any stock a shop holds, smaller than a typo that adds zeros. */
export const MAX_STOCK_ADJUSTMENT = 100_000;

/**
 * An adjustment as typed: « +5 », « 5 », « -1 », or « −1 » with the minus sign
 * a French keyboard offers. Null for zero, a fraction, or anything else: an
 * adjustment that changes nothing is a mistake to point out, not a save.
 */
export function parseStockAdjustment(raw: unknown): number | null {
  if (typeof raw !== 'string') return null;
  const compact = raw.replace(/[\s  ]/g, '').replace(/[−–]/g, '-');
  if (!/^[+-]?\d{1,7}$/.test(compact)) return null;
  const value = Number(compact);
  if (value === 0 || Math.abs(value) > MAX_STOCK_ADJUSTMENT) return null;
  return value;
}

export type StockAdjustResult =
  /** `before` and `stock` are read in the transaction that wrote it. */
  | { status: 'adjusted'; before: number; stock: number }
  /** The row is gone (a deleted product or variant): nothing written. */
  | { status: 'gone' };

// Interpolated table names come from this closed map, never from the caller.
const TABLE = { product: 'products', variant: 'product_variants' } as const;

/**
 * Add `delta` to one stock, never below zero.
 *
 * The read beside the write is in the same batch — one transaction — and only
 * reports: whether the visible level changed (the cache to purge) and what
 * the merchant now has. The write does not depend on it.
 */
export async function adjustStock(db: D1Database, row: StockRow, delta: number): Promise<StockAdjustResult> {
  const table = TABLE[row.kind];
  const [before, after] = await db.batch<{ stock: number }>([
    db.prepare(`SELECT stock FROM ${table} WHERE id = ?1`).bind(row.id),
    db.prepare(`UPDATE ${table} SET stock = MAX(0, stock + ?1) WHERE id = ?2 RETURNING stock`).bind(delta, row.id),
  ]);
  const was = before?.results?.[0]?.stock;
  const now = after?.results?.[0]?.stock;
  if (typeof was !== 'number' || typeof now !== 'number') return { status: 'gone' };
  return { status: 'adjusted', before: was, stock: now };
}
