import { ApiProperty } from '@nestjs/swagger';
import { IsBoolean } from 'class-validator';

export class SourceResponse {
  @ApiProperty({ example: 'the-verge' })
  key!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty({ type: String, format: 'uri', nullable: true })
  iconUrl!: string | null;

  @ApiProperty({ description: "The user's feed picks from this source" })
  enabled!: boolean;
}

export class SourcesResponse {
  @ApiProperty({ type: [SourceResponse], description: 'By name' })
  sources!: SourceResponse[];
}

export class UpdateSourceRequest {
  @ApiProperty()
  @IsBoolean()
  enabled!: boolean;
}
