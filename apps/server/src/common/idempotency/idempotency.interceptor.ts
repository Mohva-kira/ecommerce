/**
 * claim -> execute -> persist.
 *
 * The interceptor, not the guard, owns the lifecycle because only an interceptor can
 * observe the response. On a 5xx the claim is RELEASED rather than stored: a cached
 * server error would poison the key permanently for a transfer that may never have
 * happened.
 *
 * On a replay it short-circuits the handler entirely and writes the stored status and
 * body back byte-for-byte, with `Idempotent-Replay: true` so a client (and the e2e
 * test for success criterion #2) can tell a replay from a fresh execution.
 */
import {
  type CallHandler,
  type ExecutionContext,
  Injectable,
  type NestInterceptor,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { Observable, from, of, throwError } from 'rxjs';
import { catchError, switchMap } from 'rxjs/operators';
import { DomainError, IdempotencyKeyReuseError, IdempotentRequestInProgressError } from '../errors/domain-error';
import { IDEMPOTENCY_CONTEXT, type IdempotencyContext } from './idempotent.decorator';
import { IdempotencyService } from './idempotency.service';

/** Marker so the response-envelope interceptor passes a replay through untouched. */
export const REPLAYED_ENVELOPE = Symbol('corridor:replayed-envelope');

export interface ReplayedEnvelope {
  readonly [REPLAYED_ENVELOPE]: true;
  readonly status: number;
  readonly body: unknown;
}

interface IdempotentRequest extends Request {
  [IDEMPOTENCY_CONTEXT]?: IdempotencyContext;
}

@Injectable()
export class IdempotencyInterceptor implements NestInterceptor {
  constructor(private readonly idempotency: IdempotencyService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const http = context.switchToHttp();
    const request = http.getRequest<IdempotentRequest>();
    const ctx = request[IDEMPOTENCY_CONTEXT];
    // Not an idempotent route (no decorator): nothing to do.
    if (ctx === undefined) return next.handle();

    const response = http.getResponse<Response>();

    return from(
      this.idempotency.claim({
        scope: ctx.scope,
        key: ctx.key,
        requestHash: ctx.requestHash,
      }),
    ).pipe(
      switchMap((claim) => {
        switch (claim.kind) {
          case 'MISMATCH':
            // Same key, different body. A client bug mapping two amounts onto one key;
            // replaying the first response would confirm a transfer that was not asked
            // for.
            return throwError(() => new IdempotencyKeyReuseError());

          case 'IN_PROGRESS':
            // Deliberately NOT blocking. See IdempotencyService.
            return throwError(
              () => new IdempotentRequestInProgressError(claim.retryAfterSeconds),
            );

          case 'REPLAY': {
            response.setHeader('Idempotent-Replay', 'true');
            response.status(claim.response.status);
            const replayed: ReplayedEnvelope = {
              [REPLAYED_ENVELOPE]: true,
              status: claim.response.status,
              body: claim.response.body,
            };
            return of(replayed);
          }

          case 'CLAIMED':
            // The record is written BEFORE the response is emitted (switchMap, not
            // tap): if the process died between replying and persisting, a retry
            // would re-execute a transfer that already happened.
            return next.handle().pipe(
              switchMap((body) =>
                from(
                  this.idempotency.complete({
                    scope: ctx.scope,
                    key: ctx.key,
                    status: response.statusCode,
                    body,
                    resourceId: extractResourceId(body),
                  }),
                ).pipe(switchMap(() => of(body))),
              ),
              catchError((error: unknown) =>
                from(this.onError(ctx, error)).pipe(
                  switchMap(() => throwError(() => error)),
                ),
              ),
            );
        }
      }),
    );
  }

  /**
   * Decides whether a failure is cacheable.
   *
   * A deterministic client error (4xx domain error) IS cached: replaying it returns
   * the same refusal, which is what the client expects. A 5xx or an unknown throw is
   * NOT cached — we cannot tell whether the operation partially took effect, so the
   * client must be able to retry with the same key and let the database dedupe.
   */
  private async onError(ctx: IdempotencyContext, error: unknown): Promise<void> {
    const isDeterministicClientError =
      error instanceof DomainError && error.httpStatus >= 400 && error.httpStatus < 500;
    if (isDeterministicClientError) {
      await this.idempotency.complete({
        scope: ctx.scope,
        key: ctx.key,
        status: error.httpStatus,
        body: {
          success: false,
          error: { code: error.code, message: error.message, details: error.details ?? null },
        },
      });
      return;
    }
    await this.idempotency.release(ctx.scope, ctx.key);
  }
}

/** Best-effort correlation of the created resource, for the admin timeline. */
function extractResourceId(body: unknown): string | null {
  if (typeof body !== 'object' || body === null) return null;
  const candidate = body as { id?: unknown; transfer?: { id?: unknown } };
  if (typeof candidate.id === 'string') return candidate.id;
  if (typeof candidate.transfer?.id === 'string') return candidate.transfer.id;
  return null;
}
