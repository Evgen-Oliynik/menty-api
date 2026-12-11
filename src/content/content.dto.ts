import {
  ApiExtraModels,
  ApiProperty,
  ApiPropertyOptional,
  getSchemaPath,
} from '@nestjs/swagger';
import { IsBoolean, IsInt, IsOptional, Max, Min } from 'class-validator';
import { playerKind } from '../db/schema/content.js';
import { contentFormat } from '../db/schema/enums.js';
import {
  FeedAuthor,
  FeedSource,
  positionSecProperty,
} from '../feed/feed.dto.js';
import type { Block, Span } from './html-to-blocks.js';

type BlockOf<T extends Block['type']> = Extract<Block, { type: T }>;

export class ReaderSpan implements Span {
  @ApiProperty()
  text!: string;

  @ApiPropertyOptional()
  bold?: boolean;

  @ApiPropertyOptional()
  italic?: boolean;

  @ApiPropertyOptional({ description: 'The span is a link to here' })
  href?: string;
}

export class ReaderHeadingBlock implements BlockOf<'heading'> {
  @ApiProperty({ type: String, enum: ['heading'] })
  type!: 'heading';

  @ApiProperty({ type: Number, enum: [2, 3] })
  level!: 2 | 3;

  @ApiProperty({ type: [ReaderSpan] })
  spans!: ReaderSpan[];
}

export class ReaderParagraphBlock implements BlockOf<'paragraph'> {
  @ApiProperty({ type: String, enum: ['paragraph'] })
  type!: 'paragraph';

  @ApiProperty({ type: [ReaderSpan] })
  spans!: ReaderSpan[];
}

export class ReaderQuoteBlock implements BlockOf<'quote'> {
  @ApiProperty({ type: String, enum: ['quote'] })
  type!: 'quote';

  @ApiProperty({ type: [ReaderSpan] })
  spans!: ReaderSpan[];
}

@ApiExtraModels(ReaderSpan)
export class ReaderListBlock implements BlockOf<'list'> {
  @ApiProperty({ type: String, enum: ['list'] })
  type!: 'list';

  @ApiProperty()
  ordered!: boolean;

  @ApiProperty({
    type: 'array',
    items: { type: 'array', items: { $ref: getSchemaPath(ReaderSpan) } },
    description: 'The spans of each item',
  })
  items!: ReaderSpan[][];
}

export class ReaderImageBlock implements BlockOf<'image'> {
  @ApiProperty({ type: String, enum: ['image'] })
  type!: 'image';

  @ApiProperty({ format: 'uri' })
  url!: string;

  @ApiPropertyOptional()
  alt?: string;

  @ApiPropertyOptional()
  caption?: string;
}

const BLOCK_MODELS = {
  heading: ReaderHeadingBlock,
  paragraph: ReaderParagraphBlock,
  quote: ReaderQuoteBlock,
  list: ReaderListBlock,
  image: ReaderImageBlock,
} satisfies Record<Block['type'], unknown>;

export class YoutubePlayback {
  @ApiProperty({ type: String, enum: ['youtube'] })
  type!: 'youtube';

  @ApiProperty()
  videoId!: string;
}

export class AudioPlayback {
  @ApiProperty({ type: String, enum: ['audio'] })
  type!: 'audio';

  @ApiProperty({ format: 'uri' })
  audioUrl!: string;

  @ApiProperty()
  mime!: string;
}

export type Playback = YoutubePlayback | AudioPlayback;

const PLAYBACK_MODELS = {
  youtube: YoutubePlayback,
  audio: AudioPlayback,
} satisfies Record<Playback['type'], unknown>;

/** A property that is one of `models`, told apart by its `type`. */
const unionByType = (models: Record<string, new () => unknown>) => ({
  oneOf: Object.values(models).map((model) => ({
    $ref: getSchemaPath(model),
  })),
  discriminator: {
    propertyName: 'type',
    mapping: Object.fromEntries(
      Object.entries(models).map(([type, model]) => [
        type,
        getSchemaPath(model),
      ]),
    ),
  },
});

@ApiExtraModels(
  ...Object.values(BLOCK_MODELS),
  ...Object.values(PLAYBACK_MODELS),
)
export class ContentResponse {
  @ApiProperty({ format: 'uuid' })
  contentItemId!: string;

  @ApiProperty()
  title!: string;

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

  @ApiProperty({
    description: '`blocks` are the whole article, not just its excerpt',
  })
  fullText!: boolean;

  @ApiProperty({ type: 'array', items: unionByType(BLOCK_MODELS) })
  blocks!: Block[];

  @ApiProperty({ type: String, enum: contentFormat.enumValues })
  format!: (typeof contentFormat.enumValues)[number];

  @ApiProperty({ type: String, enum: playerKind.enumValues })
  playerKind!: (typeof playerKind.enumValues)[number];

  @ApiProperty({
    ...unionByType(PLAYBACK_MODELS),
    nullable: true,
    description: 'What a player needs; `null` where there is nothing to play',
  })
  playback!: Playback | null;

  @ApiProperty(positionSecProperty)
  positionSec!: number;
}

/** The most an `integer` column holds. */
const MAX_POSITION_SEC = 2_147_483_647;

export class ProgressRequest {
  @ApiProperty({ type: 'integer', minimum: 0, maximum: MAX_POSITION_SEC })
  @IsInt()
  @Min(0)
  @Max(MAX_POSITION_SEC)
  positionSec!: number;

  @ApiPropertyOptional({
    description: 'It played to the end, so the next play starts over',
  })
  @IsOptional()
  @IsBoolean()
  completed?: boolean;
}
