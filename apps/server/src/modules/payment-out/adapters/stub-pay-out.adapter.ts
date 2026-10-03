/**
 * Deterministic pay-out stub.
 *
 * The scenario comes from the last two digits of the beneficiary MSISDN, so an
 * end-to-end test chooses its outcome simply by picking a recipient number - no
 * mocking, no provider sandbox, no flakiness:
 *
 *   ...00  success
 *   ...01  deterministic rejection      -> the authorization must be voided
 *   ...02  timeout                      -> PAYOUT_UNKNOWN, and NEVER auto-voided
 *   ...03  3DS required on the pay-in leg
 *   ...04  capture failure after a confirmed payout
 *
 * Scenario 02 is the one that matters most. It is the only way to exercise, in a test,
 * the rule that an indeterminate disbursement must not be compensated - the failure
 * mode that loses real money.
 */
import { Inject, Injectable, Logger } from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { PayOutProviderKind, PayoutCountry, PayoutOperator } from '@prisma/client';
import { STUB_SCENARIO } from '@corridor/shared';
import { newId } from '../../../common';
import { APP_CONFIG, type AppConfig } from '../../../config';
import { StubStateStore } from '../../../infrastructure';
import { err, ok, type Result, type WebhookVerificationError } from '../../payment-in/ports/pay-in.port';
import type {
  PayOutDispatchCommand,
  PayOutDispatchResult,
  PayOutProvider,
  PayOutRejectCode,
  PayOutStatusSnapshot,
  PayOutWebhookEvent,
} from '../ports/pay-out.port';

interface StubOrder {
  payOutRef: string;
  providerRequestId: string;
  amountXofUnits: bigint;
  scenario: string;
  status: PayOutStatusSnapshot['status'];
  failureCode: PayOutRejectCode | null;
  /** ISO string: Redis stores JSON, and a Date would not survive the round trip. */
  settledAt: string | null;
  /** Poll count, so the stub can confirm after a realistic couple of polls. */
  polls: number;
}

/** Reads the scenario suffix from an E.164 number. */
export function stubScenarioOf(msisdn: string): string {
  return msisdn.slice(-2);
}

@Injectable()
export class StubPayOutAdapter implements PayOutProvider {
  readonly kind: PayOutProviderKind = 'STUB';
  /** The stub serves every corridor, so it can stand in for any provider in dev. */
  readonly supports: ReadonlySet<`${PayoutCountry}:${PayoutOperator}`> = new Set([
    'CI:ORANGE_MONEY',
    'SN:ORANGE_MONEY',
    'CI:WAVE',
    'SN:WAVE',
    'CI:MTN_MOMO',
    'CI:MOOV',
  ] as const);

  private readonly logger = new Logger(StubPayOutAdapter.name);

