/**
 * The user's calendar date at `now` in their time zone, as `YYYY-MM-DD`: the
 * ERD's `local_date`.
 */
export function localDate(user: { timezone: string }, now: Date): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: user.timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((p) => p.type === type)!.value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}
