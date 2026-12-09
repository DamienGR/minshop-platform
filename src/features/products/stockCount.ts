import type { D1Database } from '@cloudflare/workers-types';

/**
 * The « compter » gesture of ADR 0037: a stock the merchant typed is written
 * only if the stock is still the one they were shown (ticket #292).
 *
 * Checkout moves stock on its own: a reservation takes its units when the buyer
 * pays (`orders/reservations.ts`), a released one gives them back. A form that
 * writes back the value it displayed when it opened therefore undoes whatever
 * happened while it was open: a sale comes back as a unit the shop does not
 * have, a cart's hold that was overwritten comes back twice when it is
 * released. Two rules close that:
 *
 * - a stock the merchant did not change is not written at all — the common
 *   save, a description or a price corrected, no longer touches it;
 * - a changed one is written in ONE statement guarded on the value shown,
 *   never a read then a write. When it no longer holds, nothing is written and
 *   the caller is told the stock as it now is: the merchant decides, rather
 *   than the store guessing whether « 8 » meant « I counted 8 » or « I
 *   received 3 ».
 *
 * One function for the product form, its variants and the phone's « compter »
 * (ticket #290). No `cloudflare:workers` import: the database is passed in, so
 * test/integration/stock-count.mjs runs the real statements beside a real
 * reservation.
 */

export type StockRow = { kind: 'product' | 'variant'; id: number };

export type StockCountResult =
  /** The value typed is the value shown: nothing written. */
  | { status: 'unchanged' }
  | { status: 'written'; stock: number }
  /** The stock moved since it was shown: nothing written. */
  | { status: 'conflict'; current: number }
  /** The row is gone (a deleted product or variant): nothing written. */
  | { status: 'gone' };

/**
 * The stock a form says it showed: a non-negative integer, or null when the
 * form sent none (a page opened before this rule shipped, or a new variant,
 * which had no stock to show).
 */
export function readShownStock(raw: unknown): number | null {
  if (typeof raw !== 'string' || raw.trim() === '') return null;
  const value = Number(raw.trim());
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

// Interpolated table names come from this closed map, never from the caller.
const TABLE = { product: 'products', variant: 'product_variants' } as const;

/**
 * Count one stock: write `counted` if the row still holds `shown`.
 *
 * The conflict's figure is read after the guarded write missed. It can be
 * stale by the time the merchant reads it — another sale — and that costs
 * nothing: the next save is guarded on it the same way.
 */
export async function countStock(
  db: D1Database,
  row: StockRow,
  shown: number,
  counted: number,
): Promise<StockCountResult> {
  if (counted === shown) return { status: 'unchanged' };
  const table = TABLE[row.kind];
  const written = await db
    .prepare(`UPDATE ${table} SET stock = ?1 WHERE id = ?2 AND stock = ?3`)
    .bind(counted, row.id, shown)
    .run();
  if ((written.meta?.changes ?? 0) > 0) return { status: 'written', stock: counted };
  const current = await db
    .prepare(`SELECT stock FROM ${table} WHERE id = ?1`)
    .bind(row.id)
    .first<{ stock: number }>();
  return current ? { status: 'conflict', current: current.stock } : { status: 'gone' };
}
