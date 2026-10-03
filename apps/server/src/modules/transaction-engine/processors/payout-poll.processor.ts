/**
 * Payout status polling.
 *
 * Each poll is its own job that schedules the next one, rather than one job that
 * sleeps through a ladder. The difference matters operationally: a stalled ladder is
 * visible in the admin queue view as a missing job, whereas a long-running job that
 * stopped making progress looks identical to one that is working.
 *
 * The ladder is finite. When it runs out the transaction moves to
 * `RECONCILIATION_REQUIRED` and the card authorization is deliberately LEFT STANDING -
 * voiding an order the operator may have settled is the failure mode this whole design
 * is built to avoid.
 */
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';
import { TX_STATUS } from '@corridor/shared';
import { StaleTransitionError } from '../../../common';
import {
  PAYOUT_POLL_LADDER_MS,
  PrismaService,
  QUEUE,
  QueueService,
} from '../../../infrastructure';
import {
  j2PayOutDispatch,
  j2rPayOutReverse,
  j3PayOutConfirm,
  PostingService,
} from '../../ledger';
import { PayOutRouter } from '../../payment-out';
import { TransitionService } from '../fsm/transition.service';
import { amountsOf } from './amounts';

interface PollJob {
  readonly txId: string;
  readonly attempt: number;
}

/** States a poll can usefully act on. */
const POLLABLE = [TX_STATUS.PAYOUT_DISPATCHED, TX_STATUS.PAYOUT_UNKNOWN] as const;

@Processor(QUEUE.PAYOUT_POLL, { concurrency: 20 })
export class PayoutPollProcessor extends WorkerHost {
  private readonly logger = new Logger(PayoutPollProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly transitions: TransitionService,
    private readonly posting: PostingService,
    private readonly router: PayOutRouter,
    private readonly queues: QueueService,
  ) {
    super();
  }

  async process(job: Job<PollJob>): Promise<void> {
    const { txId, attempt } = job.data;

    const transaction = await this.prisma.client.transaction.findUnique({ where: { id: txId } });
    if (!transaction) return;
    if (!POLLABLE.includes(transaction.status as (typeof POLLABLE)[number])) {
      // Already resolved, most likely by a webhook that arrived first. The ladder stops.
      this.logger.debug(`tx ${txId} is ${transaction.status}; ending the poll ladder`);
      return;
    }
    if (!transaction.payOutProvider || !transaction.payOutProviderRequestId) {
      this.logger.error(`tx ${txId} is pollable but carries no provider reference`);
      return;
    }

    const provider = this.router.byKind(transaction.payOutProvider);
    const snapshot = await provider.getStatus({
      payOutRef: transaction.payOutRef,
      providerRequestId: transaction.payOutProviderRequestId,
    });

    await this.prisma.client.transaction.update({
      where: { id: txId },
      data: { lastProviderStatus: snapshot.status, lastProviderPolledAt: new Date() },
    });

    switch (snapshot.status) {
      case 'SUCCESS':
        await this.confirm(txId, snapshot.payOutRef);
        return;

      case 'FAILED':
        await this.reject(txId, snapshot.failureCode ?? 'OPERATOR_REFUSED', snapshot.message);
        return;

      case 'PENDING':
      case 'UNKNOWN': {
        const next = attempt + 1;
        if (next <= PAYOUT_POLL_LADDER_MS.length) {
          await this.queues.enqueuePayoutPoll(txId, next);
          return;
        }
        await this.escalate(txId, transaction.status);
        return;
      }
    }
  }

  /** Confirms the credit and posts J3, discharging the partner receivable. */
  private async confirm(txId: string, payOutRef: string | null): Promise<void> {
    await this.prisma.serializable(async (tx) => {
      const current = await this.transitions.loadIfIn(txId, [...POLLABLE], tx);
      if (!current) return;

      // A transaction that reached PAYOUT_UNKNOWN never posted J2 if the dispatch
      // itself failed before acceptance. J2 is posted here in that case, so J3 has a
      // receivable to discharge and the XOF book stays balanced.
      if (!(await this.posting.findJournalId(txId, 'PAYOUT_DISPATCH', tx))) {
        await this.posting.post(j2PayOutDispatch(amountsOf(current), txId), tx);
      }
      await this.posting.post(j3PayOutConfirm(amountsOf(current), txId), tx);

      await this.transitions.apply(
        {
          txId,
          from: current.status,
          to: TX_STATUS.PAYOUT_CONFIRMED,
          fsmVersion: current.fsmVersion,
          driver: 'WORKER',
          reason: 'operator reports the wallet was credited',
          patch: {
            payOutConfirmedAt: new Date(),
            ...(payOutRef ? { payOutRef } : {}),
          },
        },
        tx,
      );
    });

    // Only now may the pay-in be captured. Invariant #2: capture follows confirmation.
    await this.queues.enqueueCapture(txId);
  }

  /** A definitive refusal. Reverses the float commitment and voids the authorization. */
  private async reject(txId: string, code: string, message: string | null): Promise<void> {
    await this.prisma.serializable(async (tx) => {
      const current = await this.transitions.loadIfIn(txId, [...POLLABLE], tx);
      if (!current) return;

      // Reverse J2 only if it was posted. A compensating entry for a commitment that
      // never happened would credit the float with money it never lost.
      const dispatchJournalId = await this.posting.findJournalId(txId, 'PAYOUT_DISPATCH', tx);
      if (dispatchJournalId) {
        await this.posting.post(
          j2rPayOutReverse(amountsOf(current), txId, dispatchJournalId),
          tx,
        );
      }

      await this.transitions.apply(
        {
          txId,
          from: current.status,
          to: TX_STATUS.PAYOUT_REJECTED,
          fsmVersion: current.fsmVersion,
          driver: 'WORKER',
          reason: `operator reports failure: ${code}`,
          patch: {
            failureCode: code,
            failureMessage: message ?? code,
            payOutRejectedAt: new Date(),
          },
        },
        tx,
      );
    });

    await this.queues.enqueueVoid(txId, `payout failed: ${code}`);
  }

  /**
   * The ladder is exhausted and the operator still has no answer for us.
   *
   * The transaction moves to RECONCILIATION_REQUIRED and the authorization is left
   * standing. That is a deliberate exposure: the card hold ties up the customer's funds
   * for a few days, which is a far smaller loss than voiding an order the operator went
   * on to settle. The auth-expiry sweep will flag it before the hold lapses.
   */
  private async escalate(txId: string, from: string): Promise<void> {
    this.logger.error(
      `tx ${txId}: poll ladder exhausted with no definitive answer. Moving to RECONCILIATION_REQUIRED and leaving the authorization in place.`,
    );
    await this.prisma.serializable(async (tx) => {
      const current = await this.transitions.loadIfIn(txId, [...POLLABLE], tx);
      if (!current) return;
      await this.transitions.apply(
        {
          txId,
          from: current.status,
          to: TX_STATUS.RECONCILIATION_REQUIRED,
          fsmVersion: current.fsmVersion,
          driver: 'WORKER',
          reason: `poll ladder exhausted from ${from}; authorization deliberately left standing`,
        },
        tx,
      );
    });
  }

  async onFailed(job: Job<PollJob>, error: Error): Promise<void> {
    if (error instanceof StaleTransitionError) return;
    this.logger.warn(`poll ${job.data.attempt} for tx ${job.data.txId} failed: ${error.message}`);
  }
}
