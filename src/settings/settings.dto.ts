import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { answerSchemas } from '../onboarding/answers.js';
import type { UpdateSettings } from './update-settings.js';

const FEED_MINUTES = [...answerSchemas.q6_minutes.shape.minutes.values];
const HARDEST = answerSchemas.q5_hardest.shape.time.options;
const FORMATS = answerSchemas.q6_format.shape.format.options;

type FeedMinutes = (typeof FEED_MINUTES)[number];

/** For the document only: `updateSettingsSchema` is what validates. */
export class UpdateSettingsRequest implements UpdateSettings {
  @ApiPropertyOptional({ type: Number, enum: FEED_MINUTES })
  feedMinutes?: FeedMinutes;

  @ApiPropertyOptional({
    example: '18:00',
    description: "`HH:MM` in the user's time zone, in steps of 5 minutes",
  })
  deliveryTime?: string;
}

export class AnswersSummary {
  @ApiProperty({ type: String, enum: HARDEST })
  hardest!: (typeof HARDEST)[number];

  @ApiProperty({ type: String, enum: FORMATS })
  format!: (typeof FORMATS)[number];
}

export class SettingsResponse {
  @ApiProperty({
    type: Number,
    enum: FEED_MINUTES,
    description: 'The daily length of the feed',
  })
  feedMinutes!: FeedMinutes;

  @ApiProperty({
    example: '18:00',
    description: "`HH:MM` in the user's time zone",
  })
  deliveryTime!: string;

  @ApiProperty({
    type: AnswersSummary,
    description: 'The quiz answers as stored',
  })
  answersSummary!: AnswersSummary;
}
