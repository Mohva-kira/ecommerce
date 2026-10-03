/**
 * The single place where an exception becomes an HTTP response.
 *
 * Maps every failure onto the `ERROR_CODE` registry from @corridor/shared, because
 * the three clients branch on that code and never on an HTTP status or a message
 * string. Anything unrecognised becomes `INTERNAL_ERROR` with a generic message: an
 * unexpected throw must not leak a stack trace, a SQL fragment or a provider payload
 * to a mobile client.
 */
import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { ERROR_CODE, type ApiError, type ApiMeta, type ErrorCode } from '@corridor/shared';
import { Prisma } from '@prisma/client';
import { ZodError } from 'zod';
import { DomainError } from '../errors/domain-error';
import { IDEMPOTENCY_CONTEXT, type IdempotencyContext } from '../idempotency/idempotent.decorator';
import { REQUEST_ID_HEADER } from '../middleware/request-id.middleware';
import { serializeBigInt } from '../serialization/bigint';

interface FilteredRequest extends Request {
  requestId?: string;
  [IDEMPOTENCY_CONTEXT]?: IdempotencyContext;
}

interface Mapped {
  status: number;
  code: ErrorCode;
  message: string;
  fields?: Record<string, string[]> | undefined;
  details?: unknown;
  retryAfterSeconds?: number | undefined;
  /** Logged at error level rather than warn: something is actually broken. */
  isServerFault: boolean;
}

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('ExceptionFilter');

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const request = http.getRequest<FilteredRequest>();
    const response = http.getResponse<Response>();

    const mapped = this.map(exception);

    if (mapped.isServerFault) {
      this.logger.error(
        `${request.method} ${request.url} -> ${mapped.status} ${mapped.code}: ${mapped.message}`,
        exception instanceof Error ? exception.stack : undefined,
      );
    } else {
      this.logger.warn(`${request.method} ${request.url} -> ${mapped.status} ${mapped.code}`);
    }

    if (mapped.retryAfterSeconds !== undefined) {
      response.setHeader('Retry-After', String(mapped.retryAfterSeconds));
    }

    const error: ApiError = {
      code: mapped.code,
      message: mapped.message,
      ...(mapped.fields === undefined ? {} : { fields: mapped.fields }),
      ...(mapped.details === undefined
        ? {}
        : { details: serializeBigInt(mapped.details) }),
    };
    const meta: ApiMeta = {
      timestamp: new Date().toISOString(),
      requestId: request.requestId ?? String(response.getHeader(REQUEST_ID_HEADER) ?? ''),
      idempotencyKey: request[IDEMPOTENCY_CONTEXT]?.headerKey ?? null,
    };

    response.status(mapped.status).json({ success: false, data: null, error, meta });
  }

  private map(exception: unknown): Mapped {
    // --- Our own domain errors: already carry a code and a status. ------------
    if (exception instanceof DomainError) {
      const base: Mapped = {
        status: exception.httpStatus,
        code: exception.code,
        message: exception.message,
        isServerFault: exception.httpStatus >= 500,
      };
      if (exception.details !== undefined) base.details = exception.details;
      if (exception.retryAfterSeconds !== undefined) {
        base.retryAfterSeconds = exception.retryAfterSeconds;
      }
      const fields = (exception as { fields?: Record<string, string[]> }).fields;
      if (fields !== undefined) base.fields = fields;
      return base;
    }

    // --- Boundary validation --------------------------------------------------
    if (exception instanceof ZodError) {
      const fields: Record<string, string[]> = {};
      for (const issue of exception.issues) {
        const path = issue.path.join('.') || '(root)';
        (fields[path] ??= []).push(issue.message);
      }
      return {
        status: HttpStatus.UNPROCESSABLE_ENTITY,
        code: ERROR_CODE.VALIDATION_FAILED,
        message: 'request validation failed',
        fields,
        isServerFault: false,
      };
    }

    // --- Database ------------------------------------------------------------
    if (
      exception instanceof Prisma.PrismaClientKnownRequestError ||
      exception instanceof Prisma.PrismaClientUnknownRequestError
    ) {
      const message = exception.message;
      // The immutability and balance triggers raise named exceptions; surfacing the
      // right code makes an invariant breach unmistakable in logs and in tests.
      if (message.includes('LEDGER_IMMUTABLE')) {
        return {
          status: HttpStatus.INTERNAL_SERVER_ERROR,
          code: ERROR_CODE.LEDGER_IMMUTABLE,
          message: 'the ledger is append-only',
          isServerFault: true,
        };
      }
      if (message.includes('LEDGER_UNBALANCED')) {
        return {
          status: HttpStatus.INTERNAL_SERVER_ERROR,
          code: ERROR_CODE.LEDGER_UNBALANCED,
          message: 'a ledger journal did not balance',
          isServerFault: true,
        };
      }
      if (exception instanceof Prisma.PrismaClientKnownRequestError) {
        if (exception.code === 'P2025') {
          return {
            status: HttpStatus.NOT_FOUND,
            code: ERROR_CODE.NOT_FOUND,
            message: 'resource not found',
            isServerFault: false,
          };
        }
        if (exception.code === 'P2002') {
          return {
            status: HttpStatus.CONFLICT,
            code: ERROR_CODE.VALIDATION_FAILED,
            message: 'a resource with these unique values already exists',
            isServerFault: false,
          };
        }
      }
      return {
        status: HttpStatus.INTERNAL_SERVER_ERROR,
        code: ERROR_CODE.INTERNAL_ERROR,
        message: 'internal error',
        isServerFault: true,
      };
    }

    // --- Nest's own exceptions (ValidationPipe, 404 router, guards) -----------
    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const payload = exception.getResponse();
      return {
        status,
        code: httpStatusToErrorCode(status),
        message: extractMessage(payload, exception.message),
        ...(extractFields(payload) === undefined ? {} : { fields: extractFields(payload) }),
        isServerFault: status >= 500,
      };
    }

    return {
      status: HttpStatus.INTERNAL_SERVER_ERROR,
      code: ERROR_CODE.INTERNAL_ERROR,
      message: 'internal error',
      isServerFault: true,
    };
  }
}

