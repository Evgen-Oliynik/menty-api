import { createHash, randomBytes } from 'node:crypto';

export const ACCESS_TOKEN_TTL_SECONDS = 15 * 60;
export const REFRESH_TOKEN_TTL_MS = 90 * 24 * 60 * 60 * 1000;
/**
 * How long after a rotation the replaced token may be presented once more:
 * mobile networks lose responses, and the app then retries with the old token.
 * Bounded, because a predecessor accepted for ever would let a thief and the
 * real app take turns without ever being detected.
 */
export const REFRESH_RETRY_WINDOW_SECONDS = 60;

/** The claims of an access token, beside `iat` and `exp`. */
export interface AccessTokenPayload {
  sub: string;
  sid: string;
}

export const createRefreshToken = (): string =>
  randomBytes(32).toString('base64url');

/**
 * What `auth_sessions.refresh_token_hash` holds; the token itself is never
 * stored. A plain SHA-256 is enough for 256 random bits.
 */
export const hashRefreshToken = (token: string): string =>
  createHash('sha256').update(token).digest('hex');
