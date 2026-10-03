/**
 * Scheduled housekeeping.
 *
 * None of this is optional tidying. Several sweeps close windows the request path
 * deliberately leaves open:
 *
 *  - `auth-timeout` collects transfers stranded when a request died between the
 *    compliance commit and the provider call (documented in transfers.service), and
 *    3DS challenges the user simply walked away from. Without it their ceiling holds
 *    would shrink the sender's allowance until the hold TTL.
 *  - `auth-expiry` expires card authorizations that were never used, with the J1R
 *    reversal that keeps the ledger honest.
 *  - `float-snapshot` is what feeds the treasury screen's "days of cover" figure.
 */
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject, Logger } from '@nestjs/common';
import type { Job } from 'bullmq';
import { TX_STATUS, toMinorUnits } from '@corridor/shared';
import { StaleTransitionError, newId } from '../../common';
import {
  MAINTENANCE_JOB,
  PrismaService,
  QUEUE,
  type MaintenanceJob,
} from '../../infrastructure';
import { APP_CONFIG, type AppConfig } from '../../config';
import { CeilingService, ComplianceService } from '../compliance';
import { BalanceService, PostingService, RoundingSweepService, j1rPayInVoid } from '../ledger';
import { PayOutRouter } from '../payment-out';
import { amountsOf } from '../transaction-engine/processors/amounts';
import { TransitionService } from '../transaction-engine/fsm/transition.service';

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1_000;

