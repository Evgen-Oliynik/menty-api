/** The quiz: its keys in screen order, and what each one may be answered. */
import { z } from 'zod';
import { scrollCategory } from '../db/schema/index.js';

const notSure = z.strictObject({ notSure: z.literal(true) });

// A repeated pick says nothing more, and would later be a duplicate row.
const unique = <T>(values: T[]): T[] => [...new Set(values)];

// The property order is the quiz's order: `nextKey` follows it.
export const answerSchemas = {
  q1_drains: z.union([
    z.strictObject({
      categories: z
        .array(z.enum(scrollCategory.enumValues))
        .min(1)
        .overwrite(unique),
    }),
    notSure,
  ]),
  q2_phone_hours: z.union([
    // 12 means "12h+".
    z.strictObject({ hours: z.int().min(0).max(12) }),
    z.strictObject({ skipped: z.literal(true) }),
  ]),
  q3_topics: z.union([
    z.strictObject({
      // Lower case, as the database returns a uuid.
      topicIds: z.array(z.uuid().toLowerCase()).min(1).overwrite(unique),
    }),
    notSure,
  ]),
  q4_goal: z.strictObject({
    goal: z.enum(['sleep', 'anxiety', 'focus', 'not_sure']),
  }),
  q5_hardest: z.strictObject({
    time: z.enum(['morning', 'daytime', 'evening', 'late_night', 'not_sure']),
  }),
  q6_minutes: z.strictObject({ minutes: z.literal([5, 15, 30]) }),
  q6_format: z.strictObject({
    format: z.enum(['read', 'listen', 'watch', 'do', 'not_sure']),
  }),
};

export type AnswerKey = keyof typeof answerSchemas;
export type Answers = {
  [K in AnswerKey]?: z.infer<(typeof answerSchemas)[K]>;
};
export type Answer = NonNullable<Answers[AnswerKey]>;

export const ANSWER_KEYS = Object.keys(answerSchemas) as AnswerKey[];

export const isAnswerKey = (key: string): key is AnswerKey =>
  (ANSWER_KEYS as string[]).includes(key);

/** `q6_minutes` and `q6_format` are one screen, so they resume as `q6`. */
export const NEXT_KEYS = [
  'q1_drains',
  'q2_phone_hours',
  'q3_topics',
  'q4_goal',
  'q5_hardest',
  'q6',
] as const;

export type NextKey = (typeof NEXT_KEYS)[number];

/** The first screen still missing an answer, `null` when none is. */
export function nextKey(answers: Answers): NextKey | null {
  const missing = ANSWER_KEYS.find((key) => answers[key] === undefined);
  if (missing === undefined) return null;
  return missing === 'q6_minutes' || missing === 'q6_format' ? 'q6' : missing;
}
