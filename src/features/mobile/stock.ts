import type { D1Database } from '@cloudflare/workers-types';
import { visibleStockChanged, type StockTransitionPurger } from '../products/stock.ts';
import { adjustStock, parseStockAdjustment } from '../products/stockAdjust.ts';
import { countStock, readShownStock, type StockRow } from '../products/stockCount.ts';
import { parseCount } from './form.ts';

/**
 * The phone's two stock gestures (ADR 0037, ticket #290), for a product or
 * one of its variants, neither of which writes a sale back:
 *
 * - « ajuster » adds a difference in one statement (`adjustStock()`);
 * - « compter » writes a figure only if the stock is still the one shown
 *   (`countStock()`, the function the product form uses since ticket #292).
 *
 * The product's page is purged when the level a shopper sees changes —
 * in stock, low, sold out; a variant's available or not — exactly as after a
 * sale, through the same purger. Within a level nothing a cached page shows
 * has moved.
 *
 * Explicit `.ts` imports and the database passed in: the integration suite
 * loads this module directly, beside a real reservation.
 */

export type StockGesture =
  | { mode: 'adjust'; delta: number }
  | { mode: 'count'; shown: number; counted: number };

export type StockGestureResult =
  | { status: 'adjusted'; before: number; stock: number }
  /** The figure counted is the one shown: nothing written, a sale since kept. */
  | { status: 'unchanged' }
  | { status: 'written'; stock: number }
  /** The stock moved since it was shown (a sale, a cart): nothing written. */
  | { status: 'conflict'; current: number }
  | { status: 'gone' };

export type StockGestureInput =
  | { gesture: StockGesture }
  | { error: 'adjustment' | 'count' | 'shown' | 'mode' };

/**
 * The form a stock card posts: `mode=adjust` with `delta` (« +5 », « −1 »),
 * or `mode=count` with `counted` and the `shown` value it displayed.
 */
export function parseStockGesture(form: FormData): StockGestureInput {
  const mode = form.get('mode');
  if (mode === 'adjust') {
    const delta = parseStockAdjustment(form.get('delta'));
    return delta === null ? { error: 'adjustment' } : { gesture: { mode: 'adjust', delta } };
  }
  if (mode === 'count') {
    const rawCount = form.get('counted');
    // Blank is not a count of zero here: a « compter » sent empty is a slip.
    const counted = typeof rawCount === 'string' && rawCount.trim() !== '' ? parseCount(rawCount) : null;
    if (counted === null) return { error: 'count' };
    const shown = readShownStock(form.get('shown'));
    if (shown === null) return { error: 'shown' };
    return { gesture: { mode: 'count', shown, counted } };
  }
  return { error: 'mode' };
}

export async function applyStockGesture(
  db: D1Database,
  target: { row: StockRow; productPublicId: string },
  gesture: StockGesture,
  purge: StockTransitionPurger,
): Promise<StockGestureResult> {
  const variant = target.row.kind === 'variant';
  const purgeIfVisible = async (before: number, after: number) => {
    if (visibleStockChanged(variant, before, after)) await purge([target.productPublicId]);
  };

  if (gesture.mode === 'adjust') {
    const result = await adjustStock(db, target.row, gesture.delta);
    if (result.status === 'adjusted') await purgeIfVisible(result.before, result.stock);
    return result;
  }

  const result = await countStock(db, target.row, gesture.shown, gesture.counted);
  if (result.status === 'unchanged') return result;
  if (result.status === 'written') await purgeIfVisible(gesture.shown, result.stock);
  return result;
}
