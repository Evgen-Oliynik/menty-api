import {
  Inject,
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { createRemoteJWKSet, errors, jwtVerify } from 'jose';
import type { Identity } from '../accounts.service.js';

export const GOOGLE_JWKS_URL =
  'https://www.googleapis.com/oauth2/v3/certs' as const;

/** Injection token of `GoogleVerifierOptions`, which tests override. */
export const GOOGLE_VERIFIER_OPTIONS = Symbol('GOOGLE_VERIFIER_OPTIONS');

export interface GoogleVerifierOptions {
  jwksUrl: string;
  /** `GOOGLE_WEB_CLIENT_ID`; without it Google sign-in is off. */
  clientId: string | undefined;
}

/** Checks a Google ID token and reads whom it names. */
@Injectable()
export class GoogleTokenVerifier {
  private readonly logger = new Logger(GoogleTokenVerifier.name);
  private readonly clientId: string | undefined;
  /** Fetches Google's keys on first use and caches them. */
  private readonly keys: ReturnType<typeof createRemoteJWKSet>;

  constructor(
    @Inject(GOOGLE_VERIFIER_OPTIONS)
    { jwksUrl, clientId }: GoogleVerifierOptions,
  ) {
    this.clientId = clientId;
    this.keys = createRemoteJWKSet(new URL(jwksUrl));
  }

  async verify(idToken: string): Promise<Identity> {
    // Checked first: an empty audience would not be checked at all.
    if (!this.clientId) {
      throw new ServiceUnavailableException({
        code: 'provider_not_configured',
        message: 'Google sign-in is not configured',
      });
    }
    try {
      const { payload } = await jwtVerify(idToken, this.keys, {
        algorithms: ['RS256'],
        issuer: ['accounts.google.com', 'https://accounts.google.com'],
        audience: this.clientId,
        // `exp` is checked only when present, so require it.
        requiredClaims: ['exp', 'sub'],
      });
      const { sub, email, email_verified: emailVerified, name } = payload;
      if (!sub) throw new errors.JWTInvalid('Empty "sub" claim');
      return {
        provider: 'google',
        providerUserId: sub,
        email: typeof email === 'string' ? email : null,
        emailVerified: emailVerified === true,
        displayName: typeof name === 'string' ? name : undefined,
      };
    } catch (error) {
      // The message only: jose's errors carry the token's claims. It tells
      // unreachable keys or a wrong client ID apart from a bad token.
      this.logger.warn(
        `Google ID token rejected: ${error instanceof Error ? error.message : 'unknown error'}`,
      );
      throw new UnauthorizedException({
        code: 'invalid_identity_token',
        message: 'Invalid identity token',
      });
    }
  }
}