  /**
   * Order state lives in Redis: a retried dispatch and the polls that follow may be
   * served by a different worker than the one that placed the order, and a real operator
   * remembers an order whichever of our processes asks about it.
   */
  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly store: StubStateStore,
  ) {}

  private orderKey(ref: string): string {
    return `payout:order:${ref}`;
  }

  /** Keyed by our providerRequestId, which is how a retry finds the original order. */
  private requestKey(requestId: string): string {
    return `payout:request:${requestId}`;
  }

  async dispatch(cmd: PayOutDispatchCommand): Promise<PayOutDispatchResult> {
    // Operator-side idempotency. A retried dispatch after a timeout must NOT create a
    // second disbursement - reproducing that here is the whole point of sending a
    // stable providerRequestId.
    const existingRef = await this.store.get<string>(this.requestKey(cmd.providerRequestId));
    if (existingRef) {
      const existing = await this.store.get<StubOrder>(this.orderKey(existingRef));
      if (existing) {
        this.logger.debug(`stub dispatch: replaying order ${existing.payOutRef}`);
        return existing.status === 'SUCCESS'
          ? {
              kind: 'CONFIRMED',
              payOutRef: existing.payOutRef,
              confirmedAt: existing.settledAt ? new Date(existing.settledAt) : new Date(),
            }
          : { kind: 'ACCEPTED', payOutRef: existing.payOutRef, acceptedAt: new Date(), pollAfterMs: 2_000 };
      }
    }

    const scenario = stubScenarioOf(cmd.msisdnE164);

    if (scenario === STUB_SCENARIO.PAYOUT_REJECTED) {
      // A deterministic refusal: nothing was committed on the operator side, so it is
      // safe to compensate immediately. This is the only path where the 15-second void
      // SLA of success criterion #5 applies.
      this.logger.debug(`stub dispatch: deterministic rejection for ${cmd.msisdnE164}`);
      return {
        kind: 'REJECTED',
        code: 'WALLET_NOT_FOUND',
        message: 'stub scenario 01: the wallet does not exist',
        retryable: false,
      };
    }

    if (scenario === STUB_SCENARIO.PAYOUT_TIMEOUT) {
      // Indeterminate. The order is recorded as PENDING, because in reality it may
      // well have been accepted - which is exactly why the caller must not void.
      await this.record(cmd, 'PENDING');
      this.logger.warn(
        `stub dispatch: timeout for ${cmd.msisdnE164}; outcome is indeterminate, do not compensate`,
      );
      return { kind: 'UNKNOWN', providerRequestId: cmd.providerRequestId, cause: 'TIMEOUT' };
    }

    const order = await this.record(cmd, 'PENDING');
    return {
      kind: 'ACCEPTED',
      payOutRef: order.payOutRef,
      acceptedAt: new Date(),
      pollAfterMs: 2_000,
    };
  }

  private async record(
    cmd: PayOutDispatchCommand,
    status: PayOutStatusSnapshot['status'],
  ): Promise<StubOrder> {
    const order: StubOrder = {
      payOutRef: `po_stub_${newId()}`,
      providerRequestId: cmd.providerRequestId,
      amountXofUnits: cmd.amountXofUnits,
      scenario: stubScenarioOf(cmd.msisdnE164),
      status,
      failureCode: null,
      settledAt: null,
      polls: 0,
    };
    await this.store.set(this.orderKey(order.payOutRef), order);
    await this.store.set(this.requestKey(cmd.providerRequestId), order.payOutRef);
    return order;
  }

  /**
   * Status polling.
   *
   * A pending order confirms on the second poll, which gives the poll ladder something
   * real to exercise. The timeout scenario stays PENDING for a few polls and then
   * reports SUCCESS - modelling the genuinely dangerous case where the operator did
   * settle an order we never got an answer for.
   */
  async getStatus(ref: {
    payOutRef?: string | null;
    providerRequestId: string;
  }): Promise<PayOutStatusSnapshot> {
    const payOutRef =
      ref.payOutRef ?? (await this.store.get<string>(this.requestKey(ref.providerRequestId)));
    const order = payOutRef ? await this.store.get<StubOrder>(this.orderKey(payOutRef)) : null;

    if (!order) {
      return {
        payOutRef,
        status: 'UNKNOWN',
        failureCode: null,
        message: 'stub: no such order',
        settledAt: null,
      };
    }

    order.polls += 1;
    const threshold = order.scenario === STUB_SCENARIO.PAYOUT_TIMEOUT ? 3 : 2;
    if (order.status === 'PENDING' && order.polls >= threshold) {
      order.status = 'SUCCESS';
      order.settledAt = new Date().toISOString();
    }
    await this.store.set(this.orderKey(order.payOutRef), order);

    return {
      payOutRef: order.payOutRef,
      status: order.status,
      failureCode: order.failureCode,
      message: null,
      settledAt: order.settledAt ? new Date(order.settledAt) : null,
    };
  }

  /** A generous notional float, so dev is not blocked by a liquidity check. */
  async getFloatBalance(): Promise<{ xofUnits: bigint; asOf: Date }> {
    // A fixed notional float. Tracking commitments here would need a scan over Redis
    // keys, and the ledger PREFUND_FLOAT balance is the figure the engine actually
    // checks; this value only feeds the treasury comparison.
    return { xofUnits: 500_000_000n, asOf: new Date() };
  }

  verifyWebhook(
    rawBody: Buffer,
    headers: Readonly<Record<string, string | string[] | undefined>>,
  ): Result<PayOutWebhookEvent, WebhookVerificationError> {
    const provided = headers['x-stub-signature'];
    if (typeof provided !== 'string' || provided === '') {
      return err({ reason: 'MISSING_SIGNATURE', message: 'x-stub-signature is required' });
    }
    const expected = createHmac(
      'sha256',
      this.config.providers.orangeMoney.webhookSecret || 'stub',
    )
      .update(rawBody)
      .digest('hex');

    const a = Buffer.from(provided, 'utf8');
    const b = Buffer.from(expected, 'utf8');
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      return err({ reason: 'BAD_SIGNATURE', message: 'signature mismatch' });
    }

    try {
      const parsed = JSON.parse(rawBody.toString('utf8')) as {
        id?: string;
        type?: string;
        payOutRef?: string;
        providerRequestId?: string;
        failureCode?: PayOutRejectCode;
      };
      const kind: PayOutWebhookEvent['kind'] =
        parsed.type === 'payout.confirmed'
          ? 'CONFIRMED'
          : parsed.type === 'payout.rejected'
            ? 'REJECTED'
            : 'OTHER';
      return ok({
        providerEventId: parsed.id ?? newId(),
        eventType: parsed.type ?? 'unknown',
        payOutRef: parsed.payOutRef ?? null,
        providerRequestId: parsed.providerRequestId ?? null,
        kind,
        failureCode: parsed.failureCode ?? null,
        raw: parsed,
      });
    } catch {
      return err({ reason: 'MALFORMED_BODY', message: 'body is not valid JSON' });
    }
  }

  async healthCheck(): Promise<{ healthy: boolean; latencyMs: number }> {
    return { healthy: true, latencyMs: 1 };
  }
}
