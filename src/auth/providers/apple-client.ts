import { Inject, Injectable } from '@nestjs/common';
import { importPKCS8, SignJWT } from 'jose';
import { APPLE_ISSUER } from './apple-token-verifier.js';

export const APPLE_TOKEN_URL = `${APPLE_ISSUER}/auth/token` as const;

/** Injection token of `AppleClientOptions`. */
export const APPLE_CLIENT_OPTIONS = Symbol('APPLE_CLIENT_OPTIONS');

export interface AppleClientOptions {
  bundleId: string;
  /** The Sign in with Apple key; without all three, Apple is not called. */
  teamId: string | undefined;
  keyId: string | undefined;
  /** The `.p8` content, its line breaks as they are or written as `\n`. */
  privateKey: string | undefined;
}

/** The calls the API makes to Apple's servers. */
@Injectable()
export class AppleClient {
  constructor(
    @Inject(APPLE_CLIENT_OPTIONS)
    private readonly options: AppleClientOptions,
  ) {}

  /**
   * Swaps the app's authorization code for a refresh token; `undefined` when
   * no key is set. Throws when Apple does not give one.
   */
  async exchangeCode(code: string): Promise<string | undefined> {
    const { bundleId, teamId, keyId, privateKey } = this.options;
    if (!teamId || !keyId || !privateKey) return undefined;

    const clientSecret = await new SignJWT()
      .setProtectedHeader({ alg: 'ES256', kid: keyId })
      .setIssuer(teamId)
      .setSubject(bundleId)
      .setAudience(APPLE_ISSUER)
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(await importPKCS8(privateKey.replaceAll('\\n', '\n'), 'ES256'));
    const response = await fetch(APPLE_TOKEN_URL, {
      method: 'POST',
      body: new URLSearchParams({
        client_id: bundleId,
        client_secret: clientSecret,
        code,
        grant_type: 'authorization_code',
      }),
      signal: AbortSignal.timeout(10_000),
    });
    const body = (await response.json()) as {
      refresh_token?: string;
      error?: string;
    };
    if (!response.ok || !body.refresh_token) {
      // Apple's error name, such as `invalid_grant`; never the code.
      throw new Error(
        `Apple answered ${response.status} ${body.error ?? 'without a refresh token'}`,
      );
    }
    return body.refresh_token;
  }
}
