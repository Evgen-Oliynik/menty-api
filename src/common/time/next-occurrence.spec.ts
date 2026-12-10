import { nextOccurrence, occurrenceOn } from './next-occurrence.js';

const next = (time: string, timezone: string, now: string) =>
  nextOccurrence(time, { timezone }, new Date(now)).toISOString();

describe('nextOccurrence', () => {
  // Asia/Kolkata is UTC+5:30, so 18:00 there is 12:30 UTC.
  it.each([
    ['2026-12-09T12:29:59Z', '2026-12-09T12:30:00.000Z'],
    ['2026-12-09T12:30:00Z', '2026-12-10T12:30:00.000Z'],
    ['2026-12-09T12:30:01Z', '2026-12-10T12:30:00.000Z'],
  ])('at %s the next 18:00 in Kolkata is %s', (now, expected) => {
    expect(next('18:00', 'Asia/Kolkata', now)).toBe(expected);
  });

  // Kiritimati is UTC+14, Pago Pago is UTC−11.
  it.each([
    ['Pacific/Kiritimati', '2026-12-31T11:00:00Z', '2027-01-01T04:00:00.000Z'],
    ['Pacific/Pago_Pago', '2027-01-01T03:00:00Z', '2027-01-01T05:00:00.000Z'],
  ])('counts from the day it is in %s', (timezone, now, expected) => {
    expect(next('18:00', timezone, now)).toBe(expected);
  });

  it('reads the seconds a `time` column carries', () => {
    expect(next('23:00:00', 'UTC', '2026-12-09T00:00:00Z')).toBe(
      '2026-12-09T23:00:00.000Z',
    );
  });

  // Kyiv skips 03:00–04:00 on 2027-03-28 and repeats it on 2027-10-31.
  it.each([
    // Tomorrow is across the change, so 18:00 is an hour earlier in UTC.
    ['18:00', '2027-03-27T17:00:00Z', '2027-03-28T15:00:00.000Z'],
    // 03:30 does not exist: it becomes 04:30 (UTC+3).
    ['03:30', '2027-03-27T23:00:00Z', '2027-03-28T01:30:00.000Z'],
    // 03:30 happens twice: the first one (UTC+3).
    ['03:30', '2027-10-30T23:00:00Z', '2027-10-31T00:30:00.000Z'],
    // Between the two, today's has passed.
    ['03:30', '2027-10-31T01:00:00Z', '2027-11-01T01:30:00.000Z'],
  ])('follows a DST change: %s from %s is %s', (time, now, expected) => {
    expect(next(time, 'Europe/Kyiv', now)).toBe(expected);
  });
});

describe('occurrenceOn', () => {
  it('is the time on that date, passed or not', () => {
    expect(
      occurrenceOn('2026-12-09', '18:00:00', {
        timezone: 'Asia/Kolkata',
      }).toISOString(),
    ).toBe('2026-12-09T12:30:00.000Z');
  });
});
