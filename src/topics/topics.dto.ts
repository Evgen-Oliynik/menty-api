import { ApiProperty } from '@nestjs/swagger';

export class SubtopicResponse {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'music-lo-fi' })
  slug!: string;

  @ApiProperty({ example: 'Lo-fi' })
  name!: string;
}

export class TopicResponse {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'music' })
  slug!: string;

  @ApiProperty({ example: 'Music' })
  name!: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Absolute URL of the SVG icon, `null` when there is none',
    example: 'http://localhost:3000/topic-icons/music.svg',
  })
  iconUrl!: string | null;

  @ApiProperty({ type: [SubtopicResponse] })
  subtopics!: SubtopicResponse[];
}
