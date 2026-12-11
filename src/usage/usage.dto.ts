import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsRFC3339,
  IsUUID,
  Min,
} from 'class-validator';

/** The surfaces a heartbeat can report; Calm and Talk come with their phases. */
const SURFACES = ['feed', 'reader', 'viewer', 'listener'] as const;

export class HeartbeatRequest {
  @ApiProperty({
    format: 'uuid',
    description: 'One per session, sent with each of its heartbeats',
  })
  @IsUUID()
  clientSessionId!: string;

  @ApiProperty({ type: String, enum: SURFACES })
  @IsIn(SURFACES)
  surface!: (typeof SURFACES)[number];

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Required for every surface but `feed`, refused for `feed`',
  })
  @IsOptional()
  @IsUUID()
  contentItemId?: string;

  @ApiPropertyOptional({ description: 'The item was opened from the feed' })
  @IsOptional()
  @IsBoolean()
  fromFeed?: boolean;

  @ApiProperty({ format: 'date-time' })
  @IsRFC3339()
  startedAt!: string;

  @ApiProperty({
    type: 'integer',
    minimum: 0,
    description: "The session's running total, not an increment",
  })
  @IsInt()
  @Min(0)
  activeSeconds!: number;

  @ApiPropertyOptional({ description: 'This is the last heartbeat' })
  @IsOptional()
  @IsBoolean()
  ended?: boolean;
}

export class FeedLimit {
  @ApiProperty({ type: 'integer' })
  limitSec!: number;

  @ApiProperty({
    type: 'integer',
    description: "Today's time in the feed and in items opened from it",
  })
  usedSec!: number;
}

export class UsageTodayResponse {
  @ApiProperty({ format: 'date' })
  localDate!: string;

  @ApiProperty({ type: FeedLimit })
  feedLimit!: FeedLimit;
}
