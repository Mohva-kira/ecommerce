/**
 * `@Idempotent({ scope })` — declarative idempotency, per code-standards.md
 * ("Idempotence declarative"). The scope names the logical operation, so the same
 * UUID on two endpoints is two independent records.
 */
import { SetMetadata } from '@nestjs/common';

export const IDEMPOTENT_METADATA = 'corridor:idempotent';

export interface IdempotentOptions {
  /** Logical operation name, e.g. 'transfer:create'. Part of the unique key. */
  readonly scope: string;
}

export const Idempotent = (options: IdempotentOptions): MethodDecorator & ClassDecorator =>
  SetMetadata(IDEMPOTENT_METADATA, options);

/** Where the guard stashes what the interceptor needs, on the request object. */
export const IDEMPOTENCY_CONTEXT = Symbol('corridor:idempotency-context');

export interface IdempotencyContext {
  readonly scope: string;
  /** `${userId}:${headerKey}` — scoped by user, which is why the guard runs after
   *  JwtAuthGuard: an unauthenticated key could collide across users. */
  readonly key: string;
  readonly headerKey: string;
  readonly requestHash: string;
}
