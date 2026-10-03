/**
 * Deterministic pay-in stub.
 *
 * Shipped in `src`, not in `test`, on purpose. It is what makes the whole money path
 * runnable with no provider credentials, which has two concrete payoffs: the mobile
 * app has a working backend from day one, and success criterion #5 ("a simulated
 * payout rejection voids the authorization within 15 s") becomes an executable
 * end-to-end test rather than a manual exercise against a sandbox.
 *
 * Determinism comes from the scenario the engine derives from the last two digits of
 * the beneficiary MSISDN and passes in the command metadata. Nothing here is random: a
 * flaky stub would make every failure ambiguous.
 *
 * State lives in Redis, not in this object. The API process authorizes an intent while
 * the worker process captures or voids it, so process-local state would answer "unknown
 * intent" for something the API had just created - which a real provider never does.
 */
import { Inject, Injectable, Logger } from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { PayInProviderKind } from '@prisma/client';
import { STUB_SCENARIO } from '@corridor/shared';
import { newId } from '../../../common';
import { APP_CONFIG, type AppConfig } from '../../../config';
import { StubStateStore } from '../../../infrastructure';
import {
  err,
  ok,
  type PayInAuthorizeCommand,
  type PayInAuthorizeResult,
  type PayInIntentSnapshot,
  type PayInProvider,
  type PayInWebhookEvent,
  type RefundReason,
  type Result,
  type VoidReason,
  type WebhookVerificationError,
} from '../ports/pay-in.port';

interface StubIntent {
  intentRef: string;
  txId: string;
  amountEurCents: bigint;
  scenario: string;
  status: PayInIntentSnapshot['status'];
  chargeRef: string | null;
  authExpiresAt: string | null;
}

