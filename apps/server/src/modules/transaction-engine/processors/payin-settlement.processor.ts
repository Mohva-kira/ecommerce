/**
 * The three compensating / completing pay-in operations: capture, void and refund.
 *
 * They share a file because they share one asymmetry worth stating once:
 *
 *  - CAPTURE happens after the money has already left the float. It therefore MUST
 *    eventually succeed, gets eight attempts, and its exhaustion is a treasury loss
 *    event (`CAPTURE_FAILED`) with an explicit write-off journal - never a silent
 *    retry-forever.
 *  - VOID happens only when the payout was deterministically refused, so nothing is
 *    committed on the operator side. Its first three attempts land inside 15 seconds,
 *    which is the SLA of success criterion #5.
 *  - REFUND is the fallback when a void is impossible because the capture already
 *    went through. It returns the gross including the fee: the service was not
 *    delivered (progress-tracker.md Open Question 9).
 */
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject, Logger } from '@nestjs/common';
import type { Job } from 'bullmq';
import { TX_STATUS } from '@corridor/shared';
import { StaleTransitionError } from '../../../common';
import { PrismaService, QUEUE, QueueService, voidSlaBackoff } from '../../../infrastructure';
import {
  j1rPayInVoid,
  j4fCaptureWriteoff,
  j4PayInCapture,
  j5Refund,
  PostingService,
} from '../../ledger';
import { ComplianceService } from '../../compliance';
import { PAY_IN_PROVIDER, type PayInProvider } from '../../payment-in';
import { TransitionService } from '../fsm/transition.service';
import { amountsOf } from './amounts';

interface TxJob {
  readonly txId: string;
  readonly reason?: string;
}

@Processor(QUEUE.PAYIN_CAPTURE, { concurrency: 10 })
export class PayInCaptureProcessor extends WorkerHost {
  private readonly logger = new Logger(PayInCaptureProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly transitions: TransitionService,
    private readonly posting: PostingService,
    private readonly queues: QueueService,
    @Inject(PAY_IN_PROVIDER) private readonly payIn: PayInProvider,
  ) {
    super();
  }

  async process(job: Job<TxJob>): Promise<void> {
    const { txId } = job.data;

    const transaction = await this.prisma.serializable(async (tx) => {
      const current = await this.transitions.loadIfIn(
        txId,
        [TX_STATUS.PAYOUT_CONFIRMED, TX_STATUS.PAYIN_CAPTURING],
        tx,
      );
      if (!current) return null;
      if (current.status === TX_STATUS.PAYOUT_CONFIRMED) {
        return this.transitions.apply(
          {
            txId,
            from: TX_STATUS.PAYOUT_CONFIRMED,
            to: TX_STATUS.PAYIN_CAPTURING,
            fsmVersion: current.fsmVersion,
            driver: 'WORKER',
            reason: 'capture starting',
          },
          tx,
        );
      }
      return current;
    });

    if (!transaction) return;
    if (!transaction.payInIntentRef) {
      this.logger.error(`tx ${txId} reached capture with no payment intent reference`);
      return;
    }

    try {
      const { chargeRef, capturedAt } = await this.payIn.capture(
        transaction.payInIntentRef,
        transaction.grossEurCents,
        transaction.idempotencyKey,
      );

      await this.prisma.serializable(async (tx) => {
        const current = await this.transitions.loadIfIn(txId, [TX_STATUS.PAYIN_CAPTURING], tx);
        if (!current) return;
        // J4 recognises the fee as revenue here, at capture - the first moment it is
        // actually collected.
        await this.posting.post(j4PayInCapture(amountsOf(current), txId), tx);
        await this.transitions.apply(
          {
            txId,
            from: TX_STATUS.PAYIN_CAPTURING,
            to: TX_STATUS.COMPLETED,
            fsmVersion: current.fsmVersion,
            driver: 'WORKER',
            reason: 'captured',
            patch: {
              payInChargeRef: chargeRef,
              payInCapturedAt: capturedAt,
              completedAt: capturedAt,
            },
          },
          tx,
        );
      });

      await this.queues.enqueueNotification({ txId, kind: 'TRANSFER_COMPLETED', channel: 'PUSH' });
      this.logger.log(`tx ${txId} completed`);
    } catch (error) {
      if (error instanceof StaleTransitionError) return;

      const attemptsLeft = (job.opts.attempts ?? 1) - (job.attemptsMade + 1);
      if (attemptsLeft > 0) {
        this.logger.warn(`capture of tx ${txId} failed, ${attemptsLeft} attempts left`);
        throw error;
      }

      // Exhausted. The payout already settled, so this is money out with nothing in.
      // Recorded as an explicit, alertable loss rather than left as an unbalanced
      // bridge nobody notices until month end.
      this.logger.error(
        `CAPTURE FAILED for tx ${txId} after a confirmed payout: treasury loss. ${String(error)}`,
      );
      await this.prisma.serializable(async (tx) => {
        const current = await this.transitions.loadIfIn(txId, [TX_STATUS.PAYIN_CAPTURING], tx);
        if (!current) return;
        await this.posting.post(j4fCaptureWriteoff(amountsOf(current), txId), tx);
        await this.transitions.apply(
          {
            txId,
            from: TX_STATUS.PAYIN_CAPTURING,
            to: TX_STATUS.CAPTURE_FAILED,
            fsmVersion: current.fsmVersion,
            driver: 'WORKER',
            reason: 'capture exhausted after a confirmed payout',
            patch: {
              failureCode: 'CAPTURE_FAILED',
              failureMessage: error instanceof Error ? error.message : 'capture failed',
            },
          },
          tx,
        );
      });
    }
  }
}

