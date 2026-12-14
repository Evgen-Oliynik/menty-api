import { Inject, Injectable, Logger } from '@nestjs/common';
import { createRemoteJWKSet, errors, jwtVerify } from 'jose';
import type { Identity } from '../accounts.service.js';
import { rejectedIdentityToken } from './identity-token.js';

export const APPLE_ISSUER = 'https://appleid.apple.com' as const;
export const APPLE_JWKS_URL = `${APPLE_ISSUER}/auth/keys` as const;

/** Injection token of `AppleVerifierOptions`, which tests override. */
export const APPLE_VERIFIER_OPTIONS = Symbol('APPLE_VERIFIER_OPTIONS');

export interface AppleVerifierOptions {
  jwksUrl: string;
  /** `APPLE_BUNDLE_ID`, the audience of the app's tokens. */
  bundleId: string;
}

/** Checks an Apple identity token and reads whom it names. */
@Injectable()
export class AppleTokenVerifier {
  private readonly logger = new Logger(AppleTokenVerifier.name);
  private readonly bundleId: string;
  /** Fetches Apple's keys on first use and caches them. */
  private readonly keys: ReturnType<typeof createRemoteJWKSet>;

  constructor(
    @Inject(APPLE_VERIFIER_OPTIONS)
    { jwksUrl, bundleId }: AppleVerifierOptions,
  ) {
    this.bundleId = bundleId;
    this.keys = createRemoteJWKSet(new URL(jwksUrl));
  }

  async verify(identityToken: string): Promise<Identity> {
    try {
      const { payload } = await jwtVerify(identityToken, this.keys, {
        algorithms: ['RS256'],
        issuer: APPLE_ISSUER,
        audience: this.bundleId,
        // `exp` is checked only when present, so require it.
        requiredClaims: ['exp', 'sub'],
      });
      const { sub, email, email_verified: emailVerified } = payload;
      if (!sub) throw new errors.JWTInvalid('Empty "sub" claim');
      return {
        provider: 'apple',
        providerUserId: sub,
        email: typeof email === 'string' ? email : null,
        // Apple sends either form.
        emailVerified: emailVerified === true || emailVerified === 'true',
      };
    } catch (error) {
      throw rejectedIdentityToken(this.logger, 'Apple', error);
    }
  }
}
