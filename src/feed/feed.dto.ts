import { ApiProperty } from '@nestjs/swagger';
import { ArrayMaxSize, IsArray, IsUUID } from 'class-validator';
import { feedItemState } from '../db/schema/feed.js';
import { playerKind } from '../db/schema/content.js';
import { contentFormat } from '../db/schema/enums.js';

const localDateProperty = {
  format: 'date',
  example: '2026-10-16',
  description: "Today in the user's time zone",
};

const deliveryTimeProperty = {
  example: '18:00',
  description: "`HH:MM` in the user's time zone",
};

export const positionSecProperty = {
  type: 'integer',
  description: 'Where to continue playing from, in seconds; 0 at the start',
} as const;

export class FeedSource {
  @ApiProperty({ example: 'the-verge' })
  key!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty({ type: String, format: 'uri', nullable: true })
  iconUrl!: string | null;
}

export class FeedAuthor {
  @ApiProperty({ type: String, nullable: true })
  name!: string | null;

  @ApiProperty({ type: String, nullable: true })
  handle!: string | null;

  @ApiProperty({ type: String, nullable: true })
  avatarUrl!: string | null;
}

export class FeedTopic {
  @ApiProperty()
  slug!: string;

  @ApiProperty()
  name!: string;
}

export class FeedCard {
  @ApiProperty({ format: 'uuid' })
  contentItemId!: string;

  @ApiProperty({ type: 'integer', description: '0-based' })
  position!: number;

  @ApiProperty({ type: String, enum: contentFormat.enumValues })
  format!: (typeof contentFormat.enumValues)[number];

  @ApiProperty({ type: String, enum: playerKind.enumValues })
  playerKind!: (typeof playerKind.enumValues)[number];

  @ApiProperty()
  title!: string;

  @ApiProperty({ type: String, nullable: true })
  summary!: string | null;

  @ApiProperty({ type: String, nullable: true })
  imageUrl!: string | null;

  @ApiProperty()
  canonicalUrl!: string;

  @ApiProperty({ type: FeedSource })
  source!: FeedSource;

  @ApiProperty({ type: () => FeedAuthor, nullable: true })
  author!: FeedAuthor | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  publishedAt!: string | null;

  @ApiProperty({
    type: 'integer',
    nullable: true,
    description: 'Reading time or duration, in seconds',
  })
  lengthSec!: number | null;

  @ApiProperty({ type: () => FeedTopic, nullable: true })
  topic!: FeedTopic | null;

  @ApiProperty({ description: '"Why this"' })
  reason!: string;

  @ApiProperty({ type: String, enum: feedItemState.enumValues })
  state!: (typeof feedItemState.enumValues)[number];

  @ApiProperty()
  saved!: boolean;

  @ApiProperty({ description: 'The Reader has the whole article' })
  fullText!: boolean;

  @ApiProperty(positionSecProperty)
  positionSec!: number;
}

export class SeenRequest {
  @ApiProperty({ type: [String], format: 'uuid', maxItems: 30 })
  @IsArray()
  @ArrayMaxSize(30)
  @IsUUID(undefined, { each: true })
  contentItemIds!: string[];
}

export class FeedWaitingResponse {
  @ApiProperty({ type: String, enum: ['waiting'] })
  status!: 'waiting';

  @ApiProperty(localDateProperty)
  localDate!: string;

  @ApiProperty(deliveryTimeProperty)
  deliveryTime!: string;

  @ApiProperty({
    format: 'date-time',
    example: '2026-10-16T15:00:00.000Z',
    description: "When today's feed is due",
  })
  deliversAt!: string;
}

export class FeedBuildingResponse {
  @ApiProperty({ type: String, enum: ['building'] })
  status!: 'building';

  @ApiProperty({ type: 'integer', example: 5 })
  retryAfterSec!: number;
}

export class FeedReadyResponse {
  @ApiProperty({ type: String, enum: ['ready'] })
  status!: 'ready';

  @ApiProperty(localDateProperty)
  localDate!: string;

  @ApiProperty(deliveryTimeProperty)
  deliveryTime!: string;

  @ApiProperty({
    format: 'date-time',
    example: '2026-10-17T15:00:00.000Z',
    description: "When tomorrow's feed is due",
  })
  nextDeliversAt!: string;

  @ApiProperty({
    type: [FeedCard],
    description: 'In feed order, hidden items included',
  })
  items!: FeedCard[];
}

export type FeedTodayResponse =
  FeedWaitingResponse | FeedBuildingResponse | FeedReadyResponse;
