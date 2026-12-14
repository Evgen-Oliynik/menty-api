import { Logger, UnauthorizedException } from '@nestjs/common';

/** The answer to any identity token that does not check out. */
export function rejectedIdentityToken(
  logger: Logger,
  provider: string,
  error: unknown,
): UnauthorizedException {
  // The message only: jose's errors carry the token's claims. It tells
  // unreachable keys or a wrong client ID apart from a bad token.
  logger.warn(
    `${provider} identity token rejected: ${error instanceof Error ? error.message : 'unknown error'}`,
  );
  return new UnauthorizedException({
    code: 'invalid_identity_token',
    message: 'Invalid identity token',
  });
}
