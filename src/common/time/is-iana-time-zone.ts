/// <reference lib="esnext.temporal" />
import { applyDecorators } from '@nestjs/common';
import { IsTimeZone, Matches, MaxLength, ValidateBy } from 'class-validator';

/** Whether `Temporal` can build a `ZonedDateTime` in `zone`, as the feed does. */
export const isTemporalTimeZone = (zone: unknown): boolean => {
  if (typeof zone !== 'string') return false;
  try {
    Temporal.Now.zonedDateTimeISO(zone);
    return true;
  } catch {
    return false;
  }
};

/** An IANA zone name that fits `users.timezone`, e.g. `Europe/Kyiv` or `UTC`. */
export const IsIanaTimeZone = (): PropertyDecorator =>
  applyDecorators(
    // Whatever `Intl` can format in, so aliases such as `Asia/Kolkata` pass.
    IsTimeZone(),
    // `Intl` also takes legacy names (`IST`, `US/Pacific-New`) that `Temporal`
    // rejects, and the feed would then fail with a 500.
    ValidateBy({
      name: 'isTemporalTimeZone',
      validator: {
        validate: isTemporalTimeZone,
        defaultMessage: (args) =>
          `${args?.property ?? 'value'} must be a time zone`,
      },
    }),
    // `Intl` also takes offsets (`+02:00`), which are not zone names.
    Matches(/^[A-Za-z]/, { message: '$property must be a zone name' }),
    MaxLength(64),
  );
