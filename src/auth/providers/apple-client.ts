import { Inject, Injectable } from '@nestjs/common';
import { importPKCS8, SignJWT } from 'jose';
import { APPLE_ISSUER } from './apple-token-verifier.js';

export const APPLE_TOKEN_URL = `${APPLE_ISSUER}/auth/token` as const;
export const APPLE_REVOKE_URL = `${APPLE_ISSUER}/auth/revoke` as const;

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
    const response = await this.post(APPLE_TOKEN_URL, {
      code,
      grant_type: 'authorization_code',
    });
    if (!response) return undefined;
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

  /**
   * Ends the app's authorization of the user; does nothing when no key is set.
   * Throws when Apple refuses.
   */
  async revoke(refreshToken: string): Promise<void> {
    const response = await this.post(APPLE_REVOKE_URL, {
      token: refreshToken,
      token_type_hint: 'refresh_token',
    });
    if (response && !response.ok) {
      // A success has no body, and a failure may have none either.
      const body = (await response.json().catch(() => ({}))) as {
        error?: string;
      };
      throw new Error(`Apple answered ${response.status} ${body.error ?? ''}`);
    }
  }

  /** A form post as this app; `undefined`, and no request, without a key. */
  private async post(
    url: string,
    form: Record<string, string>,
  ): Promise<Response | undefined> {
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
    return fetch(url, {
      method: 'POST',
      body: new URLSearchParams({
        client_id: bundleId,
        client_secret: clientSecret,
        ...form,
      }),
      signal: AbortSignal.timeout(10_000),
    });
  }
}
