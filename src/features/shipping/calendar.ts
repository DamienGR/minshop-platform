/**
 * A rate's calendar (ADR 0042): when a pickup or a local delivery can be had,
 * as the merchant sets it in Admin → Livraison. Stored on the rate in the
 * shipping document (schema 8); `slots.ts` turns it into the slots /checkout
 * offers.
 *
 * Pure: the shape, its limits, and the editor's text for the hours and the
 * closed dates, read and printed back.
 */

export interface RateCalendar {
  /** Hours between the order and the start of the earliest slot. */
  leadHours: number;
  /** A slot's length, in minutes: the opening hours are cut into slots of it. */
  slotMinutes: number;
  /** Opening hours, Monday first: seven lists of 'HH:MM-HH:MM'. */
  week: string[][];
  /** Days the shop is closed, 'YYYY-MM-DD', in its own time zone. */
  closed: string[];
  /** The furthest day offered, in days after today. */
  horizonDays: number;
  /** Orders one slot takes; null: as many as come. */
  perSlot: number | null;
}

export const CALENDAR_LIMITS = {
  leadHours: 720,
  slotMinutes: { min: 15, max: 720, step: 15 },
  rangesPerDay: 3,
  slotsPerDay: 48,
  closed: 60,
  horizonDays: 90,
  perSlot: 999,
} as const;

/** The lengths the editor offers; any multiple of a quarter-hour reads. */
export const SLOT_LENGTHS = [15, 30, 60, 90, 120, 180, 240] as const;

export const WEEKDAYS = 7;

const RANGE = /^([01]\d|2[0-3]):([0-5]\d)-(([01]\d|2[0-3]):([0-5]\d)|24:00)$/;
const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** A slot length as the editor offers it: « 30 min », « 1 h 30 ». */
export function slotLengthLabel(minutes: number): string {
  if (minutes < 60) return `${minutes}\u00a0min`;
  const rest = minutes % 60;
  return rest === 0 ? `${minutes / 60}\u00a0h` : `${Math.floor(minutes / 60)}\u00a0h\u00a0${rest}`;
}

/** 'HH:MM' → minutes past midnight ('24:00' is the day's end). */
export function minutesOf(clock: string): number {
  const [hours, minutes] = clock.split(':').map(Number) as [number, number];
  return hours * 60 + minutes;
}

