/**
 * Webhook processing, and the single entry point into the payout phase.
 *
 * `AWAITING_PAYIN_AUTH -> PAYIN_RESERVED` happens HERE and nowhere else, even when the
 * provider authorized synchronously inside the HTTP request (that case is re-routed
 * through this queue). One code path into phase 2 means one place where the ordering of
 * invariant #2 can be right or wrong, instead of two that must agree.
 *
 * Webhooks arrive late, twice, and out of order. Three things make that survivable:
 * `WebhookEvent (source, providerEventId)` is unique so a redelivery is a no-op; the
 * FSM rejects an edge that no longer applies rather than forcing it; and the ledger's
 * `(txId, kind)` unique constraint means even a successful double-processing cannot
 * double-post.
 */
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';
import { TX_STATUS } from '@corridor/shared';
import { StaleTransitionError } from '../../../common';
import { PrismaService, QUEUE, QueueService } from '../../../infrastructure';
import { j1PayInReserve, j5Refund, PostingService } from '../../ledger';
import { ComplianceService } from '../../compliance';
import { TransitionService } from '../fsm/transition.service';
import { PayoutResolutionService } from '../payout-resolution.service';
import { amountsOf } from './amounts';

interface WebhookJob {
  readonly webhookEventId?: string;
  /** Set by the synchronous-authorization path, which has no stored webhook row. */
  readonly txId?: string;
  readonly intentRef?: string;
}

@Processor(QUEUE.WEBHOOK_PROCESS, { concurrency: 20 })
export class WebhookProcessor extends WorkerHost {
  private readonly logger = new Logger(WebhookProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly transitions: TransitionService,
    private readonly posting: PostingService,
    private readonly compliance: ComplianceService,
    private readonly queues: QueueService,
    private readonly resolution: PayoutResolutionService,
  ) {
    super();
  }

  async process(job: Job<WebhookJob>): Promise<void> {
    if (job.name === 'payin.authorized.synchronous' && job.data.txId) {
      await this.onPayInAuthorized(job.data.txId, job.data.intentRef ?? null);
      return;
    }

    const { webhookEventId } = job.data;
    if (!webhookEventId) return;

    const event = await this.prisma.client.webhookEvent.findUnique({
      where: { id: webhookEventId },
    });
    if (!event) return;
    if (event.status === 'PROCESSED') {
      this.logger.debug(`webhook ${webhookEventId} already processed`);
      return;
    }

    try {
      const matchedTxId = await this.dispatchEvent(
        event.source,
        event.eventType,
        event.payload,
        event.txId,
      );
      await this.prisma.client.webhookEvent.update({
        where: { id: webhookEventId },
        data: {
          status: 'PROCESSED',
          processedAt: new Date(),
          // Stored so the admin timeline can show which webhooks touched a transaction.
          ...(matchedTxId ? { txId: matchedTxId } : {}),
        },
      });
    } catch (error) {
      if (error instanceof StaleTransitionError) {
        // The transaction moved on. The event is genuinely handled - just not by us.
        await this.prisma.client.webhookEvent.update({
          where: { id: webhookEventId },
          data: { status: 'IGNORED', processedAt: new Date(), lastError: error.message },
        });
        return;
      }
      await this.prisma.client.webhookEvent.update({
        where: { id: webhookEventId },
        data: {
          status: 'FAILED',
          attempts: { increment: 1 },
          lastError: error instanceof Error ? error.message : String(error),
        },
      });
      throw error;
    }
  }

  /** Routes a verified event onto an FSM action. */
  private async dispatchEvent(
    source: string,
    eventType: string,
    payload: unknown,
    txId: string | null,
  ): Promise<string | null> {
    const body = (payload ?? {}) as {
      kind?: string;
      intentRef?: string;
      chargeRef?: string;
      payOutRef?: string;
      failureCode?: string;
      message?: string;
    };

    const resolvedTxId = txId ?? (await this.resolveTxId(body));
    if (!resolvedTxId) {
      this.logger.warn(`webhook ${source}/${eventType} could not be matched to a transaction`);
      return null;
    }

    switch (body.kind) {
      case 'AUTHORIZED':
        await this.onPayInAuthorized(resolvedTxId, body.intentRef ?? null);
        return resolvedTxId;
      case 'PAYMENT_FAILED':
        await this.onPayInFailed(resolvedTxId, body.failureCode ?? 'CARD_DECLINED', body.message);
        return resolvedTxId;
      case 'CAPTURED':
        // The capture processor owns the COMPLETED transition and posts J4. The webhook
        // is confirmation, not a second writer - acting on it here would mean two paths
        // posting the same journal.
        this.logger.debug(`capture confirmed by webhook for tx ${resolvedTxId}`);
        return resolvedTxId;
      case 'CANCELED':
        this.logger.debug(`cancellation confirmed by webhook for tx ${resolvedTxId}`);
        return resolvedTxId;
      case 'REFUNDED':
        await this.onRefundSettled(resolvedTxId);
        return resolvedTxId;
      case 'CONFIRMED':
        await this.resolution.confirm(
          resolvedTxId,
          body.payOutRef ?? null,
          'WEBHOOK',
          'operator confirmed the credit',
        );
        return resolvedTxId;
      case 'REJECTED':
        await this.resolution.reject(
          resolvedTxId,
          body.failureCode ?? 'OPERATOR_REFUSED',
          body.message ?? null,
          'WEBHOOK',
          `operator rejected: ${body.failureCode ?? 'OPERATOR_REFUSED'}`,
        );
        return resolvedTxId;
      case 'OTHER':
      case undefined:
      default:
        // Providers publish far more events than we act on. Logged rather than
        // dropped silently, so an event type we should be handling is discoverable.
        this.logger.debug(`webhook ${source}/${eventType} needs no action`);
    }
    return resolvedTxId;
  }

