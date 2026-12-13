import type { D1Database } from '@cloudflare/workers-types';
import { slotKey } from './slots.ts';

/**
 * A slot's places in D1 (migration 0076, ADR 0042). The rule is `./slots.ts`;
 * this file counts what is taken.
 *
 * A place is a paid order of the slot that is not fully refunded, or a
 * reservation still holding it: counted from those rows, never kept in a
 * counter that a crashed checkout could leave off by one, as a discount
 * code's uses are (features/discounts/db.ts). Both tables are indexed on the
 * slot, so a count reads the slot's own rows, never the order history
 * (test/integration/history-reads.mjs).
 */

/** The reservation statuses whose slot is still spoken for. */
export const SLOT_HOLDING_STATUSES = "('active', 'payment_pending')";

/** The SQL that counts one slot's places, for `?` bound twice to day, slot and rate. */
export const SLOT_TAKEN_SQL = `((SELECT COUNT(*) FROM orders
     WHERE fulfillment_date = ? AND fulfillment_slot = ? AND fulfillment_rate = ? AND status <> 'refunded')
  + (SELECT COUNT(*) FROM checkout_reservations
     WHERE fulfillment_date = ? AND fulfillment_slot = ? AND fulfillment_rate = ? AND status IN ${SLOT_HOLDING_STATUSES}))`;

/** The slot a checkout holds: what the reservation writes, and its limit. */
export interface HeldSlot {
  /** The label of the rate whose calendar it is. */
  rate: string;
  day: string;
  range: string;
  /** The calendar's places per slot; null: no limit, so no guard. */
  perSlot: number | null;
}

/** The six values SLOT_TAKEN_SQL takes, in order. */
export function slotTakenBindings(slot: Pick<HeldSlot, 'rate' | 'day' | 'range'>): string[] {
  return [slot.day, slot.range, slot.rate, slot.day, slot.range, slot.rate];
}

/** The places taken in a rate's slots from `first` to `last`, by slot key. */
export async function takenSlots(
  db: D1Database,
  rate: string,
  first: string,
  last: string,
): Promise<Map<string, number>> {
  const { results } = await db
    .prepare(
      `SELECT day, range, COUNT(*) AS n FROM (
         SELECT fulfillment_date AS day, fulfillment_slot AS range FROM orders
          WHERE fulfillment_date BETWEEN ? AND ? AND fulfillment_rate = ? AND status <> 'refunded'
         UNION ALL
         SELECT fulfillment_date, fulfillment_slot FROM checkout_reservations
          WHERE fulfillment_date BETWEEN ? AND ? AND fulfillment_rate = ? AND status IN ${SLOT_HOLDING_STATUSES}
       ) GROUP BY day, range`,
    )
    .bind(first, last, rate, first, last, rate)
    .all<{ day: string; range: string; n: number }>();
  return new Map(results.map((row) => [slotKey(row.day, row.range), row.n]));
}

/**
 * Whether a slot a checkout was refused with still has a place. After
 * `reserveInventory()` returns false with a slot, this tells a slot taken
 * meanwhile from stock that ran out.
 */
export async function slotStillFree(db: D1Database, slot: HeldSlot): Promise<boolean> {
  if (slot.perSlot === null) return true;
  const row = await db
    .prepare(`SELECT ${SLOT_TAKEN_SQL} AS n`)
    .bind(...slotTakenBindings(slot))
    .first<{ n: number }>();
  return (row?.n ?? 0) < slot.perSlot;
}
