/// <reference lib="esnext.temporal" />

/**
 * The instant at which the user's clock reads `time` (`HH:MM` or `HH:MM:SS`) on
 * `date` (`YYYY-MM-DD`). A time that a DST change skips moves forward by the
 * gap; one that it repeats counts the first time only.
 */
export function occurrenceOn(
  date: string,
  time: string,
  user: { timezone: string },
): Date {
  return new Date(
    Temporal.PlainDate.from(date).toZonedDateTime({
      timeZone: user.timezone,
      plainTime: time,
    }).epochMilliseconds,
  );
}

/** The first instant after `now` at which the user's clock reads `time`. */
export function nextOccurrence(
  time: string,
  user: { timezone: string },
  now: Date,
): Date {
  const today = Temporal.Instant.fromEpochMilliseconds(now.getTime())
    .toZonedDateTimeISO(user.timezone)
    .toPlainDate();
  const todays = occurrenceOn(today.toString(), time, user);
  return todays > now
    ? todays
    : occurrenceOn(today.add({ days: 1 }).toString(), time, user);
}
