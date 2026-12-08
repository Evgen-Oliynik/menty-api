import { UnprocessableEntityException } from '@nestjs/common';
import type { z } from 'zod';

/**
 * `validation_failed` as a 422, where the app's `ValidationPipe` gives 400.
 * Same `details.fields` shape as the pipe's.
 */
export const invalidInput = (
  fields: Record<string, string[]>,
): UnprocessableEntityException =>
  new UnprocessableEntityException({
    code: 'validation_failed',
    message: 'Request validation failed',
    details: { fields },
  });

/** `body` as `schema` reads it, or `422 validation_failed`. */
export function parseOr422<T>(schema: z.ZodType<T>, body: unknown): T {
  const result = schema.safeParse(body);
  if (result.success) return result.data;

  const fields: Record<string, string[]> = {};
  for (const { path, message } of result.error.issues) {
    (fields[path.join('.') || 'body'] ??= []).push(message);
  }
  throw invalidInput(fields);
}
