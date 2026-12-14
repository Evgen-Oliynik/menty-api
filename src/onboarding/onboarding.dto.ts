import {
  ApiProperty,
  ApiPropertyOptional,
  type ApiPropertyOptions,
} from '@nestjs/swagger';
import { z } from 'zod';
import { scrollCategory } from '../db/schema/index.js';
import {
  answerSchemas,
  NEXT_KEYS,
  type Answers,
  type NextKey,
} from './answers.js';

// From the schema that validates, so the contract cannot drift from it.
const jsonSchema = (schema: z.ZodType): object =>
  z.toJSONSchema(schema, { target: 'openapi-3.0', io: 'input' });

// Wrapped: on a property, Swagger reads a schema's `required` list as the
// property's own flag and drops it.
const property = (schema: z.ZodType) =>
  ({ allOf: [jsonSchema(schema)] }) as ApiPropertyOptions;

/** The body of `PUT /onboarding/answers/{key}`, for the document only. */
export const saveAnswerBody = {
  type: 'object' as const,
  required: ['answer'],
  additionalProperties: false,
  properties: {
    answer: {
      description: 'Must be the shape that belongs to `key`',
      // `anyOf`: several keys share `{ notSure: true }`.
      anyOf: Object.values(answerSchemas).map(jsonSchema),
    },
  },
};

export class OnboardingAnswers implements Answers {
  @ApiPropertyOptional(property(answerSchemas.q1_drains))
  q1_drains?: Answers['q1_drains'];

  @ApiPropertyOptional(property(answerSchemas.q2_phone_hours))
  q2_phone_hours?: Answers['q2_phone_hours'];

  @ApiPropertyOptional(property(answerSchemas.q3_topics))
  q3_topics?: Answers['q3_topics'];

  @ApiPropertyOptional(property(answerSchemas.q4_goal))
  q4_goal?: Answers['q4_goal'];

  @ApiPropertyOptional(property(answerSchemas.q5_hardest))
  q5_hardest?: Answers['q5_hardest'];

  @ApiPropertyOptional(property(answerSchemas.q6_minutes))
  q6_minutes?: Answers['q6_minutes'];

  @ApiPropertyOptional(property(answerSchemas.q6_format))
  q6_format?: Answers['q6_format'];
}

export class OnboardingResponse {
  @ApiProperty({ type: OnboardingAnswers })
  answers!: OnboardingAnswers;

  @ApiProperty({
    type: String,
    enum: NEXT_KEYS,
    nullable: true,
    description: 'The first quiz screen without an answer',
  })
  nextKey!: NextKey | null;

  @ApiProperty()
  completed!: boolean;
}

const HARDEST = answerSchemas.q5_hardest.shape.time.options;
const GOALS = answerSchemas.q4_goal.shape.goal.options;

export class PlanResponse {
  @ApiProperty({ type: String, enum: HARDEST })
  hardest!: (typeof HARDEST)[number];

  @ApiProperty({ type: String, enum: GOALS })
  goal!: (typeof GOALS)[number];

  @ApiProperty({ example: 15, description: 'The daily length of the feed' })
  feedMinutes!: number;

  @ApiProperty({
    example: '18:00',
    description: "`HH:MM` in the user's time zone",
  })
  deliveryTime!: string;

  @ApiProperty({
    type: [String],
    maxItems: 2,
    description: 'Topic names in pick order, parents before subtopics',
  })
  topTopics!: string[];

  @ApiProperty({ enum: scrollCategory.enumValues, isArray: true })
  drains!: (typeof scrollCategory.enumValues)[number][];

  @ApiProperty({ example: 65 })
  balanceStart!: number;

  @ApiProperty({
    description:
      "Whether today's feed is being rebuilt. Only completion starts a rebuild",
  })
  feedWillUpdate!: boolean;
}
