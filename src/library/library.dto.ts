import { ApiProperty } from '@nestjs/swagger';
import { playerKind } from '../db/schema/content.js';
import { contentFormat } from '../db/schema/enums.js';
import { FeedAuthor, FeedSource } from '../feed/feed.dto.js';

export class LibraryItem {
  @ApiProperty({ format: 'uuid' })
  contentItemId!: string;

  @ApiProperty({ type: String, enum: contentFormat.enumValues })
  format!: (typeof contentFormat.enumValues)[number];

  @ApiProperty({ type: String, enum: playerKind.enumValues })
  playerKind!: (typeof playerKind.enumValues)[number];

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

  @ApiProperty({
    type: 'integer',
    nullable: true,
    description: 'Reading time or duration, in seconds',
  })
  lengthSec!: number | null;

  @ApiProperty({ type: String, format: 'date-time' })
  savedAt!: string;
}

export class LibraryResponse {
  @ApiProperty({ type: [LibraryItem], description: 'Newest save first' })
  items!: LibraryItem[];
}
