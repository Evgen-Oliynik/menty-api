import {
  ApiExtraModels,
  ApiProperty,
  ApiPropertyOptional,
  getSchemaPath,
} from '@nestjs/swagger';
import { FeedAuthor, FeedSource } from '../feed/feed.dto.js';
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

@ApiExtraModels(...Object.values(BLOCK_MODELS))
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

  @ApiProperty({
    type: 'array',
    items: {
      oneOf: Object.values(BLOCK_MODELS).map((model) => ({
        $ref: getSchemaPath(model),
      })),
      discriminator: {
        propertyName: 'type',
        mapping: Object.fromEntries(
          Object.entries(BLOCK_MODELS).map(([type, model]) => [
            type,
            getSchemaPath(model),
          ]),
        ),
      },
    },
  })
  blocks!: Block[];
}
