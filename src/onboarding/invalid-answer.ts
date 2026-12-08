import { UnprocessableEntityException } from '@nestjs/common';

/**
 * The quiz answers' `validation_failed`: a 422, where the app's
 * `ValidationPipe` gives 400. Same `details.fields` shape as the pipe's.
 */
export const invalidAnswer = (
  fields: Record<string, string[]>,
): UnprocessableEntityException =>
  new UnprocessableEntityException({
    code: 'validation_failed',
    message: 'Request validation failed',
    details: { fields },
  });
