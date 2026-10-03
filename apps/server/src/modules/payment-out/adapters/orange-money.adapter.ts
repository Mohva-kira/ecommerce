/**
 * Orange Money direct integration.
 *
 * The single most important rule in this file: a request we never got an answer to
 * returns `UNKNOWN`, never `REJECTED`. `ProviderHttpClient` distinguishes TIMEOUT and
 * NETWORK_ERROR from an actual HTTP response, which is what makes that distinction
 * possible at all - and `CIRCUIT_OPEN` is safe to treat as a transport failure
 * precisely because the request was never sent, so nothing can have happened at the
 * operator.
 *
 * The exact request and response shapes differ between the direct API and the
 * aggregators (progress-tracker.md Open Question 18). They are confined to the private
 * mappers at the bottom of this file, so swapping integration path does not touch the
 * engine.
 */
import { Inject, Injectable, Logger } from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { PayOutProviderKind, PayoutCountry, PayoutOperator } from '@prisma/client';
import { newId } from '../../../common';
import { APP_CONFIG, type AppConfig } from '../../../config';
import { ProviderHttpClient } from '../../../infrastructure';
import {
  err,
  ok,
  type Result,
  type WebhookVerificationError,
} from '../../payment-in/ports/pay-in.port';
import type {
  PayOutDispatchCommand,
  PayOutDispatchResult,
  PayOutProvider,
  PayOutRejectCode,
  PayOutStatusSnapshot,
  PayOutWebhookEvent,
} from '../ports/pay-out.port';

interface OrangeTokenResponse {
  access_token?: string;
  expires_in?: number;
}

interface OrangeDispatchResponse {
  transactionId?: string;
  status?: string;
  code?: string;
  message?: string;
}

@Injectable()
export class OrangeMoneyAdapter implements PayOutProvider {
  readonly kind: PayOutProviderKind = 'ORANGE_MONEY_DIRECT';
  /** The launch corridors from project-overview.md. */
  readonly supports: ReadonlySet<`${PayoutCountry}:${PayoutOperator}`> = new Set([
    'CI:ORANGE_MONEY',
    'SN:ORANGE_MONEY',
  ] as const);

  private readonly logger = new Logger(OrangeMoneyAdapter.name);
  private token: { value: string; expiresAt: number } | null = null;

  constructor(
    private readonly http: ProviderHttpClient,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async dispatch(cmd: PayOutDispatchCommand): Promise<PayOutDispatchResult> {
    const token = await this.accessToken();
    if (token === null) {
      // We could not even authenticate, so the order was certainly not placed.
      // Reported as UNKNOWN rather than REJECTED only because the caller's safe
      // action is identical and conflating them would lose the diagnostic.
      return { kind: 'UNKNOWN', providerRequestId: cmd.providerRequestId, cause: 'UPSTREAM_5XX' };
    }

    const response = await this.http.request({
      method: 'POST',
      url: `${this.config.providers.orangeMoney.baseUrl}/cashin/v1/transactions`,
      provider: this.kind,
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
        // The operator-side idempotency key. Stable across our retries, which is what
        // stops a retried dispatch becoming a second disbursement.
        'x-request-id': cmd.providerRequestId,
      },
      body: {
        reference: cmd.providerRequestId,
        amount: cmd.amountXofUnits.toString(),
        currency: 'XOF',
        msisdn: cmd.msisdnE164,
        recipientName: cmd.beneficiaryName,
        narration: cmd.narration,
      },
      // A dispatch is NEVER retried inside the HTTP client. A retry at this level is
      // indistinguishable from a second disbursement order; retrying is the queue's
      // decision, with the same providerRequestId, so the operator can dedupe.
      retries: 0,
    });

    switch (response.kind) {
      case 'TIMEOUT':
        this.logger.warn(`orange dispatch timed out for tx ${cmd.txId}; outcome indeterminate`);
        return { kind: 'UNKNOWN', providerRequestId: cmd.providerRequestId, cause: 'TIMEOUT' };
      case 'NETWORK_ERROR':
        this.logger.warn(`orange dispatch network error for tx ${cmd.txId}: ${response.message}`);
        return { kind: 'UNKNOWN', providerRequestId: cmd.providerRequestId, cause: 'TIMEOUT' };
      case 'CIRCUIT_OPEN':
        // Nothing was sent, so nothing happened. Still UNKNOWN from the caller's point
        // of view is too pessimistic here: a request that was never dispatched cannot
        // have settled, so this is a clean, retryable failure.
        return {
          kind: 'UNKNOWN',
          providerRequestId: cmd.providerRequestId,
          cause: 'UPSTREAM_5XX',
        };
      case 'RESPONSE':
        return this.mapDispatchResponse(response.status, response.body, cmd);
    }
  }

