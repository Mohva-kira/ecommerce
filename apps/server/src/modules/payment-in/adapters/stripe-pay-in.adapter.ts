/**
 * Stripe pay-in.
 *
 * The one non-negotiable detail: the PaymentIntent is created with
 * `capture_method: 'manual'`. That is what turns a card payment into the two-phase
 * operation invariant #2 requires - authorize now, capture only once the disbursement
 * is confirmed. With automatic capture there is no reservation to hold and no void to
 * compensate with, and the whole 2PC collapses.
 *
 * Our idempotency key is forwarded as Stripe's own, so a retried authorize after a
 * timeout returns the original intent rather than creating a second authorization on
 * the cardholder's account.
 */
import { Inject, Injectable, Logger } from '@nestjs/common';
import Stripe from 'stripe';
import type { PayInProviderKind } from '@prisma/client';
import { APP_CONFIG, type AppConfig } from '../../../config';
import {
  err,
  ok,
  type PayInAuthorizeCommand,
  type PayInAuthorizeResult,
  type PayInDeclineCode,
  type PayInIntentSnapshot,
  type PayInProvider,
  type PayInWebhookEvent,
  type RefundReason,
  type Result,
  type VoidReason,
  type WebhookVerificationError,
} from '../ports/pay-in.port';

@Injectable()
export class StripePayInAdapter implements PayInProvider {
  readonly kind: PayInProviderKind = 'STRIPE_CARD';
  private readonly logger = new Logger(StripePayInAdapter.name);
  private readonly stripe: Stripe;

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {
    this.stripe = new Stripe(config.providers.stripe.secretKey || 'sk_test_unset', {
      // apiVersion is left to the installed SDK, which pins it to the version its
      // types were generated against. Naming a different one here compiles but makes
      // the responses disagree with the types, which is worse than not pinning.
      //
      // maxNetworkRetries is 0 deliberately: Stripe's own retry would reissue an
      // authorize we have already decided is indeterminate. Retrying is the queue's
      // decision, with the same idempotency key.
      maxNetworkRetries: 0,
      timeout: config.providers.httpTimeoutMs,
    });
  }

  async authorize(cmd: PayInAuthorizeCommand): Promise<PayInAuthorizeResult> {
    try {
      const intent = await this.stripe.paymentIntents.create(
        {
          amount: Number(cmd.amountEurCents),
          currency: 'eur',
          // Phase 1 of the 2PC. See the file header.
          capture_method: 'manual',
          confirm: cmd.paymentMethodRef !== undefined,
          ...(cmd.paymentMethodRef ? { payment_method: cmd.paymentMethodRef } : {}),
          ...(cmd.returnUrl ? { return_url: cmd.returnUrl } : {}),
          automatic_payment_methods: { enabled: true, allow_redirects: 'always' },
          metadata: { ...cmd.metadata, txId: cmd.txId, senderUserId: cmd.senderUserId },
        },
        { idempotencyKey: `authorize:${cmd.idempotencyKey}` },
      );

      return StripePayInAdapter.mapIntent(intent);
    } catch (error) {
      return StripePayInAdapter.mapAuthorizeError(error, this.logger);
    }
  }

