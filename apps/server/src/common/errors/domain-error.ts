/**
 * The domain error hierarchy.
 *
 * Business code throws these; a single exception filter maps them onto the
 * `ERROR_CODE` registry from @corridor/shared and the right HTTP status. Nothing
 * in a service imports `HttpException`: a service must not know it is behind HTTP,
 * which is also what lets a BullMQ worker call the same service.
 */
import { ERROR_CODE, type ErrorCode } from '@corridor/shared';

export abstract class DomainError extends Error {
  abstract readonly code: ErrorCode;
  /** HTTP status the exception filter should use. */
  abstract readonly httpStatus: number;
  /** Machine-readable payload for the client, e.g. the ceiling breakdown. */
  readonly details?: unknown;
  /** Seconds the client should wait before retrying, when meaningful. */
  readonly retryAfterSeconds?: number;

  protected constructor(
    message: string,
    options?: { details?: unknown; retryAfterSeconds?: number; cause?: unknown },
  ) {
    super(message, options?.cause === undefined ? undefined : { cause: options.cause });
    this.name = new.target.name;
    if (options?.details !== undefined) this.details = options.details;
    if (options?.retryAfterSeconds !== undefined) this.retryAfterSeconds = options.retryAfterSeconds;
  }
}

// --- Generic ---------------------------------------------------------------

export class ValidationError extends DomainError {
  readonly code = ERROR_CODE.VALIDATION_FAILED;
  readonly httpStatus = 422;
  readonly fields?: Readonly<Record<string, string[]>>;
  constructor(message: string, fields?: Readonly<Record<string, string[]>>) {
    super(message);
    if (fields !== undefined) this.fields = fields;
  }
}

export class NotFoundError extends DomainError {
  readonly code = ERROR_CODE.NOT_FOUND;
  readonly httpStatus = 404;
  constructor(entity: string, id?: string) {
    super(id === undefined ? `${entity} not found` : `${entity} ${id} not found`);
  }
}

export class ForbiddenError extends DomainError {
  readonly code = ERROR_CODE.FORBIDDEN;
  readonly httpStatus = 403;
  constructor(message = 'forbidden') {
    super(message);
  }
}

export class UnauthenticatedError extends DomainError {
  readonly code: ErrorCode;
  readonly httpStatus = 401;
  constructor(message = 'authentication required', code: ErrorCode = ERROR_CODE.UNAUTHENTICATED) {
    super(message);
    this.code = code;
  }
}

export class RateLimitedError extends DomainError {
  readonly code = ERROR_CODE.RATE_LIMITED;
  readonly httpStatus = 429;
  constructor(message = 'too many requests', retryAfterSeconds = 60) {
    super(message, { retryAfterSeconds });
  }
}

export class ServiceUnavailableError extends DomainError {
  readonly code = ERROR_CODE.SERVICE_TEMPORARILY_UNAVAILABLE;
  readonly httpStatus = 503;
  constructor(message = 'service temporarily unavailable', retryAfterSeconds = 30) {
    super(message, { retryAfterSeconds });
  }
}

export class InternalError extends DomainError {
  readonly code = ERROR_CODE.INTERNAL_ERROR;
  readonly httpStatus = 500;
  constructor(message = 'internal error', cause?: unknown) {
    super(message, { cause });
  }
}

// --- Idempotency (invariant #1) --------------------------------------------

export class IdempotencyKeyRequiredError extends DomainError {
  readonly code = ERROR_CODE.IDEMPOTENCY_KEY_REQUIRED;
  readonly httpStatus = 400;
  constructor() {
    super('the Idempotency-Key header is required on every financial mutation');
  }
}

export class InvalidIdempotencyKeyError extends DomainError {
  readonly code = ERROR_CODE.INVALID_IDEMPOTENCY_KEY;
  readonly httpStatus = 400;
  constructor() {
    super('Idempotency-Key must be a UUIDv7');
  }
}

export class IdempotencyKeyReuseError extends DomainError {
  readonly code = ERROR_CODE.IDEMPOTENCY_KEY_REUSE;
  readonly httpStatus = 422;
  constructor() {
    super('this Idempotency-Key was already used with a different request body');
  }
}

