/**
 * What the guards put on the request, in one place.
 *
 * Declared as explicit interfaces rather than by augmenting Express's `Request`
 * globally: a global augmentation would make `req.user` look always-present to the
 * compiler, including on routes with no auth guard, which is precisely the mistake that
 * turns a missing guard into an unauthenticated data leak instead of a type error.
 */
import type { Request } from 'express';
import type { AdminRole } from '@prisma/client';

export interface AuthenticatedUser {
  readonly id: string;
  readonly deviceId: string;
  readonly kycTier: string;
}

export interface AuthenticatedAdmin {
  readonly id: string;
  readonly roles: readonly AdminRole[];
  readonly sessionId: string;
}

/** A request that passed `JwtAuthGuard`. */
export interface UserRequest extends Request {
  user?: AuthenticatedUser;
  /** Set by `StepUpGuard` once an assertion has been verified and consumed. */
  stepUpVerified?: boolean;
}

/** A request that passed `AdminJwtGuard`. */
export interface AdminRequest extends Request {
  admin?: AuthenticatedAdmin;
}

/**
 * Narrows a request to one that is genuinely authenticated.
 *
 * Used by the `@CurrentUser()` decorator so a handler receives a non-optional user, and
 * so a route that forgot its guard fails loudly at the first access rather than
 * silently treating `undefined` as a user id.
 */
export function requireUser(request: UserRequest): AuthenticatedUser {
  if (!request.user) {
    throw new Error(
      'no authenticated user on the request: this route is missing JwtAuthGuard',
    );
  }
  return request.user;
}

export function requireAdmin(request: AdminRequest): AuthenticatedAdmin {
  if (!request.admin) {
    throw new Error('no authenticated admin on the request: this route is missing AdminJwtGuard');
  }
  return request.admin;
}

/** Extracts a bearer token, or null. Never throws: the guard decides the response. */
export function bearerToken(request: Request): string | null {
  const header = request.headers.authorization;
  if (typeof header !== 'string') return null;
  const [scheme, token] = header.split(' ');
  if (scheme?.toLowerCase() !== 'bearer' || token === undefined || token === '') return null;
  return token;
}
