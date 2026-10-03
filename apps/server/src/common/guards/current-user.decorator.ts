import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import {
  requireAdmin,
  requireUser,
  type AdminRequest,
  type AuthenticatedAdmin,
  type AuthenticatedUser,
  type UserRequest,
} from './request-context';

/**
 * Injects the authenticated user as a NON-optional value.
 *
 * `requireUser` throws if the guard did not run, so a route that forgot `JwtAuthGuard`
 * fails on its first access instead of treating `undefined` as a user id and quietly
 * querying every user's rows.
 */
export const CurrentUser = createParamDecorator(
  (_data: unknown, context: ExecutionContext): AuthenticatedUser =>
    requireUser(context.switchToHttp().getRequest<UserRequest>()),
);

export const CurrentAdmin = createParamDecorator(
  (_data: unknown, context: ExecutionContext): AuthenticatedAdmin =>
    requireAdmin(context.switchToHttp().getRequest<AdminRequest>()),
);
