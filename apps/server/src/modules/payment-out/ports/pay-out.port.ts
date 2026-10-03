/**
 * The pay-out port.
 *
 * The important design decision lives in `PayOutDispatchResult`: `UNKNOWN` is a
 * first-class return value, not an exception.
 *
 * An exception gets caught by a generic handler and read as "it failed", which leads
 * straight to voiding the card authorization - and then the operator settles the
 * disbursement anyway and the money is gone. A discriminated union forces the caller
 * to decide what to do about indeterminacy, which is how `PAYOUT_UNKNOWN` comes to
 * exist instead of a wrong void.
 */
import type { PayOutProviderKind, PayoutCountry, PayoutOperator } from '@prisma/client';
import type { Result, WebhookVerificationError } from '../../payment-in/ports/pay-in.port';

export interface PayOutDispatchCommand {
  readonly txId: string;
  /**
   * OUR idempotency key, sent to the operator and reused on every retry attempt.
   * This is what lets the operator recognise a retried order as the same one rather
   * than paying out twice.
   */
  readonly providerRequestId: string;
  readonly amountXofUnits: bigint;
  readonly msisdnE164: string;
  readonly operator: PayoutOperator;
  readonly country: PayoutCountry;
  readonly beneficiaryName: string;
  readonly narration: string;
}

export type PayOutRejectCode =
  | 'INVALID_MSISDN'
  | 'WALLET_NOT_FOUND'
  | 'WALLET_LIMIT_EXCEEDED'
  | 'WALLET_INACTIVE'
  | 'AMOUNT_OUT_OF_BOUNDS'
  | 'INSUFFICIENT_PROVIDER_FLOAT'
  | 'DUPLICATE_REQUEST'
  | 'OPERATOR_REFUSED';

export type PayOutDispatchResult =
  /** The operator took the order; the credit is not yet confirmed. */
  | { kind: 'ACCEPTED'; payOutRef: string; acceptedAt: Date; pollAfterMs: number }
  /** Some operators settle synchronously. */
  | { kind: 'CONFIRMED'; payOutRef: string; confirmedAt: Date }
  /** A deterministic refusal. Safe to compensate immediately. */
  | { kind: 'REJECTED'; code: PayOutRejectCode; message: string; retryable: false }
  /**
   * The outcome is genuinely unknown. NOT safe to compensate: the order may well have
   * been accepted. The caller must move to PAYOUT_UNKNOWN and reconcile.
   */
  | {
      kind: 'UNKNOWN';
      providerRequestId: string;
      cause: 'TIMEOUT' | 'UPSTREAM_5XX' | 'MALFORMED';
    };

export interface PayOutStatusSnapshot {
  readonly payOutRef: string | null;
  readonly status: 'PENDING' | 'SUCCESS' | 'FAILED' | 'UNKNOWN';
  readonly failureCode: PayOutRejectCode | null;
  readonly message: string | null;
  readonly settledAt: Date | null;
}

export interface PayOutWebhookEvent {
  readonly providerEventId: string;
  readonly eventType: string;
  readonly payOutRef: string | null;
  readonly providerRequestId: string | null;
  readonly kind: 'CONFIRMED' | 'REJECTED' | 'OTHER';
  readonly failureCode: PayOutRejectCode | null;
  readonly raw: unknown;
}

export interface PayOutProvider {
  readonly kind: PayOutProviderKind;

  /**
   * Which corridors this adapter serves, as `COUNTRY:OPERATOR`.
   *
   * Declared rather than inferred, so the router can pick without trying and failing -
   * and so adding Hub2 alongside a direct Orange integration is a registry change
   * rather than a rewrite (progress-tracker.md Open Question 18).
   */
  readonly supports: ReadonlySet<`${PayoutCountry}:${PayoutOperator}`>;

  dispatch(cmd: PayOutDispatchCommand): Promise<PayOutDispatchResult>;

  getStatus(ref: {
    payOutRef?: string | null;
    providerRequestId: string;
  }): Promise<PayOutStatusSnapshot>;

  /**
   * The provider's view of our prefunding float, compared against the ledger
   * PREFUND_FLOAT balance by the treasury screen. A divergence between the two is the
   * earliest signal of a reconciliation problem.
   */
  getFloatBalance(): Promise<{ xofUnits: bigint; asOf: Date }>;

  verifyWebhook(
    rawBody: Buffer,
    headers: Readonly<Record<string, string | string[] | undefined>>,
  ): Result<PayOutWebhookEvent, WebhookVerificationError>;

  healthCheck(): Promise<{ healthy: boolean; latencyMs: number }>;
}

export const PAY_OUT_PROVIDERS = Symbol('PAY_OUT_PROVIDERS');