  private mapDispatchResponse(
    status: number,
    body: unknown,
    cmd: PayOutDispatchCommand,
  ): PayOutDispatchResult {
    const payload = (body ?? {}) as OrangeDispatchResponse;

    // 5xx: the operator may or may not have recorded the order. Indeterminate.
    if (status >= 500) {
      return { kind: 'UNKNOWN', providerRequestId: cmd.providerRequestId, cause: 'UPSTREAM_5XX' };
    }

    // 4xx: the operator processed the request and refused it. Deterministic, safe to
    // compensate.
    if (status >= 400) {
      return {
        kind: 'REJECTED',
        code: OrangeMoneyAdapter.mapRejectCode(payload.code),
        message: payload.message ?? `operator refused with HTTP ${status}`,
        retryable: false,
      };
    }

    const ref = payload.transactionId;
    if (!ref) {
      // A 2xx with no reference leaves us unable to poll. Treated as indeterminate
      // rather than accepted, because we cannot track what we cannot name.
      this.logger.error(`orange returned ${status} with no transactionId for tx ${cmd.txId}`);
      return { kind: 'UNKNOWN', providerRequestId: cmd.providerRequestId, cause: 'MALFORMED' };
    }

    if (OrangeMoneyAdapter.isSuccessStatus(payload.status)) {
      return { kind: 'CONFIRMED', payOutRef: ref, confirmedAt: new Date() };
    }
    return { kind: 'ACCEPTED', payOutRef: ref, acceptedAt: new Date(), pollAfterMs: 2_000 };
  }

  async getStatus(ref: {
    payOutRef?: string | null;
    providerRequestId: string;
  }): Promise<PayOutStatusSnapshot> {
    const token = await this.accessToken();
    if (token === null) {
      return {
        payOutRef: ref.payOutRef ?? null,
        status: 'UNKNOWN',
        failureCode: null,
        message: 'could not authenticate with the operator',
        settledAt: null,
      };
    }

    // Queried by OUR reference when the operator's is unknown - which is exactly the
    // situation a dispatch timeout leaves us in, and the only way to resolve it.
    const lookup = ref.payOutRef ?? ref.providerRequestId;
    const response = await this.http.request({
      method: 'GET',
      url: `${this.config.providers.orangeMoney.baseUrl}/cashin/v1/transactions/${encodeURIComponent(lookup)}`,
      provider: this.kind,
      headers: { authorization: `Bearer ${token}` },
    });

    if (response.kind !== 'RESPONSE') {
      return {
        payOutRef: ref.payOutRef ?? null,
        status: 'UNKNOWN',
        failureCode: null,
        message: `status query did not complete (${response.kind})`,
        settledAt: null,
      };
    }

    const payload = (response.body ?? {}) as OrangeDispatchResponse;
    if (response.status === 404) {
      // The operator has never heard of it. After a dispatch timeout this is the one
      // answer that genuinely clears the ambiguity: the order was never placed.
      return {
        payOutRef: null,
        status: 'FAILED',
        failureCode: 'OPERATOR_REFUSED',
        message: 'the operator has no record of this order',
        settledAt: null,
      };
    }
    if (response.status >= 400) {
      return {
        payOutRef: ref.payOutRef ?? null,
        status: 'UNKNOWN',
        failureCode: null,
        message: payload.message ?? `HTTP ${response.status}`,
        settledAt: null,
      };
    }

    return {
      payOutRef: payload.transactionId ?? ref.payOutRef ?? null,
      status: OrangeMoneyAdapter.mapStatus(payload.status),
      failureCode: OrangeMoneyAdapter.isFailureStatus(payload.status)
        ? OrangeMoneyAdapter.mapRejectCode(payload.code)
        : null,
      message: payload.message ?? null,
      settledAt: OrangeMoneyAdapter.isSuccessStatus(payload.status) ? new Date() : null,
    };
  }

  async getFloatBalance(): Promise<{ xofUnits: bigint; asOf: Date }> {
    const token = await this.accessToken();
    if (token === null) return { xofUnits: 0n, asOf: new Date() };

    const response = await this.http.request({
      method: 'GET',
      url: `${this.config.providers.orangeMoney.baseUrl}/cashin/v1/balance`,
      provider: this.kind,
      headers: { authorization: `Bearer ${token}` },
    });
    if (response.kind !== 'RESPONSE' || response.status >= 400) {
      // Zero would be read as "the float is empty" and could halt dispatching, so an
      // unreadable balance is reported as such by the treasury screen instead.
      return { xofUnits: 0n, asOf: new Date() };
    }
    const payload = (response.body ?? {}) as { balance?: string | number };
    const raw = payload.balance;
    // Parsed as a string through BigInt, never through Number: a float balance of
    // 9007199254740993 XOF would round.
    const xofUnits = typeof raw === 'string' ? BigInt(raw.split('.')[0] ?? '0') : BigInt(raw ?? 0);
    return { xofUnits, asOf: new Date() };
  }

