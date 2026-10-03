/**
 * Phase 2 of the 2PC: sending the disbursement order.
 *
 * The one rule this file exists to enforce: a dispatch whose outcome we do not know
 * must land in `PAYOUT_UNKNOWN`, and must NOT be compensated. Everything else follows
 * from that.
 *
 * Retries are capped at three (queue.constants.ts) and only transport failures retry.
 * A retried dispatch reuses the same `payOutProviderRequestId`, so the operator
 * recognises it as the same order rather than paying out twice - which is why the id is
 * generated and persisted BEFORE the first attempt.
 */
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';
import { TX_STATUS } from '@corridor/shared';
import { StaleTransitionError, newId } from '../../../common';
import { PrismaService, QUEUE, QueueService } from '../../../infrastructure';
import { j2PayOutDispatch } from '../../ledger';
import { PostingService } from '../../ledger';
import { PayOutRouter } from '../../payment-out';
import { TransitionService } from '../fsm/transition.service';
import { amountsOf } from './amounts';

interface DispatchJob {
  readonly txId: string;
}

@Processor(QUEUE.PAYOUT_DISPATCH, { concurrency: 10 })
export class PayoutDispatchProcessor extends WorkerHost {
  private readonly logger = new Logger(PayoutDispatchProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly transitions: TransitionService,
    private readonly posting: PostingService,
    private readonly router: PayOutRouter,
    private readonly queues: QueueService,
  ) {
    super();
  }

