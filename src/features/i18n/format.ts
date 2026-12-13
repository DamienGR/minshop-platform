import { LOCALE, DEFAULT_TIME_ZONE } from './locale.ts';

/**
 * Locale-aware number and date formatting.
 *
 * Money is NOT here: it lives in `money.ts`, which owns the minor-unit scaling
 * and is import-free so pure code can use it. Splitting the two would give the
 * store two places that decide how a price reads.
 *
 * Pure and binding-free. `config.formatDate` wraps `formatDateTime` to add the
 * store's configured time zone, which is the part that reads deployment vars.
 */

/**
 * U+202F NARROW NO-BREAK SPACE — French typography's thousands separator and
 * the space before `? ! ; :`. Exported because tests assert on it and a plain
 * space is indistinguishable by eye while wrapping differently.
 */
export const NARROW_NBSP = ' ';

// `Intl` constructors are expensive; a catalog page formats dozens of values.
const numberFormatters = new Map<string, Intl.NumberFormat>();
const dateFormatters = new Map<string, Intl.DateTimeFormat>();

function cached<T>(cache: Map<string, T>, key: string, build: () => T): T {
  let value = cache.get(key);
  if (!value) {
    value = build();
    cache.set(key, value);
  }
  return value;
}

/** A plain number in French: `1 234,5` (narrow no-break space, decimal comma). */
export function formatNumber(value: number, opts: Intl.NumberFormatOptions = {}): string {
  const formatter = cached(numberFormatters, JSON.stringify(opts), () =>
    new Intl.NumberFormat(LOCALE, opts),
  );
  return formatter.format(value);
}

/**
 * Format a `Date` in the store's locale and a given time zone.
 *
 * An unsupported zone falls back to UTC rather than throwing: the zone can come
 * from a deployment var or an admin setting, and a bad one must not be able to
 * break an order confirmation page.
 */
export function formatDateTime(
  date: Date,
  opts: Intl.DateTimeFormatOptions = { dateStyle: 'medium', timeStyle: 'short' },
  timeZone: string = DEFAULT_TIME_ZONE,
): string {
  const build = (zone: string) =>
    cached(dateFormatters, `${zone}|${JSON.stringify(opts)}`, () =>
      new Intl.DateTimeFormat(LOCALE, { timeZone: zone, ...opts }),
    );
  try {
    return build(timeZone).format(date);
  } catch {
    return build('UTC').format(date);
  }
}

/**
 * Seconds from `date` to the next midnight of `timeZone`: when a reduction's
 * day changes (ticket #316), so a cached page that shows one expires then.
 * From the clock's parts, never its text. Daylight saving moves at night, not
 * at midnight, so the wall clock counts right; a bad zone reads as UTC.
 */
export function secondsToMidnight(date: Date, timeZone: string = DEFAULT_TIME_ZONE): number {
  const opts: Intl.DateTimeFormatOptions = { hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' };
  const build = (zone: string) =>
    cached(dateFormatters, `${zone}|clock|${JSON.stringify(opts)}`, () =>
      new Intl.DateTimeFormat(LOCALE, { timeZone: zone, ...opts }),
    );
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = build(timeZone).formatToParts(date);
  } catch {
    parts = build('UTC').formatToParts(date);
  }
  const part = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  return 86_400 - (part('hour') * 3600 + part('minute') * 60 + part('second'));
}

/**
 * The day `date` falls on in `timeZone`, as 'YYYY-MM-DD': what a discount
 * code's first and last days are compared with (features/discounts/code.ts).
 * Read off the formatter's parts, never its text, so the locale's own order
 * of day and month cannot leak in. A bad zone reads as UTC, as above.
 */
export function calendarDate(date: Date, timeZone: string = DEFAULT_TIME_ZONE): string {
  const opts: Intl.DateTimeFormatOptions = { year: 'numeric', month: '2-digit', day: '2-digit' };
  const build = (zone: string) =>
    cached(dateFormatters, `${zone}|parts|${JSON.stringify(opts)}`, () =>
      new Intl.DateTimeFormat(LOCALE, { timeZone: zone, ...opts }),
    );
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = build(timeZone).formatToParts(date);
  } catch {
    parts = build('UTC').formatToParts(date);
  }
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}
