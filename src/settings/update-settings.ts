/** What `PATCH /settings` takes. */
import { z } from 'zod';
import { answerSchemas } from '../onboarding/answers.js';

/** The Reader's "Aa" sizes, as a factor of its body text. */
export const READER_TEXT_SCALES = [0.875, 1, 1.125, 1.25] as const;

export const updateSettingsSchema = z.strictObject({
  // The lengths the quiz offers.
  feedMinutes: answerSchemas.q6_minutes.shape.minutes.optional(),
  deliveryTime: z
    .string()
    .regex(
      /^([01]\d|2[0-3]):[0-5][05]$/,
      'must be HH:MM from 00:00 to 23:55, in steps of 5 minutes',
    )
    .optional(),
  readerTextScale: z.literal(READER_TEXT_SCALES).optional(),
});

export type UpdateSettings = z.infer<typeof updateSettingsSchema>;
