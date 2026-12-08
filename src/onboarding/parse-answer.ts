import { z } from 'zod';
import { invalidInput, parseOr422 } from '../common/errors/unprocessable.js';
import {
  ANSWER_KEYS,
  answerSchemas,
  isAnswerKey,
  type Answer,
  type AnswerKey,
} from './answers.js';

/** The `{ answer }` body of a key, or `422 validation_failed`. */
export function parseAnswer(
  key: string,
  body: unknown,
): { key: AnswerKey; answer: Answer } {
  if (!isAnswerKey(key)) {
    throw invalidInput({ key: [`must be one of ${ANSWER_KEYS.join(', ')}`] });
  }

  const schema = z.strictObject({ answer: answerSchemas[key] });
  return { key, answer: parseOr422(schema, body).answer };
}