@Processor(QUEUE.PAYIN_VOID, {
  concurrency: 10,
  settings: {
    // The queue is configured with `backoff: { type: 'void-sla' }`, a NAMED strategy, and
    // BullMQ resolves the name on the worker. Without registering it here the first
    // failed void would throw "unknown backoff strategy" instead of retrying - on the
    // one queue with a hard 15-second SLA.
    backoffStrategy: (attemptsMade: number, type?: string): number =>
      type === 'void-sla' ? voidSlaBackoff(attemptsMade) : 1_000,
  },
})
export class PayInVoidProcessor extends WorkerHost {
  private readonly logger = new Logger(PayInVoidProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly transitions: TransitionService,
    private readonly posting: PostingService,
    private readonly compliance: ComplianceService,
    private readonly queues: QueueService,
    @Inject(PAY_IN_PROVIDER) private readonly payIn: PayInProvider,
  ) {
    super();
  }

  async process(job: Job<TxJob>): Promise<void> {
    const { txId, reason } = job.data;

    const transaction = await this.prisma.serializable(async (tx) => {
      const current = await this.transitions.loadIfIn(
        txId,
        [TX_STATUS.PAYOUT_REJECTED, TX_STATUS.PAYIN_VOIDING, TX_STATUS.EXPIRED],
        tx,
      );
      if (!current) return null;
      if (current.status === TX_STATUS.PAYOUT_REJECTED) {
        return this.transitions.apply(
          {
            txId,
            from: TX_STATUS.PAYOUT_REJECTED,
            to: TX_STATUS.PAYIN_VOIDING,
            fsmVersion: current.fsmVersion,
            driver: 'WORKER',
            reason: reason ?? 'compensating a rejected payout',
          },
          tx,
        );
      }
      return current;
    });

    if (!transaction?.payInIntentRef) return;

    try {
      const { voidedAt } = await this.payIn.void(
        transaction.payInIntentRef,
        'PAYOUT_REJECTED',
        transaction.idempotencyKey,
      );

      await this.prisma.serializable(async (tx) => {
        const current = await this.transitions.loadIfIn(txId, [TX_STATUS.PAYIN_VOIDING], tx);
        if (!current) return;

        const reserveJournalId = await this.posting.findJournalId(txId, 'PAYIN_RESERVE', tx);
        if (reserveJournalId) {
          await this.posting.post(
            j1rPayInVoid(amountsOf(current), txId, reserveJournalId),
            tx,
          );
        }
        // The transfer never happened, so the allowance goes back to the sender.
        await this.compliance.releaseCeilingHold(txId, tx);

        await this.transitions.apply(
          {
            txId,
            from: TX_STATUS.PAYIN_VOIDING,
            to: TX_STATUS.REVERSED,
            fsmVersion: current.fsmVersion,
            driver: 'WORKER',
            reason: 'authorization voided; nothing was debited',
            patch: { payInVoidedAt: voidedAt, completedAt: voidedAt },
          },
          tx,
        );
      });

      await this.queues.enqueueNotification({ txId, kind: 'TRANSFER_REVERSED', channel: 'PUSH' });
      this.logger.log(`tx ${txId} reversed; no funds were debited`);
    } catch (error) {
      if (error instanceof StaleTransitionError) return;

      // The provider refuses a void once the charge is captured. The remedy is then a
      // refund, not a retry - retrying a void that can never succeed would burn the SLA
      // and leave the customer debited.
      const message = error instanceof Error ? error.message : String(error);
      if (/captur/i.test(message)) {
        this.logger.warn(`tx ${txId} is already captured; switching to a refund`);
        await this.prisma.serializable(async (tx) => {
          const current = await this.transitions.loadIfIn(txId, [TX_STATUS.PAYIN_VOIDING], tx);
          if (!current) return;
          await this.transitions.apply(
            {
              txId,
              from: TX_STATUS.PAYIN_VOIDING,
              to: TX_STATUS.REFUND_PENDING,
              fsmVersion: current.fsmVersion,
              driver: 'WORKER',
              reason: 'void impossible: already captured',
            },
            tx,
          );
        });
        await this.queues.enqueueRefund(txId, 'void impossible, already captured');
        return;
      }
      throw error;
    }
  }
}

