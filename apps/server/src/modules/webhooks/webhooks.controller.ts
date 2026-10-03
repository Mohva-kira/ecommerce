/**
 * Inbound provider webhooks.
 *
 * The handler does exactly four things, in this order, and nothing else:
 *   1. verify the HMAC signature over the RAW body
 *   2. INSERT the event, deduplicated on (source, providerEventId)
 *   3. enqueue processing
 *   4. answer 2xx
 *
 * No business logic runs in the request. Providers retry on slow or failing responses,
 * and a handler that posted ledger entries inline would be re-entered mid-flight by its
 * own retries. Doing the work on the queue, behind a unique-keyed insert, makes
 * redelivery harmless by construction.
 *
 * Responses to a failed verification are deliberately terse: no hint of WHY it failed,
 * which would help someone iterating on a forged signature.
 */
import {
  Controller,
  Headers,
  HttpCode,
  Inject,
  Logger,
  Post,
  Req,
  type RawBodyRequest,
} from '@nestjs/common';
import type { Request } from 'express';
import type { Prisma, WebhookSource } from '@prisma/client';
import { Public, WebhookSignatureInvalidError, newId } from '../../common';
import { PrismaService, QueueService, isUniqueViolation } from '../../infrastructure';
import {
  PAY_IN_PROVIDER,
  type PayInProvider,
  type Result,
  type WebhookVerificationError,
} from '../payment-in';
import { PAY_OUT_PROVIDERS, type PayOutProvider } from '../payment-out';

type Headers_ = Readonly<Record<string, string | string[] | undefined>>;

/** What every verified event is reduced to before it is stored. */
interface StoredEvent {
  readonly providerEventId: string;
  readonly eventType: string;
  readonly payload: Record<string, unknown>;
}

@Controller('webhooks')
export class WebhooksController {
  private readonly logger = new Logger(WebhooksController.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly queues: QueueService,
    @Inject(PAY_IN_PROVIDER) private readonly payIn: PayInProvider,
    @Inject(PAY_OUT_PROVIDERS) private readonly payOuts: readonly PayOutProvider[],
  ) {}

  @Public()
  @Post('payin')
  @HttpCode(200)
  async payInWebhook(
    @Req() request: RawBodyRequest<Request>,
    @Headers() headers: Headers_,
  ): Promise<{ received: true }> {
    const raw = this.rawBody(request);
    const verified = this.payIn.verifyWebhook(raw, headers);
    const source: WebhookSource = this.payIn.kind === 'STUB' ? 'STUB' : 'STRIPE';

    if (!verified.ok) return this.reject(source, verified);
    const { value } = verified;

    await this.store(source, headers, {
      providerEventId: value.providerEventId,
      eventType: value.eventType,
      // Flattened to the shape the webhook processor reads.
      payload: {
        kind: value.kind,
        intentRef: value.intentRef,
        chargeRef: value.chargeRef,
        raw: value.raw as Prisma.InputJsonValue,
      },
    });
    return { received: true };
  }

  /**
   * Pay-out callbacks. Every registered provider is tried against the signature, because
   * the route does not say which operator is calling and the secrets differ. A request
   * that verifies under none is rejected.
   */
  @Public()
  @Post('payout')
  @HttpCode(200)
  async payOutWebhook(
    @Req() request: RawBodyRequest<Request>,
    @Headers() headers: Headers_,
  ): Promise<{ received: true }> {
    const raw = this.rawBody(request);

    for (const provider of this.payOuts) {
      const verified = provider.verifyWebhook(raw, headers);
      if (!verified.ok) continue;

      const { value } = verified;
      const source: WebhookSource = provider.kind === 'STUB' ? 'STUB' : this.sourceOf(provider.kind);
      await this.store(source, headers, {
        providerEventId: value.providerEventId,
        eventType: value.eventType,
        payload: {
          kind: value.kind,
          payOutRef: value.payOutRef,
          providerRequestId: value.providerRequestId,
          failureCode: value.failureCode,
          raw: value.raw as Prisma.InputJsonValue,
        },
      });
      return { received: true };
    }

    this.logger.warn('pay-out webhook rejected: no provider verified the signature');
    throw new WebhookSignatureInvalidError('pay-out');
  }

  /**
   * The raw buffer. Nest only keeps it when the app is created with `rawBody: true`;
   * without it `request.body` is already parsed JSON and re-serialising changes key order
   * and whitespace, so every genuine signature would fail.
   */
  private rawBody(request: RawBodyRequest<Request>): Buffer {
    if (request.rawBody === undefined) {
      throw new Error('rawBody is not enabled: create the app with { rawBody: true }');
    }
    return request.rawBody;
  }

  private reject(source: WebhookSource, result: Extract<Result<unknown, WebhookVerificationError>, { ok: false }>): never {
    this.logger.warn(`webhook from ${source} rejected: ${result.error.reason}`);
    throw new WebhookSignatureInvalidError(source);
  }

  /**
   * Deduplicating insert. The unique constraint, not a prior SELECT, is the guard: two
   * concurrent deliveries of one event both pass a SELECT, but only one INSERT wins.
   */
  private async store(
    source: WebhookSource,
    headers: Headers_,
    event: StoredEvent,
  ): Promise<void> {
    let id: string;
    try {
      const row = await this.prisma.client.webhookEvent.create({
        data: {
          id: newId(),
          source,
          providerEventId: event.providerEventId,
          eventType: event.eventType,
          payload: event.payload as Prisma.InputJsonValue,
          // Only a small allowlist, never the full set: headers carry the signature and
          // can carry credentials, and this table is read by support staff.
          headers: this.safeHeaders(headers),
          signatureValid: true,
        },
      });
      id = row.id;
    } catch (error) {
      if (isUniqueViolation(error)) {
        // Already seen. A redelivery is answered 200 immediately, which stops the
        // provider retrying.
        this.logger.debug(`duplicate webhook ${source}/${event.providerEventId}; ignoring`);
        return;
      }
      throw error;
    }
    await this.queues.enqueueWebhookProcessing(id);
  }

  private safeHeaders(headers: Headers_): Prisma.InputJsonValue {
    const allow = ['user-agent', 'content-type', 'x-request-id'];
    const out: Record<string, string> = {};
    for (const key of allow) {
      const value = headers[key];
      if (typeof value === 'string') out[key] = value;
    }
    return out;
  }

  private sourceOf(kind: PayOutProvider['kind']): WebhookSource {
    switch (kind) {
      case 'ORANGE_MONEY_DIRECT':
        return 'ORANGE_MONEY';
      case 'HUB2':
        return 'HUB2';
      case 'BIZAO':
        return 'BIZAO';
      case 'STUB':
        return 'STUB';
    }
  }
}