  async process(job: Job<DispatchJob>): Promise<void> {
    const { txId } = job.data;

    // The order is prepared in its own transaction: the provider request id must be
    // durable BEFORE the network call, otherwise a crash mid-dispatch leaves us unable
    // to ask the operator what happened.
    const prepared = await this.prisma.serializable(async (tx) => {
      const transaction = await this.transitions.loadIfIn(
        txId,
        [TX_STATUS.PAYIN_RESERVED, TX_STATUS.PAYOUT_QUEUED],
        tx,
      );
      if (!transaction) return null;

      const providerRequestId = transaction.payOutProviderRequestId ?? newId();
      const snapshot = transaction.beneficiarySnapshot as {
        fullName: string;
        msisdnE164: string;
        operator: string;
        country: string;
      };
      const provider = this.router.select(
        snapshot.country as never,
        snapshot.operator as never,
      );

      if (transaction.status === TX_STATUS.PAYIN_RESERVED) {
        await this.transitions.apply(
          {
            txId,
            from: TX_STATUS.PAYIN_RESERVED,
            to: TX_STATUS.PAYOUT_QUEUED,
            fsmVersion: transaction.fsmVersion,
            driver: 'WORKER',
            reason: 'dispatch starting',
            patch: { payOutProviderRequestId: providerRequestId, payOutProvider: provider.kind },
          },
          tx,
        );
      }

      return { transaction, providerRequestId, provider, snapshot };
    });

    if (!prepared) {
      this.logger.debug(`tx ${txId} is no longer dispatchable; nothing to do`);
      return;
    }

    const { provider, providerRequestId, snapshot, transaction } = prepared;
    const result = await provider.dispatch({
      txId,
      providerRequestId,
      amountXofUnits: transaction.payoutXofUnits,
      msisdnE164: snapshot.msisdnE164,
      operator: snapshot.operator as never,
      country: snapshot.country as never,
      beneficiaryName: snapshot.fullName,
      narration: `Corridor ${transaction.reference}`,
    });

    switch (result.kind) {
      case 'ACCEPTED':
      case 'CONFIRMED': {
        this.router.recordOutcome(provider.kind, 'OK');
        // J2 posts at ACCEPTANCE, not at confirmation: the float is committed the
        // moment the operator takes the order, and the treasury gauge must reflect
        // that or we will over-dispatch past our real liquidity.
        await this.prisma.serializable(async (tx) => {
          const current = await this.transitions.loadIfIn(txId, [TX_STATUS.PAYOUT_QUEUED], tx);
          if (!current) return;

          await this.posting.post(j2PayOutDispatch(amountsOf(current), txId), tx);
          await this.transitions.apply(
            {
              txId,
              from: TX_STATUS.PAYOUT_QUEUED,
              to: TX_STATUS.PAYOUT_DISPATCHED,
              fsmVersion: current.fsmVersion,
              driver: 'WORKER',
              reason: `operator accepted (${provider.kind})`,
              patch: { payOutRef: result.payOutRef, payOutDispatchedAt: new Date() },
            },
            tx,
          );
        });

        // Even a synchronously CONFIRMED result goes through the poll path, so there is
        // one route to PAYOUT_CONFIRMED and one place that posts J3.
        await this.queues.enqueuePayoutPoll(txId, 1, result.kind === 'CONFIRMED' ? 0 : undefined);
        return;
      }

      case 'REJECTED': {
        // Deterministic: the operator processed the order and refused it, so nothing
        // was committed on their side and compensation is safe. This is the ONLY path
        // where the 15-second void SLA of success criterion #5 applies.
        this.router.recordOutcome(provider.kind, 'OK');
        await this.prisma.serializable(async (tx) => {
          const current = await this.transitions.loadIfIn(txId, [TX_STATUS.PAYOUT_QUEUED], tx);
          if (!current) return;
          await this.transitions.apply(
            {
              txId,
              from: TX_STATUS.PAYOUT_QUEUED,
              to: TX_STATUS.PAYOUT_REJECTED,
              fsmVersion: current.fsmVersion,
              driver: 'WORKER',
              reason: `operator refused: ${result.code}`,
              patch: {
                failureCode: result.code,
                failureMessage: result.message,
                payOutRejectedAt: new Date(),
              },
            },
            tx,
          );
        });
        await this.queues.enqueueVoid(txId, `payout rejected: ${result.code}`);
        return;
      }

      case 'UNKNOWN': {
        this.router.recordOutcome(provider.kind, 'TRANSPORT_FAILURE');

        // Transport failures retry, up to the queue's three attempts, reusing the same
        // providerRequestId. Throwing is how a retry is requested.
        if (job.attemptsMade + 1 < (job.opts.attempts ?? 1)) {
          this.logger.warn(
            `dispatch of tx ${txId} indeterminate (${result.cause}); retrying with the same request id`,
          );
          throw new Error(`dispatch indeterminate: ${result.cause}`);
        }

        // Attempts exhausted. We do NOT void: the operator may well have settled.
        // PAYOUT_UNKNOWN hands the case to reconciliation, which will ask the operator
        // for the truth. Collapsing this into PAYOUT_REJECTED is precisely how funds
        // are lost.
        this.logger.error(
          `dispatch of tx ${txId} remains indeterminate after ${job.attemptsMade + 1} attempts; moving to PAYOUT_UNKNOWN. Do NOT void.`,
        );
        await this.prisma.serializable(async (tx) => {
          const current = await this.transitions.loadIfIn(txId, [TX_STATUS.PAYOUT_QUEUED], tx);
          if (!current) return;
          await this.transitions.apply(
            {
              txId,
              from: TX_STATUS.PAYOUT_QUEUED,
              to: TX_STATUS.PAYOUT_UNKNOWN,
              fsmVersion: current.fsmVersion,
              driver: 'WORKER',
              reason: `dispatch outcome indeterminate (${result.cause})`,
              patch: { failureCode: 'DISPATCH_INDETERMINATE', failureMessage: result.cause },
            },
            tx,
          );
        });
        return;
      }
    }
  }

  /**
   * A `StaleTransitionError` means another driver already moved this transaction. That
   * is a normal outcome of a race, not a failure, so the job completes rather than
   * burning a retry attempt.
   */
  async onFailed(job: Job<DispatchJob>, error: Error): Promise<void> {
    if (error instanceof StaleTransitionError) {
      this.logger.debug(`tx ${job.data.txId}: lost a transition race; no-op`);
      return;
    }
  }
}
