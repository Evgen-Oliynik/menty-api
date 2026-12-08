import { z } from 'zod';
import {
  ANSWER_KEYS,
  answerSchemas,
  isAnswerKey,
  type Answer,
  type AnswerKey,
} from './answers.js';
import { invalidAnswer } from './invalid-answer.js';

/** The `{ answer }` body of a key, or `422 validation_failed`. */
export function parseAnswer(
  key: string,
  body: unknown,
): { key: AnswerKey; answer: Answer } {
  if (!isAnswerKey(key)) {
    throw invalidAnswer({ key: [`must be one of ${ANSWER_KEYS.join(', ')}`] });
  }

  const result = z.strictObject({ answer: answerSchemas[key] }).safeParse(body);
  if (!result.success) {
    const fields: Record<string, string[]> = {};
    for (const { path, message } of result.error.issues) {
      (fields[path.join('.') || 'body'] ??= []).push(message);
    }
    throw invalidAnswer(fields);
  }
  return { key, answer: result.data.answer };
}
