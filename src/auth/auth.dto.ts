import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { IsIanaTimeZone } from '../common/time/is-iana-time-zone.js';
import { devicePlatform } from '../db/schema/index.js';

export class AnonymousSignInRequest {
  @ApiProperty({ enum: devicePlatform.enumValues })
  @IsIn(devicePlatform.enumValues)
  platform!: (typeof devicePlatform.enumValues)[number];

  @ApiProperty({ maxLength: 32, example: '1.0.0' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(32)
  appVersion!: string;

  @ApiProperty({ maxLength: 32, example: '19.2' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(32)
  osVersion!: string;

  @ApiProperty({
    maxLength: 64,
    description: 'IANA time zone name',
    example: 'Europe/Kyiv',
  })
  @IsIanaTimeZone()
  timezone!: string;

  @ApiProperty({ maxLength: 16, example: 'en-US' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(16)
  locale!: string;
}

export class AuthUser {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  isAnonymous!: boolean;

  @ApiProperty()
  onboardingCompleted!: boolean;
}

export class AuthResponse {
  @ApiProperty({ description: 'JWT, valid for 15 minutes' })
  accessToken!: string;

  @ApiProperty({ description: 'Opaque, valid for 90 days' })
  refreshToken!: string;

  @ApiProperty({ type: AuthUser })
  user!: AuthUser;
}
