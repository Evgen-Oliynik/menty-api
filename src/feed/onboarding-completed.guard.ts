import {
  ForbiddenException,
  Inject,
  Injectable,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { eq } from 'drizzle-orm';
import type { AuthenticatedRequest } from '../auth/current-auth.decorator.js';
import { DB, type Db } from '../db/db.module.js';
import { users } from '../db/schema/index.js';

/**
 * `403 onboarding_required` until the user has completed onboarding. EVERY feed
 * endpoint must use this guard: the app's routing does not stop a direct API
 * call (docs/adr/adr-feed-locked-until-onboarding.md).
 *
 * Runs after the global `JwtAuthGuard`, so it never goes on a `@Public()` route.
 */
@Injectable()
export class OnboardingCompletedGuard implements CanActivate {
  constructor(@Inject(DB) private readonly db: Db) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const { auth } = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const [user] = await this.db
      .select({ completedAt: users.onboardingCompletedAt })
      .from(users)
      .where(eq(users.id, auth!.userId));
    if (user.completedAt === null) {
      throw new ForbiddenException({
        code: 'onboarding_required',
        message: 'Complete onboarding to get a feed',
      });
    }
    return true;
  }
}
