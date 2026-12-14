import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsEmail,
  IsIn,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  ValidateNested,
} from 'class-validator';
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

export class RefreshRequest {
  @ApiProperty({ description: 'The latest refresh token of this session' })
  @IsString()
  @IsNotEmpty()
  refreshToken!: string;
}

export class AuthUser {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  isAnonymous!: boolean;

  @ApiProperty()
  onboardingCompleted!: boolean;

  @ApiProperty({ type: String, nullable: true })
  displayName!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'From the sign-in; null for an anonymous user',
  })
  email!: string | null;
}

export class TokenPair {
  @ApiProperty({ description: 'JWT, valid for 15 minutes' })
  accessToken!: string;

  @ApiProperty({ description: 'Opaque, valid for 90 days, works once' })
  refreshToken!: string;
}

export class AuthResponse extends TokenPair {
  @ApiProperty({ type: AuthUser })
  user!: AuthUser;
}

export class GoogleSignInRequest {
  @ApiProperty({ description: 'The ID token Google Sign-In gave the app' })
  @IsString()
  @IsNotEmpty()
  idToken!: string;
}

/** Apple's `fullName`; each part may be null, as the phone gives it. */
export class AppleFullName {
  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @IsString()
  givenName?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @IsString()
  familyName?: string | null;
}

export class AppleSignInRequest {
  @ApiProperty({ description: 'The identity token Apple gave the app' })
  @IsString()
  @IsNotEmpty()
  identityToken!: string;

  @ApiProperty({ description: 'The authorization code that came with it' })
  @IsString()
  @IsNotEmpty()
  authorizationCode!: string;

  @ApiPropertyOptional({
    type: AppleFullName,
    nullable: true,
    description: 'Apple gives it on the first sign-in only',
  })
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => AppleFullName)
  fullName?: AppleFullName | null;
}

/** Trimmed and lowercased: the form an email account is identified by. */
const normalizeEmail = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().toLowerCase() : value;

export class EmailStartRequest {
  @ApiProperty({ maxLength: 254, example: 'ada@example.com' })
  @Transform(normalizeEmail)
  @IsEmail()
  // The longest address that exists; it fits `provider_user_id`.
  @MaxLength(254)
  email!: string;
}

export class EmailVerifyRequest extends EmailStartRequest {
  @ApiProperty({ pattern: '^\\d{6}$', example: '042917' })
  @Matches(/^\d{6}$/)
  code!: string;
}

/** The answer of every sign-in with a provider. */
export class SignInResponse extends AuthResponse {
  @ApiProperty({
    description:
      'True when the account already existed: the anonymous user was merged into it and no longer exists',
  })
  switched!: boolean;
}

/** A device that is signed in. */
export class AuthSessionResponse {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ enum: devicePlatform.enumValues, nullable: true })
  platform!: (typeof devicePlatform.enumValues)[number] | null;

  @ApiProperty({ type: String, nullable: true })
  osVersion!: string | null;

  @ApiProperty({ type: String, nullable: true })
  appVersion!: string | null;

  @ApiProperty({
    format: 'date-time',
    description: 'Its sign-in or latest token refresh',
  })
  lastUsedAt!: string;

  @ApiProperty({ description: 'True for the session that asks' })
  current!: boolean;
}
