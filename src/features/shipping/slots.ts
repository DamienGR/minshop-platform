/**
 * The slots a rate's calendar offers, and the judgement of the one a buyer
 * picked (ADR 0042). Pure: a calendar, the shop's time zone, the places
 * already taken and the time given — no clock read here, so every case is a
 * test (daylight saving, a closed day, a delay that crosses one, the horizon,
 * a full slot).
 *
 * A slot is named by its day and its range, 'YYYY-MM-DD HH:MM-HH:MM', in the
 * shop's time zone: the value /checkout posts, the JSON API's
 * `fulfillment_slot`, and the key the places taken are counted by.
 */

import { calendarDate, formatDateTime, zonedInstant } from '../i18n/format.ts';
import { t } from '../i18n/index.ts';
import { clockOf, isCalendarDay, minutesOf, rangeMinutes, type RateCalendar } from './calendar.ts';

export interface SlotClock {
  /** The time the judgement is made at, epoch ms. */
  now: number;
  timeZone: string;
  /** Places taken, by slot key. Absent: none. */
  taken?: ReadonlyMap<string, number>;
}

export interface Slot {
  /** 'YYYY-MM-DD HH:MM-HH:MM'. */
  key: string;
  day: string;
  /** 'HH:MM-HH:MM'. */
  range: string;
  from: string;
  to: string;
  startsAt: number;
  /** Places left; null when the calendar sets no limit. */
  remaining: number | null;
  full: boolean;
}

export interface SlotDay {
  day: string;
  slots: Slot[];
}

export type SlotRefusal = 'unknown' | 'past' | 'closed' | 'full';

const KEY = /^(\d{4}-\d{2}-\d{2}) ((\d{2}:\d{2})-(\d{2}:\d{2}))$/;

export function slotKey(day: string, range: string): string {
  return `${day} ${range}`;
}

/** A posted slot, read; null when it is not shaped like one. */
export function parseSlotKey(value: unknown): { day: string; range: string } | null {
  if (typeof value !== 'string') return null;
  const match = KEY.exec(value.trim());
  if (!match || !isCalendarDay(match[1]) || !rangeMinutes(match[2])) return null;
  return { day: match[1]!, range: match[2]! };
}

/** `day` moved by `count` days. */
export function addDays(day: string, count: number): string {
  const [year, month, date] = day.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(year, month - 1, date + count)).toISOString().slice(0, 10);
}

/** Monday 0 … Sunday 6. */
function weekdayOf(day: string): number {
  const [year, month, date] = day.split('-').map(Number) as [number, number, number];
  return (new Date(Date.UTC(year, month - 1, date)).getUTCDay() + 6) % 7;
}

/** The ranges `day`'s opening hours are cut into; none on a closed day. */
export function dayRanges(calendar: RateCalendar, day: string): string[] {
  if (calendar.closed.includes(day)) return [];
  const ranges: string[] = [];
  for (const opening of calendar.week[weekdayOf(day)] ?? []) {
    const minutes = rangeMinutes(opening);
    if (!minutes) continue;
    // A slot fits whole: the end of a range shorter than a slot is not offered.
    for (let from = minutes[0]; from + calendar.slotMinutes <= minutes[1]; from += calendar.slotMinutes) {
      ranges.push(`${clockOf(from)}-${clockOf(from + calendar.slotMinutes)}`);
    }
  }
  return ranges;
}

/** The days a calendar can offer from `clock.now`: today to its horizon. */
export function slotWindow(calendar: RateCalendar, clock: Pick<SlotClock, 'now' | 'timeZone'>): { first: string; last: string } {
  const first = calendarDate(new Date(clock.now), clock.timeZone);
  return { first, last: addDays(first, calendar.horizonDays) };
}

function slotOf(calendar: RateCalendar, day: string, range: string, clock: SlotClock): Slot {
  const [from, to] = range.split('-') as [string, string];
  const key = slotKey(day, range);
  const taken = clock.taken?.get(key) ?? 0;
  const remaining = calendar.perSlot === null ? null : Math.max(0, calendar.perSlot - taken);
  return {
    key,
    day,
    range,
    from,
    to,
    startsAt: zonedInstant(day, minutesOf(from), clock.timeZone),
    remaining,
    full: remaining === 0,
  };
}

/** The earliest a slot may start: now, plus the preparation delay. */
function earliest(calendar: RateCalendar, clock: SlotClock): number {
  return clock.now + calendar.leadHours * 3_600_000;
}

/**
 * Every slot still to come within the horizon, by day, full ones included
 * (/checkout shows them, not to be picked). A day with nothing left is left
 * out.
 */
