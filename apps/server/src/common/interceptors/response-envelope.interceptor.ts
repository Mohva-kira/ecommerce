/**
 * The unified response envelope mandated by code-standards.md:
 *   { success, data, error, meta }
 *
 * Applied globally so no handler has to remember, and so the shape cannot drift
 * between modules. BigInt is serialised here too (to a decimal string), which is why
 * a controller may return raw domain objects carrying `bigint` fields.
 */
import {
  type CallHandler,
  type ExecutionContext,
  Injectable,
  type NestInterceptor,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import type { Observable } from 'rxjs';
import { map } from 'rxjs/operators';
import type { ApiMeta } from '@corridor/shared';
import { IDEMPOTENCY_CONTEXT, type IdempotencyContext } from '../idempotency/idempotent.decorator';
import { REPLAYED_ENVELOPE, type ReplayedEnvelope } from '../idempotency/idempotency.interceptor';
import { REQUEST_ID_HEADER } from '../middleware/request-id.middleware';
import { serializeBigInt } from '../serialization/bigint';

interface EnvelopedRequest extends Request {
  [IDEMPOTENCY_CONTEXT]?: IdempotencyContext;
  requestId?: string;
}

@Injectable()
export class ResponseEnvelopeInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const http = context.switchToHttp();
    const request = http.getRequest<EnvelopedRequest>();
    const response = http.getResponse<Response>();

    return next.handle().pipe(
      map((payload: unknown) => {
        // An idempotent replay already has a complete, stored envelope. Re-wrapping it
        // would change the bytes, and "byte-for-byte replay" is the whole point.
        if (isReplayed(payload)) return payload.body;

        const meta: ApiMeta = {
          timestamp: new Date().toISOString(),
          requestId: request.requestId ?? String(response.getHeader(REQUEST_ID_HEADER) ?? ''),
          idempotencyKey: request[IDEMPOTENCY_CONTEXT]?.headerKey ?? null,
        };
        return {
          success: true,
          data: serializeBigInt(payload),
          error: null,
          meta,
        };
      }),
    );
  }
}

function isReplayed(value: unknown): value is ReplayedEnvelope {
  return typeof value === 'object' && value !== null && REPLAYED_ENVELOPE in value;
}
