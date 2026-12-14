import { describe, expect, it } from 'vitest';
import {
  calendarProblem,
  closedDaysText,
  dayHoursText,
  parseClosedDays,
  parseDayHours,
  type RateCalendar,
} from './calendar.ts';

const calendar = (over: Partial<RateCalendar> = {}): RateCalendar => ({
  leadHours: 24,
  slotMinutes: 60,
  week: [[], ['08:00-12:00'], ['08:00-12:00', '14:00-18:00'], ['08:00-12:00'], ['08:00-12:00'], ['08:00-12:00'], []],
  closed: ['2026-12-25'],
  horizonDays: 14,
  perSlot: 4,
  ...over,
});

describe('calendarProblem', () => {
  it('accepts a calendar a merchant would set', () => {
    expect(calendarProblem(calendar())).toBeNull();
    expect(calendarProblem(calendar({ perSlot: null, leadHours: 0 }))).toBeNull();
  });

  it('names what is wrong', () => {
    expect(calendarProblem(null)).toBe('shape');
    expect(calendarProblem({ ...calendar(), week: [[]] })).toBe('shape');
    expect(calendarProblem(calendar({ leadHours: -1 }))).toBe('lead');
    expect(calendarProblem(calendar({ leadHours: 721 }))).toBe('lead');
    expect(calendarProblem(calendar({ slotMinutes: 20 }))).toBe('slot');
    expect(calendarProblem(calendar({ slotMinutes: 0 }))).toBe('slot');
    expect(calendarProblem(calendar({ week: [['12:00-08:00'], [], [], [], [], [], []] }))).toBe('hours');
    expect(calendarProblem(calendar({ week: [['8h-12h'], [], [], [], [], [], []] }))).toBe('hours');
    // Overlapping or out of order: the editor sorts, a stored row must agree.
    expect(calendarProblem(calendar({ week: [['10:00-12:00', '08:00-11:00'], [], [], [], [], [], []] }))).toBe('hours');
    expect(calendarProblem(calendar({ week: [[], [], [], [], [], [], []] }))).toBe('noHours');
    // A range shorter than a slot offers nothing.
    expect(calendarProblem(calendar({ slotMinutes: 120, week: [['08:00-09:00'], [], [], [], [], [], []] }))).toBe('noHours');
    expect(calendarProblem(calendar({ slotMinutes: 15, week: [['00:00-24:00'], [], [], [], [], [], []] }))).toBe('tooManySlots');
    expect(calendarProblem(calendar({ closed: ['2026-02-30'] }))).toBe('closed');
    expect(calendarProblem(calendar({ horizonDays: 0 }))).toBe('horizon');
    expect(calendarProblem(calendar({ horizonDays: 91 }))).toBe('horizon');
    expect(calendarProblem(calendar({ horizonDays: 2, leadHours: 72 }))).toBe('leadPastHorizon');
    expect(calendarProblem(calendar({ perSlot: 0 }))).toBe('perSlot');
  });

  it('takes a day that runs to midnight', () => {
    expect(calendarProblem(calendar({ week: [['18:00-24:00'], [], [], [], [], [], []] }))).toBeNull();
  });
});

describe('parseDayHours', () => {
  it('reads hours the way a merchant types them, sorted', () => {
    expect(parseDayHours('8h-12h30, 14h-19h')).toEqual({ ranges: ['08:00-12:30', '14:00-19:00'] });
    expect(parseDayHours('14:00 – 19:00 et 08:00 – 12:00')).toEqual({ ranges: ['08:00-12:00', '14:00-19:00'] });
    expect(parseDayHours('8h à 12h')).toEqual({ ranges: ['08:00-12:00'] });
    expect(parseDayHours('9 - 18')).toEqual({ ranges: ['09:00-18:00'] });
    expect(parseDayHours('18h-24h')).toEqual({ ranges: ['18:00-24:00'] });
  });

  it('reads a blank day as closed', () => {
    expect(parseDayHours('')).toEqual({ ranges: [] });
    expect(parseDayHours('  ')).toEqual({ ranges: [] });
  });

  it('names the piece that is not a range', () => {
    expect(parseDayHours('8h-12h, midi')).toEqual({ error: 'midi' });
    expect(parseDayHours('12h-8h')).toEqual({ error: '12h-8h' });
    expect(parseDayHours('8h-25h')).toEqual({ error: '8h-25h' });
  });

  it('prints a day back as the editor shows it', () => {
    expect(dayHoursText(['08:00-12:30', '14:00-19:00'])).toBe('8h-12h30, 14h-19h');
    expect(dayHoursText(['00:00-24:00'])).toBe('0h-24h');
    // What it writes, the parser reads back the same.
    expect(parseDayHours(dayHoursText(['08:00-12:30', '14:00-19:00']))).toEqual({ ranges: ['08:00-12:30', '14:00-19:00'] });
  });
});

describe('parseClosedDays', () => {
  it('reads French and ISO dates, sorted and once each', () => {
    expect(parseClosedDays('25/12/2026, 1/1/2027\n2026-12-24 25/12/2026')).toEqual({
      days: ['2026-12-24', '2026-12-25', '2027-01-01'],
    });
    expect(parseClosedDays('')).toEqual({ days: [] });
  });

  it('names the first that is not a date', () => {
    expect(parseClosedDays('25/12/2026, 31/02/2027')).toEqual({ error: '31/02/2027' });
    expect(parseClosedDays('Noël')).toEqual({ error: 'Noël' });
  });

  it('prints them back the French way', () => {
    expect(closedDaysText(['2026-12-25', '2027-01-01'])).toBe('25/12/2026, 01/01/2027');
  });
});
