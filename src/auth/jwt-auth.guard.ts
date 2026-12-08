import {
  Inject,
  Injectable,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { and, eq, isNull } from 'drizzle-orm';
import { DB, type Db } from '../db/db.module.js';
import { authSessions } from '../db/schema/index.js';
import type { AuthenticatedRequest } from './current-auth.decorator.js';
import { IS_PUBLIC } from './public.decorator.js';
import type { AccessTokenPayload } from './tokens.js';

/**
 * The global guard: a request needs a valid access token whose session is not
 * revoked, unless its handler is `@Public()`.
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwt: JwtService,
    @Inject(DB) private readonly db: Db,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean | undefined>(
      IS_PUBLIC,
      [context.getHandler(), context.getClass()],
    );
    if (isPublic) return true;

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const { sub, sid } = await this.verify(request.headers.authorization);

    // Looked up every time, so revoking a session works at once rather than
    // when the access token expires.
    const [session] = await this.db
      .select({ id: authSessions.id })
      .from(authSessions)
      .where(
        and(
          eq(authSessions.id, sid),
          eq(authSessions.userId, sub),
          isNull(authSessions.revokedAt),
        ),
      );
    if (!session) throw new UnauthorizedException();

    request.auth = { userId: sub, sessionId: sid };
    return true;
  }

  private async verify(header?: string): Promise<AccessTokenPayload> {
    const token = /^Bearer (\S+)$/i.exec(header ?? '')?.[1];
    if (!token) throw new UnauthorizedException();
    try {
      return await this.jwt.verifyAsync<AccessTokenPayload>(token);
    } catch {
      throw new UnauthorizedException();
    }
  }
}
