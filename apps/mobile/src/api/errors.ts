/**
 * The client's error type.
 *
 * Every failure reaching a screen is an `ApiError` carrying an `ERROR_CODE` from
 * `@corridor/shared`. Screens branch on the code, never on an HTTP status or a
 * message string — that is what makes success criterion #4 (CEILING_EXCEEDED routes
 * into the Tier 2 KYC flow) a typed path instead of string matching.
 */
import { ERROR_CODE, ceilingExceededDetailsSchema } from '@corridor/shared';
import type { ApiError as ApiErrorBody, CeilingExceededDetails, ErrorCode } from '@corridor/shared';

export class ApiError extends Error {
  readonly code: ErrorCode;
  readonly httpStatus: number;
  readonly fields: Readonly<Record<string, readonly string[]>> | undefined;
  readonly details: unknown;
  readonly requestId: string | undefined;

  constructor(args: {
    code: ErrorCode;
    message: string;
    httpStatus: number;
    fields?: Record<string, string[]>;
    details?: unknown;
    requestId?: string;
  }) {
    super(args.message);
    this.name = 'ApiError';
    this.code = args.code;
    this.httpStatus = args.httpStatus;
    this.fields = args.fields;
    this.details = args.details;
    this.requestId = args.requestId;
  }

  static fromBody(body: ApiErrorBody, httpStatus: number, requestId?: string): ApiError {
    return new ApiError({
      code: body.code,
      message: body.message,
      httpStatus,
      ...(body.fields === undefined ? {} : { fields: body.fields }),
      ...(body.details === undefined ? {} : { details: body.details }),
      ...(requestId === undefined ? {} : { requestId }),
    });
  }

  /**
   * A transport or parse failure, i.e. we never got a well-formed envelope. Mapped to
   * SERVICE_TEMPORARILY_UNAVAILABLE rather than INTERNAL_ERROR: from the client's
   * point of view the service did not answer, and code-standards.md "Fail-Safe"
   * forbids inferring anything about the server's state from silence.
   */
  static transport(message: string, httpStatus = 0): ApiError {
    return new ApiError({
      code: ERROR_CODE.SERVICE_TEMPORARILY_UNAVAILABLE,
      message,
      httpStatus,
    });
  }

  is(code: ErrorCode): boolean {
    return this.code === code;
  }

  /**
   * Narrows the `details` payload of a CEILING_EXCEEDED error, so the KYC entry point
   * can read `requiredTier` without casting. Returns null when the code does not
   * match or the payload does not validate.
   */
  ceilingDetails(): CeilingExceededDetails | null {
    if (this.code !== ERROR_CODE.CEILING_EXCEEDED) return null;
    const parsed = ceilingExceededDetailsSchema.safeParse(this.details);
    return parsed.success ? parsed.data : null;
  }
}

export function isApiError(value: unknown): value is ApiError {
  return value instanceof ApiError;
}