/**
 * HTTP status to error code, as a lookup table.
 *
 * A table rather than a switch: `getStatus()` hands us a plain `number` while
 * `HttpStatus` is a numeric enum, so a switch compares the two kinds and has to be
 * silenced. Indexing a `Record<number, ErrorCode>` expresses the same mapping with no
 * comparison to silence, and it reads as the data it is.
 */
const HTTP_STATUS_TO_ERROR_CODE: Readonly<Record<number, ErrorCode>> = {
  [HttpStatus.BAD_REQUEST]: ERROR_CODE.VALIDATION_FAILED,
  [HttpStatus.UNPROCESSABLE_ENTITY]: ERROR_CODE.VALIDATION_FAILED,
  [HttpStatus.UNAUTHORIZED]: ERROR_CODE.UNAUTHENTICATED,
  [HttpStatus.FORBIDDEN]: ERROR_CODE.FORBIDDEN,
  [HttpStatus.NOT_FOUND]: ERROR_CODE.NOT_FOUND,
  [HttpStatus.TOO_MANY_REQUESTS]: ERROR_CODE.RATE_LIMITED,
  [HttpStatus.SERVICE_UNAVAILABLE]: ERROR_CODE.SERVICE_TEMPORARILY_UNAVAILABLE,
};

function httpStatusToErrorCode(status: number): ErrorCode {
  const mapped = HTTP_STATUS_TO_ERROR_CODE[status];
  if (mapped !== undefined) return mapped;
  // Anything unmapped: a 5xx is ours to own, a 4xx is the caller's input.
  return status >= 500 ? ERROR_CODE.INTERNAL_ERROR : ERROR_CODE.VALIDATION_FAILED;
}

function extractMessage(payload: unknown, fallback: string): string {
  if (typeof payload === 'string') return payload;
  if (typeof payload === 'object' && payload !== null && 'message' in payload) {
    const message = (payload as { message: unknown }).message;
    if (typeof message === 'string') return message;
    if (Array.isArray(message)) return message.map(String).join('; ');
  }
  return fallback;
}

function extractFields(payload: unknown): Record<string, string[]> | undefined {
  if (typeof payload !== 'object' || payload === null || !('message' in payload)) return undefined;
  const message = (payload as { message: unknown }).message;
  if (!Array.isArray(message)) return undefined;
  // Nest's ValidationPipe emits a flat array of strings. Grouping them under a
  // single key keeps the envelope shape honest rather than inventing field paths.
  return { body: message.map(String) };
}