export function slotDays(calendar: RateCalendar, clock: SlotClock): SlotDay[] {
  const { first } = slotWindow(calendar, clock);
  const from = earliest(calendar, clock);
  const days: SlotDay[] = [];
  for (let offset = 0; offset <= calendar.horizonDays; offset += 1) {
    const day = addDays(first, offset);
    const slots = dayRanges(calendar, day)
      .map((range) => slotOf(calendar, day, range, clock))
      .filter((slot) => slot.startsAt >= from);
    if (slots.length > 0) days.push({ day, slots });
  }
  return days;
}

/** Whether a calendar has any slot left to pick. */
export function hasFreeSlot(calendar: RateCalendar, clock: SlotClock): boolean {
  return slotDays(calendar, clock).some((day) => day.slots.some((slot) => !slot.full));
}

/**
 * The slot a buyer picked, judged now: past (or inside the preparation
 * delay), closed (a closed day, past the horizon, or not one of the day's
 * slots), or full. The server's judgement before the stock hold, and the
 * JSON API's.
 */
export function judgeSlot(
  calendar: RateCalendar,
  value: unknown,
  clock: SlotClock,
): { ok: true; slot: Slot } | { ok: false; reason: SlotRefusal } {
  const parsed = parseSlotKey(value);
  if (!parsed) return { ok: false, reason: 'unknown' };
  const { first, last } = slotWindow(calendar, clock);
  if (parsed.day < first) return { ok: false, reason: 'past' };
  if (parsed.day > last || !dayRanges(calendar, parsed.day).includes(parsed.range)) {
    return { ok: false, reason: 'closed' };
  }
  const slot = slotOf(calendar, parsed.day, parsed.range, clock);
  if (slot.startsAt < earliest(calendar, clock)) return { ok: false, reason: 'past' };
  if (slot.full) return { ok: false, reason: 'full' };
  return { ok: true, slot };
}

/** When a slot begins, epoch ms. */
export function slotStart(day: string, range: string, timeZone: string): number {
  return zonedInstant(day, minutesOf(range.slice(0, 5)), timeZone);
}

/**
 * Whether an order paid at `paidAt` (UTC 'YYYY-MM-DD HH:MM:SS', as D1 stamps
 * it) was paid after its slot began: a bank transfer that came late, which
 * the shop cashes and the admin flags (ADR 0042, point 7).
 */
export function paidAfterSlot(paidAt: string, day: string, range: string, timeZone: string): boolean {
  const paid = Date.parse(`${paidAt.replace(' ', 'T')}Z`);
  return Number.isFinite(paid) && paid > slotStart(day, range, timeZone);
}

// ── How a slot reads ─────────────────────────────────────────────────────────

/** '08:30' → '8 h 30', '10:00' → '10 h': French clock times, no-break spaces. */
export function clockLabel(clock: string): string {
  const [hours, minutes] = clock.split(':') as [string, string];
  const hour = String(Number(hours));
  return minutes === '00' ? `${hour} h` : `${hour} h ${minutes}`;
}

/** 'YYYY-MM-DD' → « mardi 24 décembre 2026 ». */
export function dayLabel(day: string, withYear = true): string {
  const [year, month, date] = day.split('-').map(Number) as [number, number, number];
  return formatDateTime(
    new Date(Date.UTC(year, month - 1, date, 12)),
    { weekday: 'long', day: 'numeric', month: 'long', ...(withYear && { year: 'numeric' }) },
    'UTC',
  );
}

/** 'HH:MM-HH:MM' → « de 10 h à 11 h ». */
export function rangeLabel(range: string): string {
  const [from, to] = range.split('-') as [string, string];
  return t('slot.range', { de: clockLabel(from), a: clockLabel(to) });
}

/**
 * An order's day and slot as the buyer, the merchant and the invoice read
 * them: « jeudi 24 décembre 2026, de 10 h à 11 h ». Null for an order without.
 */
export function slotLabel(day: string | null | undefined, range: string | null | undefined): string | null {
  if (!day || !range || !isCalendarDay(day) || !rangeMinutes(range)) return null;
  return t('slot.label', { jour: dayLabel(day), creneau: rangeLabel(range) });
}

/**
 * The sentence an order's page, its e-mails and its invoice give the slot:
 * « Retrait prévu : … » for a pickup, « Livraison prévue : … » otherwise.
 * Null for an order without.
 */
export function orderSlotSentence(order: {
  delivery_method: string | null;
  fulfillment_date: string | null;
  fulfillment_slot: string | null;
}): string | null {
  const label = slotLabel(order.fulfillment_date, order.fulfillment_slot);
  if (!label) return null;
  return t(order.delivery_method === 'pickup' ? 'slot.pickup' : 'slot.delivery', { creneau: label });
}
