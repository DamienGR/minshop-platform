import { describe, expect, it } from 'vitest';
import type { RateCalendar } from './calendar.ts';
import { zonedInstant } from '../i18n/format.ts';
import {
  addDays,
  clockLabel,
  dayRanges,
  slotLabel,
  hasFreeSlot,
  judgeSlot,
  parseSlotKey,
  slotDays,
  slotWindow,
} from './slots.ts';

const PARIS = 'Europe/Paris';
/** A Paris wall time, as the instant the tests give the rule. */
const at = (day: string, clock: string) => {
  const [hours, minutes] = clock.split(':').map(Number) as [number, number];
  return zonedInstant(day, hours * 60 + minutes, PARIS);
};

// Closed on Sunday and Monday, open Tuesday to Saturday from 8 to 12, in
// slots of an hour (2026-12-14 is a Monday).
const bakery = (over: Partial<RateCalendar> = {}): RateCalendar => ({
  leadHours: 0,
  slotMinutes: 60,
  week: [[], ['08:00-12:00'], ['08:00-12:00'], ['08:00-12:00'], ['08:00-12:00'], ['08:00-12:00'], []],
  closed: [],
  horizonDays: 7,
  perSlot: null,
  ...over,
});

describe('zonedInstant', () => {
  it('turns a Paris wall time into its instant, across daylight saving', () => {
    expect(new Date(zonedInstant('2027-03-27', 9 * 60, PARIS)).toISOString()).toBe('2027-03-27T08:00:00.000Z');
    expect(new Date(zonedInstant('2027-03-28', 9 * 60, PARIS)).toISOString()).toBe('2027-03-28T07:00:00.000Z');
    expect(new Date(zonedInstant('2026-10-25', 9 * 60, PARIS)).toISOString()).toBe('2026-10-25T08:00:00.000Z');
    expect(new Date(zonedInstant('2026-07-01', 0, 'UTC')).toISOString()).toBe('2026-07-01T00:00:00.000Z');
  });

  it('reads a wall time the change skips as the hour after it', () => {
    // 2:30 does not happen in Paris on 2027-03-28: it is 3:30 CEST.
    expect(new Date(zonedInstant('2027-03-28', 150, PARIS)).toISOString()).toBe('2027-03-28T01:30:00.000Z');
  });

  it('reads a bad zone as UTC', () => {
    expect(new Date(zonedInstant('2026-07-01', 60, 'Mars/Olympus')).toISOString()).toBe('2026-07-01T01:00:00.000Z');
  });
});

describe('dayRanges', () => {
  it('cuts the opening hours into whole slots', () => {
    expect(dayRanges(bakery({ slotMinutes: 90 }), '2026-12-15')).toEqual(['08:00-09:30', '09:30-11:00']);
    expect(dayRanges(bakery(), '2026-12-14')).toEqual([]);
    expect(dayRanges(bakery({ closed: ['2026-12-15'] }), '2026-12-15')).toEqual([]);
  });
});

describe('slotDays', () => {
  it('offers the slots to come, from today to the horizon, skipping closed days', () => {
    const days = slotDays(bakery({ horizonDays: 3 }), { now: at('2026-12-14', '10:30'), timeZone: PARIS });
    expect(days.map((d) => d.day)).toEqual(['2026-12-15', '2026-12-16', '2026-12-17']);
    expect(days[0]!.slots.map((s) => s.range)).toEqual(['08:00-09:00', '09:00-10:00', '10:00-11:00', '11:00-12:00']);
    expect(days[0]!.slots[0]!.key).toBe('2026-12-15 08:00-09:00');
    expect(days[0]!.slots[0]!.remaining).toBeNull();
  });

  it('drops today’s slots that have started', () => {
    const days = slotDays(bakery(), { now: at('2026-12-15', '09:30'), timeZone: PARIS });
    expect(days[0]!.day).toBe('2026-12-15');
    expect(days[0]!.slots.map((s) => s.range)).toEqual(['10:00-11:00', '11:00-12:00']);
  });

  it('keeps the preparation delay, across closed days', () => {
    // Saturday 11:30 plus 24 hours is Sunday 11:30; Sunday and Monday are
    // closed, so Tuesday at 8 is the first slot.
    const days = slotDays(bakery({ leadHours: 24 }), { now: at('2026-12-19', '11:30'), timeZone: PARIS });
    expect(days[0]!.slots[0]!.key).toBe('2026-12-22 08:00-09:00');
    // A delay of 25 hours from Tuesday 9:00 ends Wednesday 10:00.
    const later = slotDays(bakery({ leadHours: 25 }), { now: at('2026-12-15', '09:00'), timeZone: PARIS });
    expect(later[0]!.slots[0]!.key).toBe('2026-12-16 10:00-11:00');
  });

  it('skips a closed date', () => {
    const days = slotDays(bakery({ closed: ['2026-12-16'] }), { now: at('2026-12-14', '10:00'), timeZone: PARIS });
    expect(days.map((d) => d.day)).not.toContain('2026-12-16');
  });

  it('counts the places taken', () => {
    const taken = new Map([['2026-12-15 08:00-09:00', 2], ['2026-12-15 09:00-10:00', 1]]);
    const days = slotDays(bakery({ perSlot: 2 }), { now: at('2026-12-14', '10:00'), timeZone: PARIS, taken });
    const [first, second, third] = days[0]!.slots;
    expect(first).toMatchObject({ full: true, remaining: 0 });
    expect(second).toMatchObject({ full: false, remaining: 1 });
    expect(third).toMatchObject({ full: false, remaining: 2 });
  });

  it('places a slot on the night daylight saving moves', () => {
    const night = bakery({ week: [[], [], [], [], [], [], ['01:00-04:00']], horizonDays: 2 });
    const days = slotDays(night, { now: at('2027-03-27', '12:00'), timeZone: PARIS });
    const starts = days[0]!.slots.map((s) => new Date(s.startsAt).toISOString());
    // 1:00 CET, then 2:00 (skipped, so 3:00 CEST) and 3:00 CEST.
    expect(starts).toEqual(['2027-03-28T00:00:00.000Z', '2027-03-28T01:00:00.000Z', '2027-03-28T01:00:00.000Z']);
  });
});