@Injectable()
export class StubPayInAdapter implements PayInProvider {
  readonly kind: PayInProviderKind = 'STUB';
  private readonly logger = new Logger(StubPayInAdapter.name);

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly store: StubStateStore,
  ) {}

  private intentKey(ref: string): string {
    return `payin:intent:${ref}`;
  }

  private async load(ref: string): Promise<StubIntent | null> {
    return this.store.get<StubIntent>(this.intentKey(ref));
  }

  private async save(intent: StubIntent): Promise<void> {
    await this.store.set(this.intentKey(intent.intentRef), intent);
  }

  async authorize(cmd: PayInAuthorizeCommand): Promise<PayInAuthorizeResult> {
    // The real providers deduplicate on their own idempotency key; the stub must too,
    // otherwise a retry would create a second intent and a test would pass against the
    // stub while failing in production.
    const idemKey = `payin:idem:${cmd.idempotencyKey}`;
    const existingRef = await this.store.get<string>(idemKey);
    if (existingRef) {
      const existing = await this.load(existingRef);
      if (existing) return this.resultFor(existing);
    }

    const scenario = cmd.metadata['stubScenario'] ?? STUB_SCENARIO.SUCCESS;
    const intent: StubIntent = {
      intentRef: `pi_stub_${newId()}`,
      txId: cmd.txId,
      amountEurCents: cmd.amountEurCents,
      scenario,
      status: scenario === STUB_SCENARIO.REQUIRES_3DS ? 'REQUIRES_ACTION' : 'AUTHORIZED',
      chargeRef: null,
      authExpiresAt: new Date(
        Date.now() + this.config.engine.payInAuthValiditySeconds * 1_000,
      ).toISOString(),
    };
    await this.save(intent);
    await this.store.set(idemKey, intent.intentRef);

    this.logger.debug(`stub authorize: scenario ${scenario}, intent ${intent.intentRef}`);
    return this.resultFor(intent);
  }

  private resultFor(intent: StubIntent): PayInAuthorizeResult {
    if (intent.status === 'REQUIRES_ACTION') {
      return {
        kind: 'REQUIRES_ACTION',
        intentRef: intent.intentRef,
        clientSecret: `${intent.intentRef}_secret_stub`,
      };
    }
    return {
      kind: 'RESERVED',
      intentRef: intent.intentRef,
      authExpiresAt: new Date(intent.authExpiresAt ?? Date.now()),
    };
  }

  async capture(
    intentRef: string,
    _amountEurCents: bigint,
    _idempotencyKey: string,
  ): Promise<{ chargeRef: string; capturedAt: Date }> {
    const intent = await this.load(intentRef);
    if (!intent) throw new Error(`stub: unknown intent ${intentRef}`);

    // Scenario 04 reproduces the worst case in the whole design: the payout already
    // settled and the capture now fails, so money went out and never came in. The engine
    // must land in CAPTURE_FAILED and raise a treasury alert, not retry forever.
    if (intent.scenario === STUB_SCENARIO.CAPTURE_FAILURE) {
      throw new Error('stub: capture refused by the issuer (scenario 04)');
    }
    if (intent.status === 'CAPTURED' && intent.chargeRef) {
      // Idempotent: a retried capture returns the original charge.
      return { chargeRef: intent.chargeRef, capturedAt: new Date() };
    }
    if (intent.status === 'CANCELED') {
      throw new Error('stub: cannot capture a canceled authorization');
    }

    intent.status = 'CAPTURED';
    intent.chargeRef = `ch_stub_${newId()}`;
    await this.save(intent);
    return { chargeRef: intent.chargeRef, capturedAt: new Date() };
  }

  async void(
    intentRef: string,
    reason: VoidReason,
    _idempotencyKey: string,
  ): Promise<{ voidedAt: Date }> {
    const intent = await this.load(intentRef);
    if (!intent) throw new Error(`stub: unknown intent ${intentRef}`);
    if (intent.status === 'CAPTURED') {
      throw new Error('stub: already captured, a void is no longer possible - refund instead');
    }
    intent.status = 'CANCELED';
    await this.save(intent);
    this.logger.debug(`stub void: ${intentRef} (${reason})`);
    return { voidedAt: new Date() };
  }

  async refund(
    chargeRef: string,
    _amountEurCents: bigint,
    reason: RefundReason,
    _idempotencyKey: string,
  ): Promise<{ refundRef: string; status: 'PENDING' | 'SUCCEEDED' }> {
    this.logger.debug(`stub refund: ${chargeRef} (${reason})`);
    return { refundRef: `re_stub_${newId()}`, status: 'SUCCEEDED' };
  }

  async getIntent(intentRef: string): Promise<PayInIntentSnapshot> {
    const intent = await this.load(intentRef);
    if (!intent) {
      return {
        intentRef,
        status: 'UNKNOWN',
        amountEurCents: 0n,
        chargeRef: null,
        authExpiresAt: null,
      };
    }
    return {
      intentRef,
      status: intent.status,
      amountEurCents: intent.amountEurCents,
      chargeRef: intent.chargeRef,
      authExpiresAt: intent.authExpiresAt ? new Date(intent.authExpiresAt) : null,
    };
  }

  /**
   * The stub signs with the configured webhook secret using the same HMAC-SHA256 scheme
   * as the real adapter, so the verification path itself is exercised in tests rather
   * than bypassed. A stub that skipped verification would leave the single most
   * security-sensitive code path untested.
   */
  verifyWebhook(
    rawBody: Buffer,
    headers: Readonly<Record<string, string | string[] | undefined>>,
  ): Result<PayInWebhookEvent, WebhookVerificationError> {
    const provided = headers['x-stub-signature'];
    if (typeof provided !== 'string' || provided === '') {
      return err({ reason: 'MISSING_SIGNATURE', message: 'x-stub-signature is required' });
    }
    const expected = createHmac('sha256', this.config.providers.stripe.webhookSecret || 'stub')
      .update(rawBody)
      .digest('hex');

    const a = Buffer.from(provided, 'utf8');
    const b = Buffer.from(expected, 'utf8');
    // Length-checked before timingSafeEqual, which throws on a mismatch rather than
    // returning false.
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      return err({ reason: 'BAD_SIGNATURE', message: 'signature mismatch' });
    }

    try {
      const parsed = JSON.parse(rawBody.toString('utf8')) as {
        id?: string;
        type?: string;
        intentRef?: string;
        chargeRef?: string;
      };
      return ok({
        providerEventId: parsed.id ?? newId(),
        eventType: parsed.type ?? 'unknown',
        intentRef: parsed.intentRef ?? null,
        chargeRef: parsed.chargeRef ?? null,
        kind: StubPayInAdapter.mapKind(parsed.type),
        raw: parsed,
      });
    } catch {
      return err({ reason: 'MALFORMED_BODY', message: 'body is not valid JSON' });
    }
  }

  private static mapKind(type: string | undefined): PayInWebhookEvent['kind'] {
    switch (type) {
      case 'payment_intent.amount_capturable_updated':
        return 'AUTHORIZED';
      case 'charge.captured':
        return 'CAPTURED';
      case 'payment_intent.payment_failed':
        return 'PAYMENT_FAILED';
      case 'payment_intent.canceled':
        return 'CANCELED';
      case 'charge.refunded':
        return 'REFUNDED';
      case undefined:
      default:
        return 'OTHER';
    }
  }

  clientConfig(): { provider: 'STRIPE' | 'STUB'; publishableKey: string } {
    return { provider: 'STUB', publishableKey: 'pk_stub' };
  }

  /** Plays the cardholder completing a 3DS challenge. Used by the dev confirm route. */
  async confirmAction(intentRef: string): Promise<boolean> {
    const intent = await this.load(intentRef);
    if (!intent || intent.status !== 'REQUIRES_ACTION') return false;
    intent.status = 'AUTHORIZED';
    await this.save(intent);
    return true;
  }
}