  private static mapIntent(intent: Stripe.PaymentIntent): PayInAuthorizeResult {
    switch (intent.status) {
      case 'requires_capture':
        return {
          kind: 'RESERVED',
          intentRef: intent.id,
          ...(typeof intent.latest_charge === 'string'
            ? { chargeRef: intent.latest_charge }
            : {}),
          // Stripe holds a card authorization for about seven days. Recorded so the
          // maintenance sweep can expire the transaction before the hold lapses rather
          // than discovering an uncapturable reservation.
          authExpiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1_000),
        };
      case 'requires_action':
      case 'requires_confirmation':
      case 'requires_payment_method':
        if (!intent.client_secret) {
          return {
            kind: 'DECLINED',
            intentRef: intent.id,
            code: 'PROVIDER_ERROR',
            message: 'Stripe returned no client secret for a pending intent',
          };
        }
        return {
          kind: 'REQUIRES_ACTION',
          intentRef: intent.id,
          clientSecret: intent.client_secret,
          ...(intent.next_action?.redirect_to_url?.url
            ? { actionUrl: intent.next_action.redirect_to_url.url }
            : {}),
        };
      case 'canceled':
        return {
          kind: 'DECLINED',
          intentRef: intent.id,
          code: 'CARD_DECLINED',
          message: 'the payment intent was canceled',
        };
      case 'processing':
      case 'succeeded':
        // `succeeded` under manual capture means the funds were captured, which this
        // call never asks for. Reported rather than swallowed: it would mean the
        // capture_method was changed and the 2PC is no longer in force.
        return {
          kind: 'DECLINED',
          intentRef: intent.id,
          code: 'PROVIDER_ERROR',
          message: `intent reached ${intent.status} during authorize; manual capture is not in force`,
        };
      default:
        return {
          kind: 'DECLINED',
          intentRef: intent.id,
          code: 'PROVIDER_ERROR',
          message: `unexpected intent status ${intent.status}`,
        };
    }
  }

  private static mapAuthorizeError(error: unknown, logger: Logger): PayInAuthorizeResult {
    if (error instanceof Stripe.errors.StripeCardError) {
      return {
        kind: 'DECLINED',
        ...(typeof error.payment_intent?.id === 'string'
          ? { intentRef: error.payment_intent.id }
          : {}),
        code: StripePayInAdapter.mapDeclineCode(error.decline_code ?? error.code),
        message: error.message,
      };
    }
    logger.error(`stripe authorize failed`, error as Error);
    return {
      kind: 'DECLINED',
      code: 'PROVIDER_ERROR',
      message: error instanceof Error ? error.message : 'unknown provider error',
    };
  }

  /**
   * Capture. Our key is prefixed per operation so a capture and a void of the same
   * transaction cannot collide on one idempotency key at Stripe.
   */
  async capture(
    intentRef: string,
    amountEurCents: bigint,
    idempotencyKey: string,
  ): Promise<{ chargeRef: string; capturedAt: Date }> {
    const intent = await this.stripe.paymentIntents.capture(
      intentRef,
      { amount_to_capture: Number(amountEurCents) },
      { idempotencyKey: `capture:${idempotencyKey}` },
    );
    const chargeRef =
      typeof intent.latest_charge === 'string'
        ? intent.latest_charge
        : (intent.latest_charge?.id ?? '');
    if (chargeRef === '') {
      throw new Error(`stripe captured ${intentRef} but returned no charge reference`);
    }
    return { chargeRef, capturedAt: new Date() };
  }

  async void(
    intentRef: string,
    reason: VoidReason,
    idempotencyKey: string,
  ): Promise<{ voidedAt: Date }> {
    await this.stripe.paymentIntents.cancel(
      intentRef,
      {
        // Stripe's vocabulary is narrower than ours: a compliance-driven void is
        // reported as fraudulent, everything else as abandoned. The precise reason
        // stays on our transaction row, which is the record that matters for audit.
        cancellation_reason: reason === 'COMPLIANCE' ? 'fraudulent' : 'abandoned',
      },
      { idempotencyKey: `void:${idempotencyKey}` },
    );
    return { voidedAt: new Date() };
  }

  async refund(
    chargeRef: string,
    amountEurCents: bigint,
    reason: RefundReason,
    idempotencyKey: string,
  ): Promise<{ refundRef: string; status: 'PENDING' | 'SUCCEEDED' }> {
    const refund = await this.stripe.refunds.create(
      {
        charge: chargeRef,
        amount: Number(amountEurCents),
        metadata: { reason },
      },
      { idempotencyKey: `refund:${idempotencyKey}` },
    );
    return {
      refundRef: refund.id,
      status: refund.status === 'succeeded' ? 'SUCCEEDED' : 'PENDING',
    };
  }

  /** Poll fallback for when a webhook never arrives. */
  async getIntent(intentRef: string): Promise<PayInIntentSnapshot> {
    try {
      const intent = await this.stripe.paymentIntents.retrieve(intentRef);
      return {
        intentRef,
        status: StripePayInAdapter.mapSnapshotStatus(intent.status),
        amountEurCents: BigInt(intent.amount),
        chargeRef:
          typeof intent.latest_charge === 'string'
            ? intent.latest_charge
            : (intent.latest_charge?.id ?? null),
        authExpiresAt: null,
      };
    } catch (error) {
      this.logger.warn(`stripe getIntent failed for ${intentRef}`, error as Error);
      return {
        intentRef,
        status: 'UNKNOWN',
        amountEurCents: 0n,
        chargeRef: null,
        authExpiresAt: null,
      };
    }
  }

  /**
   * Verifies the Stripe signature over the raw body.
   *
   * `constructEvent` requires the exact bytes Stripe signed: a body that has been
   * JSON-parsed and re-serialised will fail, which is why the webhook route keeps the
   * raw buffer.
   */
  verifyWebhook(
    rawBody: Buffer,
    headers: Readonly<Record<string, string | string[] | undefined>>,
  ): Result<PayInWebhookEvent, WebhookVerificationError> {
    const signature = headers['stripe-signature'];
    if (typeof signature !== 'string' || signature === '') {
      return err({ reason: 'MISSING_SIGNATURE', message: 'stripe-signature is required' });
    }
    const secret = this.config.providers.stripe.webhookSecret;
    if (secret === '') {
      return err({
        reason: 'BAD_SIGNATURE',
        message: 'no webhook secret configured; refusing to accept unverified events',
      });
    }

    try {
      const event = this.stripe.webhooks.constructEvent(rawBody, signature, secret);
      return ok(StripePayInAdapter.mapEvent(event));
    } catch (error) {
      const message = error instanceof Error ? error.message : 'signature verification failed';
      // Stripe rejects events older than its tolerance window, which is a replay
      // defence rather than a forgery - distinguished so the admin log is meaningful.
      const stale = message.toLowerCase().includes('timestamp');
      return err({ reason: stale ? 'STALE_TIMESTAMP' : 'BAD_SIGNATURE', message });
    }
  }

  private static mapEvent(event: Stripe.Event): PayInWebhookEvent {
    const object = event.data.object as { id?: string; payment_intent?: unknown };
    const intentRef =
      event.type.startsWith('payment_intent.') && typeof object.id === 'string'
        ? object.id
        : typeof object.payment_intent === 'string'
          ? object.payment_intent
          : null;

    let kind: PayInWebhookEvent['kind'];
    // Stripe publishes several hundred event types and we subscribe to five. Listing
    // the rest to satisfy exhaustiveness would be noise that goes stale on every
    // Stripe release; `OTHER` is the deliberate catch-all.
    // eslint-disable-next-line @typescript-eslint/switch-exhaustiveness-check
    switch (event.type) {
      case 'payment_intent.amount_capturable_updated':
        kind = 'AUTHORIZED';
        break;
      case 'charge.captured':
      case 'payment_intent.succeeded':
        kind = 'CAPTURED';
        break;
      case 'payment_intent.payment_failed':
        kind = 'PAYMENT_FAILED';
        break;
      case 'payment_intent.canceled':
        kind = 'CANCELED';
        break;
      case 'charge.refunded':
        kind = 'REFUNDED';
        break;
      default:
        kind = 'OTHER';
    }

    return {
      providerEventId: event.id,
      eventType: event.type,
      intentRef,
      chargeRef: event.type.startsWith('charge.') && typeof object.id === 'string' ? object.id : null,
      kind,
      raw: event,
    };
  }

  private static mapSnapshotStatus(
    status: Stripe.PaymentIntent.Status,
  ): PayInIntentSnapshot['status'] {
    switch (status) {
      case 'requires_capture':
        return 'AUTHORIZED';
      case 'succeeded':
        return 'CAPTURED';
      case 'canceled':
        return 'CANCELED';
      case 'requires_action':
      case 'requires_confirmation':
      case 'requires_payment_method':
        return 'REQUIRES_ACTION';
      case 'processing':
        return 'UNKNOWN';
      default:
        return 'UNKNOWN';
    }
  }

  private static mapDeclineCode(code: string | undefined): PayInDeclineCode {
    switch (code) {
      case 'insufficient_funds':
        return 'INSUFFICIENT_FUNDS';
      case 'expired_card':
        return 'EXPIRED_CARD';
      case 'incorrect_cvc':
      case 'invalid_cvc':
        return 'INCORRECT_CVC';
      case 'fraudulent':
      case 'merchant_blacklist':
        return 'FRAUD_SUSPECTED';
      case 'authentication_required':
        return 'AUTHENTICATION_FAILED';
      case 'card_declined':
      case 'generic_decline':
      case undefined:
      default:
        return 'CARD_DECLINED';
    }
  }

  clientConfig(): { provider: 'STRIPE' | 'STUB'; publishableKey: string } {
    return { provider: 'STRIPE', publishableKey: this.config.providers.stripe.publishableKey };
  }
}