describe('judgeSlot', () => {
  const clock = { now: at('2026-12-15', '09:30'), timeZone: PARIS };

  it('accepts a free slot to come', () => {
    const judged = judgeSlot(bakery(), '2026-12-16 08:00-09:00', clock);
    expect(judged.ok && judged.slot.day).toBe('2026-12-16');
  });

  it('refuses what is not a slot', () => {
    expect(judgeSlot(bakery(), 'demain', clock)).toEqual({ ok: false, reason: 'unknown' });
    expect(judgeSlot(bakery(), '2026-02-30 08:00-09:00', clock)).toEqual({ ok: false, reason: 'unknown' });
    expect(judgeSlot(bakery(), 42, clock)).toEqual({ ok: false, reason: 'unknown' });
  });

  it('refuses a slot past, started, or inside the delay', () => {
    expect(judgeSlot(bakery(), '2026-12-12 08:00-09:00', clock)).toEqual({ ok: false, reason: 'past' });
    expect(judgeSlot(bakery(), '2026-12-15 09:00-10:00', clock)).toEqual({ ok: false, reason: 'past' });
    expect(judgeSlot(bakery({ leadHours: 24 }), '2026-12-16 08:00-09:00', clock)).toEqual({ ok: false, reason: 'past' });
  });

  it('refuses a slot on a closed day, off the cut, or past the horizon', () => {
    expect(judgeSlot(bakery(), '2026-12-20 08:00-09:00', clock)).toEqual({ ok: false, reason: 'closed' });
    expect(judgeSlot(bakery({ closed: ['2026-12-16'] }), '2026-12-16 08:00-09:00', clock)).toEqual({ ok: false, reason: 'closed' });
    expect(judgeSlot(bakery(), '2026-12-16 08:30-09:30', clock)).toEqual({ ok: false, reason: 'closed' });
    expect(judgeSlot(bakery({ horizonDays: 2 }), '2026-12-18 08:00-09:00', clock)).toEqual({ ok: false, reason: 'closed' });
  });

  it('refuses a full slot', () => {
    const taken = new Map([['2026-12-16 08:00-09:00', 3]]);
    expect(judgeSlot(bakery({ perSlot: 3 }), '2026-12-16 08:00-09:00', { ...clock, taken })).toEqual({ ok: false, reason: 'full' });
    expect(judgeSlot(bakery({ perSlot: 4 }), '2026-12-16 08:00-09:00', { ...clock, taken }).ok).toBe(true);
  });
});

describe('slot helpers', () => {
  it('reads a posted slot', () => {
    expect(parseSlotKey(' 2026-12-24 10:00-11:00 ')).toEqual({ day: '2026-12-24', range: '10:00-11:00' });
    expect(parseSlotKey('2026-12-24 10:00')).toBeNull();
  });

  it('knows the window and whether anything is left', () => {
    expect(slotWindow(bakery(), { now: at('2026-12-31', '23:30'), timeZone: PARIS })).toEqual({ first: '2026-12-31', last: '2027-01-07' });
    expect(addDays('2026-02-28', 1)).toBe('2026-03-01');
    const taken = new Map(
      dayRanges(bakery(), '2026-12-15').map((range) => [`2026-12-15 ${range}`, 1] as [string, number]),
    );
    expect(hasFreeSlot(bakery({ perSlot: 1, horizonDays: 1 }), { now: at('2026-12-15', '07:00'), timeZone: PARIS, taken })).toBe(true);
    // Saturday after noon, with Sunday closed beyond it: nothing left.
    expect(hasFreeSlot(bakery({ perSlot: 1, horizonDays: 1 }), { now: at('2026-12-19', '12:30'), timeZone: PARIS })).toBe(false);
  });

  it('writes a slot the French way', () => {
    expect(clockLabel('08:30')).toBe('8 h 30');
    expect(clockLabel('10:00')).toBe('10 h');
    expect(slotLabel('2026-12-24', '10:00-11:30')).toBe('jeudi 24 décembre 2026, de 10 h à 11 h 30');
    expect(slotLabel(null, '10:00-11:00')).toBeNull();
    expect(slotLabel('2026-12-24', 'midi')).toBeNull();
  });
});
