import {
  BadRequestException,
  ValidationPipe,
  type ValidationError,
} from '@nestjs/common';

/**
 * The app's one `ValidationPipe`. A failure is `400 validation_failed` with
 * `details.fields`: property path to its messages.
 */
export const createValidationPipe = (): ValidationPipe =>
  new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
    exceptionFactory: (errors) =>
      new BadRequestException({
        code: 'validation_failed',
        message: 'Request validation failed',
        details: { fields: Object.fromEntries(flatten(errors)) },
      }),
  });

function flatten(errors: ValidationError[], prefix = ''): [string, string[]][] {
  return errors.flatMap((error) => {
    const path = prefix + error.property;
    const own: [string, string[]][] = error.constraints
      ? [[path, Object.values(error.constraints)]]
      : [];
    return [...own, ...flatten(error.children ?? [], `${path}.`)];
  });
}