@Processor(QUEUE.MAINTENANCE, { concurrency: 1 })
export class MaintenanceProcessor extends WorkerHost {
  private readonly logger = new Logger(MaintenanceProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly transitions: TransitionService,
    private readonly posting: PostingService,
    private readonly compliance: ComplianceService,
    private readonly ceiling: CeilingService,
    private readonly balances: BalanceService,
    private readonly rounding: RoundingSweepService,
    private readonly router: PayOutRouter,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {
    super();
  }

  async process(job: Job<unknown, unknown, string>): Promise<void> {
    const name = job.name as MaintenanceJob;
    switch (name) {
      case MAINTENANCE_JOB.AUTH_TIMEOUT:
        return this.authTimeout();
      case MAINTENANCE_JOB.AUTH_EXPIRY:
        return this.authExpiry();
      case MAINTENANCE_JOB.IDEM_SWEEP:
        return this.idempotencySweep();
      case MAINTENANCE_JOB.HOLD_SWEEP:
        await this.ceiling.sweepExpired();
        return;
      case MAINTENANCE_JOB.FLOAT_SNAPSHOT:
        return this.floatSnapshot();
      case MAINTENANCE_JOB.FX_ROUNDING_SWEEP:
        await this.rounding.runSweep();
        return;
      case MAINTENANCE_JOB.SANCTIONS_LIST_REFRESH:
        return this.sanctionsRefresh();
      default:
        this.logger.warn(`unknown maintenance job ${String(job.name)}`);
    }
  }

  /**
   * Fails transfers that never got past the authorization step.
   *
   * Moves them to PAYIN_FAILED and releases the ceiling hold. A stranded transfer is not
   * a loss - nothing was authorized - but an unreleased hold is a real harm to the user.
   */
  private async authTimeout(): Promise<void> {
    const cutoff = new Date(Date.now() - this.config.engine.payInAuthTimeoutSeconds * 1_000);
    const stuck = await this.prisma.client.transaction.findMany({
      where: {
        status: { in: [TX_STATUS.COMPLIANCE_PENDING, TX_STATUS.AWAITING_PAYIN_AUTH] },
        statusChangedAt: { lt: cutoff },
        // A case waiting for a HUMAN is not stranded, it is queued. Failing it on a timer
        // would silently dismiss a potential sanctions match nobody has looked at yet.
        complianceStatus: { not: 'UNDER_REVIEW' },
      },
      select: { id: true },
      take: 200,
    });

    for (const { id } of stuck) {
      try {
        await this.prisma.serializable(async (tx) => {
          const current = await this.transitions.loadIfIn(
            id,
            [TX_STATUS.COMPLIANCE_PENDING, TX_STATUS.AWAITING_PAYIN_AUTH],
            tx,
          );
          if (!current) return;
          await this.compliance.releaseCeilingHold(id, tx);
          await this.transitions.apply(
            {
              txId: id,
              from: current.status,
              to: TX_STATUS.PAYIN_FAILED,
              fsmVersion: current.fsmVersion,
              driver: 'WORKER',
              reason: 'no card authorization within the allowed window',
              patch: {
                failureCode: 'AUTH_TIMEOUT',
                failureMessage: 'the payment was not authorized in time',
                completedAt: new Date(),
              },
            },
            tx,
          );
        });
      } catch (error) {
        if (error instanceof StaleTransitionError) continue;
        throw error;
      }
    }
    if (stuck.length > 0) this.logger.warn(`auth-timeout swept ${stuck.length} transfers`);
  }

  /**
   * Expires authorizations that were reserved but never used.
   *
   * Only PAYIN_RESERVED, i.e. before any payout was dispatched. A transfer already in the
   * payout phase with an expiring authorization is NOT expired here: that would void an
   * order the operator may be settling. It is reported instead, because the authorization
   * lapsing under an unresolved payout is the scenario that turns into an uncapturable
   * pay-in.
   */
  private async authExpiry(): Promise<void> {
    const now = new Date();
    const expired = await this.prisma.client.transaction.findMany({
      where: { status: TX_STATUS.PAYIN_RESERVED, payInAuthExpiresAt: { lt: now } },
      select: { id: true },
      take: 200,
    });

    for (const { id } of expired) {
      try {
        await this.prisma.serializable(async (tx) => {
          const current = await this.transitions.loadIfIn(id, [TX_STATUS.PAYIN_RESERVED], tx);
          if (!current) return;
          const reserveJournal = await this.posting.findJournalId(id, 'PAYIN_RESERVE', tx);
          if (reserveJournal) {
            await this.posting.post(j1rPayInVoid(amountsOf(current), id, reserveJournal), tx);
          }
          await this.compliance.releaseCeilingHold(id, tx);
          await this.transitions.apply(
            {
              txId: id,
              from: TX_STATUS.PAYIN_RESERVED,
              to: TX_STATUS.EXPIRED,
              fsmVersion: current.fsmVersion,
              driver: 'WORKER',
              reason: 'the card authorization expired before use',
              patch: { completedAt: now },
            },
            tx,
          );
        });
      } catch (error) {
        if (error instanceof StaleTransitionError) continue;
        throw error;
      }
    }

    const atRisk = await this.prisma.client.transaction.count({
      where: {
        status: {
          in: [
            TX_STATUS.PAYOUT_DISPATCHED,
            TX_STATUS.PAYOUT_UNKNOWN,
            TX_STATUS.RECONCILIATION_REQUIRED,
          ],
        },
        payInAuthExpiresAt: { lt: new Date(now.getTime() + 24 * 60 * 60 * 1_000) },
      },
    });
    if (atRisk > 0) {
      this.logger.error(
        `P1: ${atRisk} unresolved payouts hold card authorizations expiring within 24h; capture will become impossible`,
      );
    }
  }

  private async idempotencySweep(): Promise<void> {
    const { count } = await this.prisma.client.idempotencyRecord.deleteMany({
      where: { expiresAt: { lt: new Date() } },
    });
    if (count > 0) this.logger.debug(`idempotency sweep removed ${count} records`);
  }

  /**
   * Records the provider's float against the ledger's, with the 7-day burn rate.
   *
   * The delta between the two is the earliest signal of a reconciliation problem, and the
   * burn rate turns a raw balance into "days of cover", which is the figure treasury
   * actually acts on.
   */
  private async floatSnapshot(): Promise<void> {
    const kind = this.config.providers.payOut;
    const provider = this.router.byKind(kind);
    const [reported, ledgerXof] = await Promise.all([
      provider.getFloatBalance(),
      this.balances.floatBalanceXof(),
    ]);

    const since = new Date(Date.now() - SEVEN_DAYS_MS);
    const disbursed = await this.prisma.client.transaction.aggregate({
      _sum: { payoutXofUnits: true },
      where: { payOutDispatchedAt: { gte: since } },
    });
    const burnPerDay = (disbursed._sum.payoutXofUnits ?? 0n) / 7n;

    await this.prisma.client.floatSnapshot.create({
      data: {
        id: newId(),
        provider: kind,
        providerXofUnits: reported.xofUnits,
        ledgerXofUnits: ledgerXof,
        deltaXofUnits: reported.xofUnits - ledgerXof,
        burnRateXofUnitsPerDay: burnPerDay,
        asOf: reported.asOf,
      },
    });

    if (ledgerXof < this.config.engine.floatLowThresholdXof) {
      this.logger.error(
        `P1: float is low (${toMinorUnits(ledgerXof)} XOF, threshold ${toMinorUnits(this.config.engine.floatLowThresholdXof)})`,
      );
    }
  }

  /**
   * No sanctions source is chosen yet (progress-tracker.md Open Question 6), so there is
   * nothing to download. What this DOES do is report staleness, so an unrefreshed replica
   * is a visible alert rather than a silent fail-closed that blocks every transfer.
   */
  private async sanctionsRefresh(): Promise<void> {
    const newest = await this.prisma.client.sanctionsListEntry.aggregate({
      _max: { fetchedAt: true },
    });
    const at = newest._max.fetchedAt;
    if (!at) {
      this.logger.error('P1: the sanctions replica is EMPTY; every transfer will fail closed');
      return;
    }
    const ageHours = (Date.now() - at.getTime()) / 3_600_000;
    if (ageHours > this.config.compliance.sanctionsListMaxAgeHours) {
      this.logger.error(
        `P1: the sanctions replica is ${ageHours.toFixed(1)}h old (limit ${this.config.compliance.sanctionsListMaxAgeHours}h); transfers will fail closed`,
      );
    }
  }
}
