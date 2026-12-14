import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsNotEmpty, IsString, MaxLength, ValidateIf } from 'class-validator';
import { AuthUser } from '../auth/auth.dto.js';
import { IsIanaTimeZone } from '../common/time/is-iana-time-zone.js';

// Unlike `@IsOptional()`, still validates `null`, which no column here takes.
const MayBeOmitted = () => ValidateIf((_, value) => value !== undefined);

export class UpdateMeRequest {
  @ApiPropertyOptional({
    maxLength: 64,
    description: 'IANA time zone name',
    example: 'Europe/Kyiv',
  })
  @MayBeOmitted()
  @IsIanaTimeZone()
  timezone?: string;

  @ApiPropertyOptional({ maxLength: 16, example: 'en-US' })
  @MayBeOmitted()
  @IsString()
  @IsNotEmpty()
  @MaxLength(16)
  locale?: string;
}

export class MeResponse extends AuthUser {
  @ApiProperty({
    description: 'IANA time zone name',
    example: 'Europe/Kyiv',
  })
  timezone!: string;

  @ApiProperty({ example: 'en-US' })
  locale!: string;

  @ApiProperty({ format: 'date-time' })
  createdAt!: string;
}