/** Minutes past midnight → 'HH:MM'. */
export function clockOf(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

/** Whether `day` is a real date written 'YYYY-MM-DD'. */
export function isCalendarDay(day: unknown): day is string {
  if (typeof day !== 'string') return false;
  const match = DAY.exec(day);
  if (!match) return false;
  const [year, month, date] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const probe = new Date(Date.UTC(year, month - 1, date));
  return probe.getUTCFullYear() === year && probe.getUTCMonth() === month - 1 && probe.getUTCDate() === date;
}

/** A stored range as [from, to] minutes, or null when it is not one. */
export function rangeMinutes(range: unknown): [number, number] | null {
  if (typeof range !== 'string' || !RANGE.test(range)) return null;
  const [from, to] = range.split('-') as [string, string];
  return [minutesOf(from), minutesOf(to)];
}

export type CalendarProblem =
  | 'shape'
  | 'lead'
  | 'slot'
  | 'hours'
  | 'noHours'
  | 'tooManySlots'
  | 'closed'
  | 'horizon'
  | 'leadPastHorizon'
  | 'perSlot';

const isWhole = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max;

/** What is wrong with a calendar, or null. Used on save AND on read. */
export function calendarProblem(calendar: unknown): CalendarProblem | null {
  if (typeof calendar !== 'object' || calendar === null || Array.isArray(calendar)) return 'shape';
  const cal = calendar as Partial<RateCalendar>;
  if (!Array.isArray(cal.week) || cal.week.length !== WEEKDAYS || !Array.isArray(cal.closed)) return 'shape';
  if (!isWhole(cal.leadHours, 0, CALENDAR_LIMITS.leadHours)) return 'lead';
  const { min, max, step } = CALENDAR_LIMITS.slotMinutes;
  if (!isWhole(cal.slotMinutes, min, max) || cal.slotMinutes % step !== 0) return 'slot';
  let open = 0;
  for (const day of cal.week) {
    if (!Array.isArray(day) || day.length > CALENDAR_LIMITS.rangesPerDay) return 'hours';
    let previousEnd = -1;
    let slots = 0;
    for (const range of day) {
      const minutes = rangeMinutes(range);
      // Ranges are written in order and never overlap: the editor sorts them.
      if (!minutes || minutes[0] >= minutes[1] || minutes[0] < previousEnd) return 'hours';
      previousEnd = minutes[1];
      slots += Math.floor((minutes[1] - minutes[0]) / cal.slotMinutes);
    }
    if (slots > CALENDAR_LIMITS.slotsPerDay) return 'tooManySlots';
    open += slots;
  }
  if (open === 0) return 'noHours';
  if (cal.closed.length > CALENDAR_LIMITS.closed || !cal.closed.every(isCalendarDay)) return 'closed';
  if (!isWhole(cal.horizonDays, 1, CALENDAR_LIMITS.horizonDays)) return 'horizon';
  // A delay past the furthest day would offer nothing, ever.
  if (cal.leadHours >= (cal.horizonDays + 1) * 24) return 'leadPastHorizon';
  if (cal.perSlot !== null && !isWhole(cal.perSlot, 1, CALENDAR_LIMITS.perSlot)) return 'perSlot';
  return null;
}

// ── The editor's text ────────────────────────────────────────────────────────

/** '8h', '8h30', '08:30', '8' → minutes; null when it is not a time. */
function readClock(text: string): number | null {
  const match = /^(\d{1,2})(?:\s*[h:]\s*(\d{2})?)?$/i.exec(text.trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = match[2] ? Number(match[2]) : 0;
  if (minutes > 59 || hours > 24 || (hours === 24 && minutes > 0)) return null;
  return hours * 60 + minutes;
}

/**
 * One day's hours as the merchant types them: « 8h-12h30, 14h-19h »,
 * « 08:00 – 12:30 et 14:00 – 19:00 ». Blank is a closed day. The ranges come
 * back sorted, as the stored document writes them; `error` names the piece
 * that is not a range.
 */
export function parseDayHours(text: string): { ranges: string[] } | { error: string } {
  const pieces = text
    .split(/[,;]|\bet\b/i)
    .map((piece) => piece.trim())
    .filter(Boolean);
  const ranges: [number, number][] = [];
  for (const piece of pieces) {
    const bounds = piece.split(/\s*[-–—]\s*|\s+à\s+/i);
    const from = bounds.length === 2 ? readClock(bounds[0]!) : null;
    const to = bounds.length === 2 ? readClock(bounds[1]!) : null;
    if (from === null || to === null || from >= to) return { error: piece };
    ranges.push([from, to]);
  }
  ranges.sort((a, b) => a[0] - b[0]);
  return { ranges: ranges.map(([from, to]) => `${clockOf(from)}-${clockOf(to)}`) };
}

/** A stored day back to the editor's text. */
export function dayHoursText(ranges: readonly string[]): string {
  // Written back the way the field's hint writes it: « 8h-12h30 ».
  const hour = (clock: string) => {
    const [h, m] = clock.split(':');
    return `${Number(h)}h${m === '00' ? '' : m}`;
  };
  return ranges.map((range) => `${hour(range.slice(0, 5))}-${hour(range.slice(6, 11))}`).join(', ');
}

/**
 * The closed days as typed: « 25/12/2026, 1/1/2027 » or ISO dates, one per
 * line or separated by commas. Sorted, without duplicates; `error` names the
 * first that is not a date.
 */
export function parseClosedDays(text: string): { days: string[] } | { error: string } {
  const pieces = text.split(/[\s,;]+/).filter(Boolean);
  const days = new Set<string>();
  for (const piece of pieces) {
    const french = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(piece);
    const day = french
      ? `${french[3]}-${french[2]!.padStart(2, '0')}-${french[1]!.padStart(2, '0')}`
      : piece;
    if (!isCalendarDay(day)) return { error: piece };
    days.add(day);
  }
  return { days: [...days].sort() };
}

/** Stored days back to the editor's text, the French way. */
export function closedDaysText(days: readonly string[]): string {
  return days.map((day) => day.split('-').reverse().join('/')).join(', ');
}
