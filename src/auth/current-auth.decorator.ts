import { createParamDecorator, type ExecutionContext } from '@nestjs/common';

/** Whom the request's access token speaks for. Set by `JwtAuthGuard`. */
export interface AuthContext {
  userId: string;
  sessionId: string;
}

export type AuthenticatedRequest = {
  headers: { authorization?: string };
  auth?: AuthContext;
};

/** `@CurrentAuth() auth: AuthContext`, on any handler that is not `@Public()`. */
export const CurrentAuth = createParamDecorator(
  (_: unknown, context: ExecutionContext) =>
    context.switchToHttp().getRequest<AuthenticatedRequest>().auth,
);