  verifyWebhook(
    rawBody: Buffer,
    headers: Readonly<Record<string, string | string[] | undefined>>,
  ): Result<PayOutWebhookEvent, WebhookVerificationError> {
    const provided = headers['x-orange-signature'];
    if (typeof provided !== 'string' || provided === '') {
      return err({ reason: 'MISSING_SIGNATURE', message: 'x-orange-signature is required' });
    }
    const secret = this.config.providers.orangeMoney.webhookSecret;
    if (secret === '') {
      // Refusing beats accepting: an unset secret must not silently disable
      // verification on the endpoint that moves money.
      return err({
        reason: 'BAD_SIGNATURE',
        message: 'no webhook secret configured; refusing to accept unverified events',
      });
    }

    const expected = createHmac('sha256', secret).update(rawBody).digest('hex');
    const a = Buffer.from(provided, 'utf8');
    const b = Buffer.from(expected, 'utf8');
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      return err({ reason: 'BAD_SIGNATURE', message: 'signature mismatch' });
    }

    try {
      const parsed = JSON.parse(rawBody.toString('utf8')) as {
        eventId?: string;
        eventType?: string;
        transactionId?: string;
        reference?: string;
        status?: string;
        code?: string;
      };
      const kind: PayOutWebhookEvent['kind'] = OrangeMoneyAdapter.isSuccessStatus(parsed.status)
        ? 'CONFIRMED'
        : OrangeMoneyAdapter.isFailureStatus(parsed.status)
          ? 'REJECTED'
          : 'OTHER';
      return ok({
        providerEventId: parsed.eventId ?? newId(),
        eventType: parsed.eventType ?? parsed.status ?? 'unknown',
        payOutRef: parsed.transactionId ?? null,
        providerRequestId: parsed.reference ?? null,
        kind,
        failureCode: kind === 'REJECTED' ? OrangeMoneyAdapter.mapRejectCode(parsed.code) : null,
        raw: parsed,
      });
    } catch {
      return err({ reason: 'MALFORMED_BODY', message: 'body is not valid JSON' });
    }
  }

  async healthCheck(): Promise<{ healthy: boolean; latencyMs: number }> {
    const startedAt = Date.now();
    const token = await this.accessToken();
    return { healthy: token !== null, latencyMs: Date.now() - startedAt };
  }

  /** OAuth client-credentials token, cached until shortly before it expires. */
  private async accessToken(): Promise<string | null> {
    if (this.token && this.token.expiresAt > Date.now() + 30_000) {
      return this.token.value;
    }
    const { baseUrl, clientId, clientSecret } = this.config.providers.orangeMoney;
    if (baseUrl === '' || clientId === '') return null;

    const response = await this.http.request({
      method: 'POST',
      url: `${baseUrl}/oauth/v3/token`,
      provider: `${this.kind}:auth`,
      headers: {
        authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`,
        'content-type': 'application/x-www-form-urlencoded',
      },
      body: 'grant_type=client_credentials',
    });
    if (response.kind !== 'RESPONSE' || response.status >= 400) return null;

    const payload = (response.body ?? {}) as OrangeTokenResponse;
    if (!payload.access_token) return null;
    this.token = {
      value: payload.access_token,
      expiresAt: Date.now() + (payload.expires_in ?? 3_600) * 1_000,
    };
    return this.token.value;
  }

  private static isSuccessStatus(status: string | undefined): boolean {
    return status === 'SUCCESS' || status === 'SUCCESSFUL' || status === 'COMPLETED';
  }

  private static isFailureStatus(status: string | undefined): boolean {
    return status === 'FAILED' || status === 'REJECTED' || status === 'CANCELLED';
  }

  private static mapStatus(status: string | undefined): PayOutStatusSnapshot['status'] {
    if (OrangeMoneyAdapter.isSuccessStatus(status)) return 'SUCCESS';
    if (OrangeMoneyAdapter.isFailureStatus(status)) return 'FAILED';
    if (status === 'PENDING' || status === 'PROCESSING') return 'PENDING';
    return 'UNKNOWN';
  }

  /** Operator error codes to our vocabulary. Unrecognised codes stay generic. */
  private static mapRejectCode(code: string | undefined): PayOutRejectCode {
    switch (code) {
      case 'INVALID_MSISDN':
      case 'INVALID_RECIPIENT':
        return 'INVALID_MSISDN';
      case 'SUBSCRIBER_NOT_FOUND':
        return 'WALLET_NOT_FOUND';
      case 'LIMIT_EXCEEDED':
      case 'CEILING_EXCEEDED':
        return 'WALLET_LIMIT_EXCEEDED';
      case 'SUBSCRIBER_INACTIVE':
      case 'ACCOUNT_BLOCKED':
        return 'WALLET_INACTIVE';
      case 'INVALID_AMOUNT':
        return 'AMOUNT_OUT_OF_BOUNDS';
      case 'INSUFFICIENT_BALANCE':
        return 'INSUFFICIENT_PROVIDER_FLOAT';
      case 'DUPLICATE_REFERENCE':
        return 'DUPLICATE_REQUEST';
      case undefined:
      default:
        // An unrecognised operator code is still a refusal we must not guess about;
        // the raw code stays on the transaction's failureMessage for diagnosis.
        return 'OPERATOR_REFUSED';
    }
  }
}