@Processor(QUEUE.PAYIN_REFUND, { concurrency: 5 })
export class PayInRefundProcessor extends WorkerHost {
  private readonly logger = new Logger(PayInRefundProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly transitions: TransitionService,
    private readonly posting: PostingService,
    private readonly compliance: ComplianceService,
    private readonly queues: QueueService,
    @Inject(PAY_IN_PROVIDER) private readonly payIn: PayInProvider,
  ) {
    super();
  }

  async process(job: Job<TxJob>): Promise<void> {
    const { txId, reason } = job.data;

    const transaction = await this.prisma.client.transaction.findUnique({ where: { id: txId } });
    if (!transaction || transaction.status !== TX_STATUS.REFUND_PENDING) return;
    if (!transaction.payInChargeRef) {
      this.logger.error(`tx ${txId} needs a refund but carries no charge reference`);
      return;
    }

    const { refundRef, status } = await this.payIn.refund(
      transaction.payInChargeRef,
      // The gross, fee included. The transfer did not happen, so charging for it is
      // not defensible.
      transaction.grossEurCents,
      'PAYOUT_FAILED',
      transaction.idempotencyKey,
    );

    if (status === 'PENDING') {
      // The provider will confirm by webhook. Left in REFUND_PENDING rather than
      // optimistically marked refunded: the customer's money is not back yet.
      await this.prisma.client.transaction.update({
        where: { id: txId },
        data: { payInRefundRef: refundRef },
      });
      this.logger.log(`refund of tx ${txId} is pending at the provider`);
      return;
    }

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
          driver: 'WORKER',
          reason: reason ?? 'refund settled',
          patch: {
            payInRefundRef: refundRef,
            payInRefundedAt: new Date(),
            completedAt: new Date(),
          },
        },
        tx,
      );
    });

    await this.queues.enqueueNotification({ txId, kind: 'TRANSFER_REVERSED', channel: 'PUSH' });
  }
}