/**
 * A genuine concurrent duplicate. We deliberately do NOT block and wait for the
 * first request: holding an HTTP connection open through a 3DS challenge invites
 * thundering-herd timeouts. The client polls the transaction instead.
 */
export class IdempotentRequestInProgressError extends DomainError {
  readonly code = ERROR_CODE.IDEMPOTENT_REQUEST_IN_PROGRESS;
  readonly httpStatus = 409;
  constructor(retryAfterSeconds = 2) {
    super('a request with this Idempotency-Key is already in progress', { retryAfterSeconds });
  }
}

// --- Auth ------------------------------------------------------------------

export class OtpError extends DomainError {
  readonly code: ErrorCode;
  readonly httpStatus = 400;
  constructor(code: ErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

export class PinLockedError extends DomainError {
  readonly code = ERROR_CODE.PIN_LOCKED;
  readonly httpStatus = 423;
  constructor(unlocksAt: Date) {
    super('the PIN is locked after too many failed attempts', {
      details: { unlocksAt: unlocksAt.toISOString() },
    });
  }
}

export class StepUpRequiredError extends DomainError {
  readonly code = ERROR_CODE.STEP_UP_REQUIRED;
  readonly httpStatus = 401;
  constructor(message = 'a step-up assertion is required for this operation') {
    super(message);
  }
}

export class StepUpInvalidError extends DomainError {
  readonly code = ERROR_CODE.STEP_UP_INVALID;
  readonly httpStatus = 401;
  constructor(message = 'the step-up assertion is invalid, expired or already used') {
    super(message);
  }
}

export class TotpError extends DomainError {
  readonly code: ErrorCode;
  readonly httpStatus = 401;
  constructor(code: ErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

// --- Compliance (invariant #4) ---------------------------------------------

/**
 * Carries the `ceilingExceededDetailsSchema` payload, which is what lets the
 * mobile app launch the Tier 2 KYC flow (success criterion #4). Without the
 * payload the client can only show a dead end.
 */
export class CeilingExceededError extends DomainError {
  readonly code = ERROR_CODE.CEILING_EXCEEDED;
  readonly httpStatus = 403;
  constructor(details: unknown) {
    super('the transfer would exceed the regulatory monthly ceiling', { details });
  }
}

export class KycTierInsufficientError extends DomainError {
  readonly code = ERROR_CODE.KYC_TIER_INSUFFICIENT;
  readonly httpStatus = 403;
  constructor(details: unknown) {
    super('a higher KYC tier is required for this transfer', { details });
  }
}

/**
 * Deliberately generic toward the client. Disclosing a sanctions hit would be
 * tipping off, which is itself an offence in most AML regimes.
 */
export class ComplianceRejectedError extends DomainError {
  readonly code = ERROR_CODE.COMPLIANCE_REJECTED;
  readonly httpStatus = 403;
  constructor() {
    super('this transfer cannot be processed');
  }
}

export class ComplianceUnderReviewError extends DomainError {
  readonly code = ERROR_CODE.COMPLIANCE_UNDER_REVIEW;
  readonly httpStatus = 202;
  constructor() {
    super('this transfer is under review and will be processed once cleared');
  }
}

export class UserSuspendedError extends DomainError {
  readonly code = ERROR_CODE.USER_SUSPENDED;
  readonly httpStatus = 403;
  constructor() {
    super('this account cannot initiate transfers');
  }
}

export class BeneficiaryBlockedError extends DomainError {
  readonly code = ERROR_CODE.BENEFICIARY_BLOCKED;
  readonly httpStatus = 403;
  constructor() {
    super('this recipient cannot be paid');
  }
}

// --- Quote / corridor ------------------------------------------------------

export class QuoteError extends DomainError {
  readonly code: ErrorCode;
  readonly httpStatus = 409;
  constructor(code: ErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

export class CorridorNotSupportedError extends DomainError {
  readonly code = ERROR_CODE.CORRIDOR_NOT_SUPPORTED;
  readonly httpStatus = 422;
  constructor(country: string, operator: string) {
    super(`the corridor ${country}:${operator} is not available`);
  }
}

export class AmountOutOfBoundsError extends DomainError {
  readonly code: ErrorCode;
  readonly httpStatus = 422;
  constructor(code: ErrorCode, message: string, details?: unknown) {
    super(message, details === undefined ? undefined : { details });
    this.code = code;
  }
}

export class InvalidMsisdnError extends DomainError {
  readonly code = ERROR_CODE.INVALID_MSISDN;
  readonly httpStatus = 422;
  constructor(msisdn: string, country: string) {
    super(`${msisdn} is not a valid mobile number for ${country}`);
  }
}

// --- Transaction engine ----------------------------------------------------

/**
 * The FSM refused an edge. Distinct from StaleTransitionError: this one means the
 * edge does not exist in the transition table at all, which is a bug.
 */
export class InvalidStateTransitionError extends DomainError {
  readonly code = ERROR_CODE.INVALID_STATE_TRANSITION;
  readonly httpStatus = 409;
  constructor(from: string, to: string) {
    super(`${from} -> ${to} is not a valid transition`, { details: { from, to } });
  }
}

/**
 * The conditional UPDATE matched 0 rows: another driver already moved this
 * transaction. NOT an error condition — the losing job no-ops. It exists so a
 * worker can distinguish "someone else won the race" from "something broke".
 */
export class StaleTransitionError extends DomainError {
  readonly code = ERROR_CODE.INVALID_STATE_TRANSITION;
  readonly httpStatus = 409;
  constructor(
    readonly txId: string,
    readonly expectedFrom: string,
    readonly attemptedTo: string,
  ) {
    super(
      `transaction ${txId} was no longer in ${expectedFrom} when ${attemptedTo} was attempted; another driver moved it`,
    );
  }
}

export class TransactionAlreadyFinalError extends DomainError {
  readonly code = ERROR_CODE.TRANSACTION_ALREADY_FINAL;
  readonly httpStatus = 409;
  constructor(status: string) {
    super(`this transfer is already final (${status})`);
  }
}

export class PayInDeclinedError extends DomainError {
  readonly code = ERROR_CODE.PAYIN_DECLINED;
  readonly httpStatus = 402;
  constructor(message: string, details?: unknown) {
    super(message, details === undefined ? undefined : { details });
  }
}

export class PayOutRejectedError extends DomainError {
  readonly code = ERROR_CODE.PAYOUT_REJECTED_BY_OPERATOR;
  readonly httpStatus = 502;
  constructor(message: string) {
    super(message);
  }
}

/**
 * Pre-flight float reservation failed. We refuse before authorizing the card:
 * invariant #2 forces the authorization to precede the payout, so the only place
 * to discover a liquidity shortfall without stranding a reservation is here
 * (progress-tracker.md Open Question 11).
 */
export class InsufficientFloatError extends DomainError {
  readonly code = ERROR_CODE.INSUFFICIENT_FLOAT;
  readonly httpStatus = 503;
  constructor() {
    super('payouts to this corridor are temporarily unavailable', { retryAfterSeconds: 300 });
  }
}

export class ProviderUnavailableError extends DomainError {
  readonly code = ERROR_CODE.PROVIDER_UNAVAILABLE;
  readonly httpStatus = 503;
  constructor(provider: string, cause?: unknown) {
    super(`provider ${provider} is unavailable`, { cause, retryAfterSeconds: 30 });
  }
}

// --- Ledger / admin -------------------------------------------------------

export class LedgerImmutableError extends DomainError {
  readonly code = ERROR_CODE.LEDGER_IMMUTABLE;
  readonly httpStatus = 500;
  constructor(operation: string, model: string) {
    super(
      `${operation} on ${model} is forbidden: the ledger is append-only (architecture.md invariant #3). ` +
        'A correction is a new compensating double entry.',
    );
  }
}

export class LedgerUnbalancedError extends DomainError {
  readonly code = ERROR_CODE.LEDGER_UNBALANCED;
  readonly httpStatus = 500;
  constructor(message: string) {
    super(message);
  }
}

export class DualControlRequiredError extends DomainError {
  readonly code = ERROR_CODE.DUAL_CONTROL_REQUIRED;
  readonly httpStatus = 409;
  constructor(message = 'this operation requires a second, distinct approver') {
    super(message);
  }
}

export class WebhookSignatureInvalidError extends DomainError {
  readonly code = ERROR_CODE.WEBHOOK_SIGNATURE_INVALID;
  readonly httpStatus = 400;
  constructor(source: string) {
    super(`the ${source} webhook signature could not be verified`);
  }
}
