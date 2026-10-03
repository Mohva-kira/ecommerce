/**
 * Validates the `Idempotency-Key` header and computes the canonical request hash.
 *
 * ORDERING MATTERS: this guard must run AFTER JwtAuthGuard, because the key is
 * namespaced by `userId`. An unauthenticated key would be globally scoped, and two
 * users generating the same UUID (or one user replaying another's key) would collide
 * on a financial mutation. Nest runs guards in declaration order, so controllers
 * declare `@UseGuards(JwtAuthGuard, StepUpGuard, IdempotencyGuard)`.
 *
 * The guard only validates and annotates; the interceptor does the claim/persist,
 * because an interceptor can see the response and a guard cannot.
 */
import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import {
  IdempotencyKeyRequiredError,
  InvalidIdempotencyKeyError,
  UnauthenticatedError,
} from '../errors/domain-error';
import { isUuidV7 } from '../ids/uuid';
import {
  IDEMPOTENCY_CONTEXT,
  IDEMPOTENT_METADATA,
  type IdempotencyContext,
  type IdempotentOptions,
} from './idempotent.decorator';
import { requestHash } from './request-hash';

export const IDEMPOTENCY_HEADER = 'idempotency-key';

/** Shape the auth guard puts on the request. Declared here to avoid a cycle. */
interface AuthenticatedRequest extends Request {
  user?: { id: string };
  [IDEMPOTENCY_CONTEXT]?: IdempotencyContext;
}

@Injectable()
export class IdempotencyGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const options = this.reflector.getAllAndOverride<IdempotentOptions | undefined>(
      IDEMPOTENT_METADATA,
      [context.getHandler(), context.getClass()],
    );
    // No decorator means this route is not a financial mutation; nothing to enforce.
    if (options === undefined) return true;

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();

    const raw = request.headers[IDEMPOTENCY_HEADER];
    const headerKey = Array.isArray(raw) ? raw[0] : raw;
    if (headerKey === undefined || headerKey.trim() === '') {
      throw new IdempotencyKeyRequiredError();
    }
    // UUIDv7 specifically, not "any UUID": invariant #1 names the version, and the
    // embedded timestamp is what lets the sweep reason about age.
    if (!isUuidV7(headerKey)) throw new InvalidIdempotencyKeyError();

    const userId = request.user?.id;
    if (userId === undefined) {
      // Reaching here means the guard order is wrong. Failing loudly is the only safe
      // response: a globally scoped financial idempotency key is a cross-user bug.
      throw new UnauthenticatedError(
        'IdempotencyGuard must run after JwtAuthGuard so the key is scoped by user',
      );
    }

    const ctx: IdempotencyContext = {
      scope: options.scope,
      key: `${userId}:${headerKey}`,
      headerKey,
      requestHash: requestHash({
        method: request.method,
        path: request.path,
        body: request.body,
      }),
    };
    request[IDEMPOTENCY_CONTEXT] = ctx;
    return true;
  }
}
