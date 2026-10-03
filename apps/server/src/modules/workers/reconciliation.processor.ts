/**
 * Resolution of indeterminate payouts.
 *
 * The sweep does not re-implement confirm/reject logic. It re-enqueues the SAME poll job
 * the normal path uses, so there is one place that decides "the operator says SUCCESS"
 * and posts J3. A second implementation of that decision is a second place to get the
 * ledger wrong.
 *
 * What the sweep adds is the clock. A transfer left in PAYOUT_UNKNOWN longer than the
 * escalation window moves to RECONCILIATION_REQUIRED, where a human owns it. It never
 * voids: an indeterminate payout may have been settled, and cancelling the authorization
 * on a guess is the failure this design exists to prevent.
 */
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject, Logger } from '@nestjs/common';
import type { Job } from 'bullmq';
import { TX_STATUS } from '@corridor/shared';
import { StaleTransitionError, newId } from '../../common';
import {
  PrismaService,
  QUEUE,
  QueueService,
  RECONCILIATION_JOB,
  type ReconciliationJob,
} from '../../infrastructure';
import { APP_CONFIG, type AppConfig } from '../../config';
import { TransitionService } from '../transaction-engine/fsm/transition.service';

/** Do not hammer the operator: skip anything polled in the last few minutes. */
const MIN_REPOLL_MS = 4 * 60 * 1_000;

@Processor(QUEUE.RECONCILIATION, { concurrency: 2 })
export class ReconciliationProcessor extends WorkerHost {
  private readonly logger = new Logger(ReconciliationProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly transitions: TransitionService,
    private readonly queues: QueueService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {
    super();
  }

  async process(job: Job<unknown, unknown, string>): Promise<void> {
    const name = job.name as ReconciliationJob;
    switch (name) {
      case RECONCILIATION_JOB.PAYOUT_UNKNOWN_SWEEP:
        return this.sweepUnknown();
      case RECONCILIATION_JOB.FULL_RECONCILIATION:
        return this.fullReconciliation();
      default:
        this.logger.warn(`unknown reconciliation job ${String(job.name)}`);
    }
  }

  private async sweepUnknown(): Promise<void> {
    const run = await this.prisma.client.reconciliationRun.create({
      data: { id: newId(), kind: 'PAYOUT_UNKNOWN_SWEEP', status: 'RUNNING' },
    });

    const now = Date.now();
    const candidates = await this.prisma.client.transaction.findMany({
      where: { status: TX_STATUS.PAYOUT_UNKNOWN },
      orderBy: { statusChangedAt: 'asc' },
      take: 500,
    });

    let polled = 0;
    let escalated = 0;
    const report: { txId: string; action: string }[] = [];

    for (const tx of candidates) {
      const ageMs = now - tx.statusChangedAt.getTime();

      if (ageMs > this.config.engine.payoutUnknownEscalationSeconds * 1_000) {
        // Past the window. Hand it to a human, with the authorization left standing.
        try {
          await this.prisma.serializable(async (db) => {
            const current = await this.transitions.loadIfIn(tx.id, [TX_STATUS.PAYOUT_UNKNOWN], db);
            if (!current) return;
            await this.transitions.apply(
              {
                txId: tx.id,
                from: TX_STATUS.PAYOUT_UNKNOWN,
                to: TX_STATUS.RECONCILIATION_REQUIRED,
                fsmVersion: current.fsmVersion,
                driver: 'WORKER',
                reason: 'unresolved past the escalation window; authorization left standing',
              },
              db,
            );
          });
          escalated += 1;
          report.push({ txId: tx.id, action: 'escalated' });
        } catch (error) {
          if (!(error instanceof StaleTransitionError)) throw error;
        }
        continue;
      }

      const lastPolled = tx.lastProviderPolledAt?.getTime() ?? 0;
      if (now - lastPolled < MIN_REPOLL_MS) continue;

      // A fresh jobId per sweep: BullMQ refuses to re-add an id it has seen, even a
      // completed one, so the usual deterministic id would make every sweep after the
      // first a silent no-op.
      await this.queues.replay(
        QUEUE.PAYOUT_POLL,
        'poll',
        { txId: tx.id, attempt: 1 },
        `payout-poll:${tx.id}`,
        `sweep-${Math.floor(now / MIN_REPOLL_MS)}`,
      );
      polled += 1;
      report.push({ txId: tx.id, action: 'repolled' });
    }

    await this.prisma.client.reconciliationRun.update({
      where: { id: run.id },
      data: {
        status: 'COMPLETED',
        finishedAt: new Date(),
        scanned: candidates.length,
        resolved: polled,
        discrepancies: escalated,
        report,
      },
    });
    if (escalated > 0) this.logger.error(`P1: ${escalated} payouts escalated to reconciliation`);
  }

  /**
   * The nightly ledger-versus-transactions check.
   *
   * Verifies that every COMPLETED transfer carries the journals the engine promises. A
   * missing journal means money moved without being booked, which is a discrepancy to
   * surface rather than to repair silently: auto-correcting the books is exactly what an
   * append-only ledger exists to forbid.
   */
  private async fullReconciliation(): Promise<void> {
    const run = await this.prisma.client.reconciliationRun.create({
      data: { id: newId(), kind: 'LEDGER_VS_PROVIDER', status: 'RUNNING' },
    });

    const since = new Date(Date.now() - 48 * 60 * 60 * 1_000);
    const completed = await this.prisma.client.transaction.findMany({
      where: { status: TX_STATUS.COMPLETED, completedAt: { gte: since } },
      select: { id: true },
      take: 5_000,
    });

    const required = ['PAYIN_RESERVE', 'PAYOUT_DISPATCH', 'PAYOUT_CONFIRM', 'PAYIN_CAPTURE'] as const;
    const discrepancies: { txId: string; missing: string[] }[] = [];

    for (const { id } of completed) {
      const journals = await this.prisma.client.ledgerTransaction.findMany({
        where: { txId: id },
        select: { kind: true },
      });
      const have = new Set(journals.map((j) => j.kind));
      const missing = required.filter((kind) => !have.has(kind));
      if (missing.length > 0) discrepancies.push({ txId: id, missing: [...missing] });
    }

    await this.prisma.client.reconciliationRun.update({
      where: { id: run.id },
      data: {
        // COMPLETED even with discrepancies: the RUN succeeded, and `discrepancies` is
        // the finding. FAILED is reserved for a run that could not finish.
        status: 'COMPLETED',
        finishedAt: new Date(),
        scanned: completed.length,
        discrepancies: discrepancies.length,
        report: discrepancies,
      },
    });
    if (discrepancies.length > 0) {
      this.logger.error(
        `P1: ${discrepancies.length} completed transfers are missing ledger journals`,
      );
    }
  }
}