  /** Matches an event to a transaction by whichever provider reference it carries. */
  private async resolveTxId(body: {
    intentRef?: string;
    payOutRef?: string;
  }): Promise<string | null> {
    if (body.intentRef) {
      const found = await this.prisma.client.transaction.findUnique({
        where: { payInIntentRef: body.intentRef },
        select: { id: true },
      });
      if (found) return found.id;
    }
    if (body.payOutRef) {
      const found = await this.prisma.client.transaction.findUnique({
        where: { payOutRef: body.payOutRef },
        select: { id: true },
      });
      if (found) return found.id;
    }
    return null;
  }

  /**
   * The gate into phase 2.
   *
   * Posts J1, settles the ceiling hold (the allowance is genuinely consumed from this
   * moment), stamps `countsTowardCeilingAt`, and only then enqueues the dispatch.
   */
  private async onPayInAuthorized(txId: string, intentRef: string | null): Promise<void> {
    const moved = await this.prisma.serializable(async (tx) => {
      const current = await this.transitions.loadIfIn(txId, [TX_STATUS.AWAITING_PAYIN_AUTH], tx);
      if (!current) return false;

      const authorizedAt = new Date();
      await this.posting.post(j1PayInReserve(amountsOf(current), txId), tx);
      await this.compliance.settleCeilingHold(txId, tx);

      await this.transitions.apply(
        {
          txId,
          from: TX_STATUS.AWAITING_PAYIN_AUTH,
          to: TX_STATUS.PAYIN_RESERVED,
          fsmVersion: current.fsmVersion,
          driver: 'WEBHOOK',
          reason: 'funds authorized',
          patch: {
            payInAuthorizedAt: authorizedAt,
            // The ceiling sum filters on this column, not on createdAt: a transfer that
            // never reserved never consumed allowance.
            countsTowardCeilingAt: authorizedAt,
            ...(intentRef ? { payInIntentRef: intentRef } : {}),
          },
        },
        tx,
      );
      return true;
    });

    if (!moved) return;

    // Only now, and only from here.
    await this.queues.enqueuePayoutDispatch(txId);
    // Enrichment screening runs after the response, in parallel with the payout. It can
    // only downgrade, so it never gates this path.
    await this.queues.enqueueScreeningEnrichment(txId);
  }

  private async onPayInFailed(
    txId: string,
    code: string,
    message: string | undefined,
  ): Promise<void> {
    await this.prisma.serializable(async (tx) => {
      const current = await this.transitions.loadIfIn(txId, [TX_STATUS.AWAITING_PAYIN_AUTH], tx);
      if (!current) return;
      // Nothing was authorized, so the allowance goes back.
      await this.compliance.releaseCeilingHold(txId, tx);
      await this.transitions.apply(
        {
          txId,
          from: TX_STATUS.AWAITING_PAYIN_AUTH,
          to: TX_STATUS.PAYIN_FAILED,
          fsmVersion: current.fsmVersion,
          driver: 'WEBHOOK',
          reason: `pay-in failed: ${code}`,
          patch: {
            failureCode: code,
            failureMessage: message ?? code,
            completedAt: new Date(),
          },
        },
        tx,
      );
    });
    await this.queues.enqueueNotification({ txId, kind: 'TRANSFER_FAILED', channel: 'PUSH' });
  }

  private async onRefundSettled(txId: string): Promise<void> {
    await this.prisma.serializable(async (tx) => {
      const current = await this.transitions.loadIfIn(txId, [TX_STATUS.REFUND_PENDING], tx);
      if (!current) return;
      await this.posting.post(j5Refund(amountsOf(current), txId), tx);
      await this.compliance.releaseCeilingHold(txId, tx);
      await this.transitions.apply(
        {
          txId,
          from: TX_STATUS.REFUND_PENDING,
          to: TX_STATUS.REFUNDED,
          fsmVersion: current.fsmVersion,
          driver: 'WEBHOOK',
          reason: 'refund confirmed by the provider',
          patch: { payInRefundedAt: new Date(), completedAt: new Date() },
        },
        tx,
      );
    });
  }
}
