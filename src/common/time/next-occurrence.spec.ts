import { occurrenceOn } from './next-occurrence.js';

const on = (date: string, time: string, timezone: string) =>
  occurrenceOn(date, time, { timezone }).toISOString();

describe('occurrenceOn', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  // Asia/Kolkata is UTC+5:30, so 18:00 there is 12:30 UTC.
  it.each([
    '2026-12-09T12:29:59Z',
    '2026-12-09T12:30:00Z',
    '2026-12-09T12:30:01Z',
  ])('is the time on that date, passed or not: at %s', (now) => {
    vi.useFakeTimers({ now: new Date(now) });

    expect(on('2026-12-09', '18:00', 'Asia/Kolkata')).toBe(
      '2026-12-09T12:30:00.000Z',
    );
  });

  // Kiritimati is UTC+14, Pago Pago is UTC−11.
  it.each([
    ['Pacific/Kiritimati', '2027-01-01', '2027-01-01T04:00:00.000Z'],
    ['Pacific/Pago_Pago', '2026-12-31', '2027-01-01T05:00:00.000Z'],
  ])('reads the date as the one in %s', (timezone, date, expected) => {
    expect(on(date, '18:00', timezone)).toBe(expected);
  });

  it('reads the seconds a `time` column carries', () => {
    expect(on('2026-12-09', '23:00:00', 'UTC')).toBe(
      '2026-12-09T23:00:00.000Z',
    );
  });

  // Kyiv skips 03:00–04:00 on 2027-03-28 and repeats it on 2027-10-31.
  it.each([
    // 18:00 is an hour earlier in UTC once the clocks have moved.
    ['2027-03-27', '18:00', '2027-03-27T16:00:00.000Z'],
    ['2027-03-28', '18:00', '2027-03-28T15:00:00.000Z'],
    // 03:30 does not exist: it becomes 04:30 (UTC+3).
    ['2027-03-28', '03:30', '2027-03-28T01:30:00.000Z'],
    // 03:30 happens twice: the first one (UTC+3).
    ['2027-10-31', '03:30', '2027-10-31T00:30:00.000Z'],
    ['2027-11-01', '03:30', '2027-11-01T01:30:00.000Z'],
  ])('follows a DST change: %s %s is %s', (date, time, expected) => {
    expect(on(date, time, 'Europe/Kyiv')).toBe(expected);
  });
});
