/**
 * The pay-in port.
 *
 * Every provider-specific type is confined behind this interface, which is what makes
 * the stub swappable by DI and makes the engine testable without a network. The
 * engine imports this file; it never imports Stripe.
 */
import type { PayInProviderKind } from '@prisma/client';

/** A result type, so a verification failure is a value rather than a thrown error. */
export type Result<T, E> = { ok: true; value: T } | { ok: false; error: E };

export const ok = <T>(value: T): Result<T, never> => ({ ok: true, value });
export const err = <E>(error: E): Result<never, E> => ({ ok: false, error });

export interface PayInAuthorizeCommand {
  /** Our UUIDv7 transaction id, forwarded as provider metadata for correlation. */
  readonly txId: string;
  /**
   * Forwarded as the provider's OWN idempotency key. Without this, a retried
   * authorize after a timeout creates a second PaymentIntent and the user is
   * authorized twice.
   */
  readonly idempotencyKey: string;
  readonly amountEurCents: bigint;
  readonly senderUserId: string;
  readonly paymentMethodRef?: string;
  readonly returnUrl?: string;
  readonly metadata: Readonly<Record<string, string>>;
}

export type PayInDeclineCode =
  | 'INSUFFICIENT_FUNDS'
  | 'CARD_DECLINED'
  | 'EXPIRED_CARD'
  | 'INCORRECT_CVC'
  | 'FRAUD_SUSPECTED'
  | 'AUTHENTICATION_FAILED'
  | 'PROVIDER_ERROR';

/**
 * A discriminated union, not a nullable struct: the caller is forced to handle the
 * 3DS branch, which is the one most easily forgotten.
 */
export type PayInAuthorizeResult =
  | { kind: 'RESERVED'; intentRef: string; chargeRef?: string; authExpiresAt: Date }
  | {
      kind: 'REQUIRES_ACTION';
      intentRef: string;
      clientSecret: string;
      actionUrl?: string;
    }
  | { kind: 'DECLINED'; intentRef?: string; code: PayInDeclineCode; message: string };

export type VoidReason = 'PAYOUT_REJECTED' | 'COMPLIANCE' | 'EXPIRED' | 'ADMIN';
export type RefundReason = 'PAYOUT_FAILED' | 'CUSTOMER_REQUEST' | 'COMPLIANCE' | 'ADMIN';

export interface PayInIntentSnapshot {
  readonly intentRef: string;
  readonly status:
    | 'REQUIRES_ACTION'
    | 'AUTHORIZED'
    | 'CAPTURED'
    | 'CANCELED'
    | 'FAILED'
    | 'UNKNOWN';
  readonly amountEurCents: bigint;
  readonly chargeRef: string | null;
  readonly authExpiresAt: Date | null;
}

/** Normalised provider event, after signature verification. */
export interface PayInWebhookEvent {
  readonly providerEventId: string;
  readonly eventType: string;
  readonly intentRef: string | null;
  readonly chargeRef: string | null;
  readonly kind:
    | 'AUTHORIZED'
    | 'CAPTURED'
    | 'PAYMENT_FAILED'
    | 'CANCELED'
    | 'REFUNDED'
    | 'OTHER';
  readonly raw: unknown;
}

export interface WebhookVerificationError {
  readonly reason: 'MISSING_SIGNATURE' | 'BAD_SIGNATURE' | 'MALFORMED_BODY' | 'STALE_TIMESTAMP';
  readonly message: string;
}

export interface PayInProvider {
  readonly kind: PayInProviderKind;

  /**
   * Authorizes without capturing. Phase 1 of the 2PC: the funds are reserved, and
   * invariant #2 forbids any payout order before this has succeeded.
   */
  authorize(cmd: PayInAuthorizeCommand): Promise<PayInAuthorizeResult>;

  capture(
    intentRef: string,
    amountEurCents: bigint,
    idempotencyKey: string,
  ): Promise<{ chargeRef: string; capturedAt: Date }>;

  void(
    intentRef: string,
    reason: VoidReason,
    idempotencyKey: string,
  ): Promise<{ voidedAt: Date }>;

  refund(
    chargeRef: string,
    amountEurCents: bigint,
    reason: RefundReason,
    idempotencyKey: string,
  ): Promise<{ refundRef: string; status: 'PENDING' | 'SUCCEEDED' }>;

  /** Poll fallback, for when a webhook never arrives. */
  getIntent(intentRef: string): Promise<PayInIntentSnapshot>;

  /**
   * Verifies a webhook signature over the RAW body.
   *
   * Takes a Buffer, not a parsed object: re-serialising a parsed body changes key
   * order and whitespace, so the HMAC no longer matches. Returns a Result and never
   * throws, so a forged webhook is handled rather than surfacing as a 500.
   */
  verifyWebhook(
    rawBody: Buffer,
    headers: Readonly<Record<string, string | string[] | undefined>>,
  ): Result<PayInWebhookEvent, WebhookVerificationError>;

  /** Client-side configuration the mobile app needs (publishable key, etc.). */
  clientConfig(): { provider: 'STRIPE' | 'STUB'; publishableKey: string };
}

/** DI token. A symbol, so no string literal can be typo'd into a silent null. */
export const PAY_IN_PROVIDER = Symbol('PAY_IN_PROVIDER');
