import { applyDecorators } from '@nestjs/common';
import { IsTimeZone, Matches, MaxLength } from 'class-validator';

/** An IANA zone name that fits `users.timezone`, e.g. `Europe/Kyiv` or `UTC`. */
export const IsIanaTimeZone = (): PropertyDecorator =>
  applyDecorators(
    // Whatever `Intl` can format in, so aliases such as `Asia/Kolkata` pass.
    IsTimeZone(),
    // `Intl` also takes offsets (`+02:00`), which are not zone names.
    Matches(/^[A-Za-z]/, { message: '$property must be a zone name' }),
    MaxLength(64),
  );
