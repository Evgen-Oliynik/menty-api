/// <reference lib="esnext.temporal" />

/**
 * The first instant after `now` at which the user's clock reads `time`
 * (`HH:MM` or `HH:MM:SS`). A time that a DST change skips moves forward by the
 * gap; one that it repeats counts the first time only.
 */
export function nextOccurrence(
  time: string,
  user: { timezone: string },
  now: Date,
): Date {
  const instant = Temporal.Instant.fromEpochMilliseconds(now.getTime());
  const today = instant.toZonedDateTimeISO(user.timezone).toPlainDate();
  const on = (date: Temporal.PlainDate) =>
    date.toZonedDateTime({ timeZone: user.timezone, plainTime: time })
      .epochMilliseconds;

  const todays = on(today);
  return new Date(todays > now.getTime() ? todays : on(today.add({ days: 1 })));
}
