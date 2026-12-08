import { localDate } from './local-date.js';

const dateIn = (timezone: string, now: string) =>
  localDate({ timezone }, new Date(now));

describe('localDate', () => {
  // Pacific/Kiritimati is UTC+14, Pacific/Pago_Pago is UTC−11.
  it.each([
    ['Pacific/Kiritimati', '2026-12-31T09:59:59Z', '2026-12-31'],
    ['Pacific/Kiritimati', '2026-12-31T10:00:00Z', '2027-01-01'],
    ['Pacific/Kiritimati', '2026-12-31T23:59:59Z', '2027-01-01'],
    ['Pacific/Pago_Pago', '2027-01-01T00:00:00Z', '2026-12-31'],
    ['Pacific/Pago_Pago', '2027-01-01T10:59:59Z', '2026-12-31'],
    ['Pacific/Pago_Pago', '2027-01-01T11:00:00Z', '2027-01-01'],
  ])('in %s at %s is %s', (timezone, now, expected) => {
    expect(dateIn(timezone, now)).toBe(expected);
  });

  // Kyiv moves from UTC+2 to UTC+3 on 2027-03-28 and back on 2027-10-31.
  it.each([
    ['2027-03-27T21:59:59Z', '2027-03-27'],
    ['2027-03-27T22:00:00Z', '2027-03-28'],
    ['2027-03-28T20:59:59Z', '2027-03-28'],
    ['2027-03-28T21:00:00Z', '2027-03-29'],
    ['2027-10-30T21:00:00Z', '2027-10-31'],
    ['2027-10-31T21:59:59Z', '2027-10-31'],
    ['2027-10-31T22:00:00Z', '2027-11-01'],
  ])('follows a DST change: at %s Kyiv is on %s', (now, expected) => {
    expect(dateIn('Europe/Kyiv', now)).toBe(expected);
  });
});
