/**
 * The BCEAO allowance ceiling.
 *
 * Two things make this harder than a SUM:
 *
 *  1. Concurrency. Two parallel transfers of 199 000 XOF each would both read a
 *     settled total of 0 and both pass. The fix is a per-user advisory lock plus
 *     `ComplianceHold` rows representing in-flight consumption, so the second request
 *     sees the first one's claim even though it has not settled yet.
 *  2. What counts. A transfer consumes allowance from the moment it reserves funds,
 *     not from when it was created, and an indeterminate payout must be counted as
 *     spent until proven otherwise. Counting optimistically is how a user ends up
 *     over the regulatory cap.
 */
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { KycTier } from '@prisma/client';
import {
  CEILING_COUNTING_STATUSES,
  TX_STATUS_VALUES,
  type CeilingExceededDetails,
  type TxStatus,
} from '@corridor/shared';
import { CeilingExceededError, newId } from '../../common';
import { PrismaService, type PrismaTx } from '../../infrastructure';
import { APP_CONFIG, type AppConfig } from '../../config';
import { CeilingWindowService, type CeilingWindow } from './ceiling-window.strategy';

export interface CeilingState {
  readonly limitXofUnits: bigint;
  readonly settledXofUnits: bigint;
  readonly heldXofUnits: bigint;
  readonly usedXofUnits: bigint;
  readonly remainingXofUnits: bigint;
  readonly window: CeilingWindow;
  readonly tier: KycTier;
}

/** Statuses that consume allowance, as a SQL-ready list. */
const COUNTING: readonly TxStatus[] = TX_STATUS_VALUES.filter((s) =>
  CEILING_COUNTING_STATUSES.has(s),
);

@Injectable()
export class CeilingService {
  private readonly logger = new Logger(CeilingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly windows: CeilingWindowService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /** The allowance for a tier. TIER_0 is 0: an unverified phone cannot transfer. */
  limitFor(tier: KycTier): bigint {
    switch (tier) {
      case 'TIER_0':
        return 0n;
      case 'TIER_1':
        return this.config.compliance.tier1CeilingXof;
      case 'TIER_2':
        return this.config.compliance.tier2CeilingXof;
    }
  }

  /**
   * Reads the current allowance state without taking a lock.
   *
   * For the mobile gauge and the admin view only. An authorization decision uses
   * `reserve` below, which locks - a read-then-decide would reintroduce the race this
   * service exists to close.
   */
  async state(userId: string, tier: KycTier, now: Date = new Date()): Promise<CeilingState> {
    const window = this.windows.current(now);
    const [settled, held] = await Promise.all([
      this.settledSum(userId, window, this.prisma.client),
      this.heldSum(userId, now, this.prisma.client),
    ]);
    return this.compose(tier, window, settled, held);
  }

  /**
   * Authorizes `xofUnits` against the ceiling and records a hold, atomically.
   *
   * MUST be called inside a Serializable transaction. It takes
   * `pg_advisory_xact_lock` keyed on the user, which serialises concurrent transfer
   * initiations by the same sender for the remainder of that transaction. The lock is
   * transaction-scoped, so it is released on commit or rollback with no cleanup path
   * to forget.
   *
   * Throws `CeilingExceededError` carrying the breakdown the mobile app needs to
   * launch the Tier 2 KYC flow (success criterion #4).
   */
  async reserve(
    userId: string,
    tier: KycTier,
    xofUnits: bigint,
    txId: string,
    tx: PrismaTx,
    now: Date = new Date(),
  ): Promise<CeilingState> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`ceiling:${userId}`}, 0))`;

    const window = this.windows.current(now);
    const settled = await this.settledSum(userId, window, tx);
    const held = await this.heldSum(userId, now, tx);
    const state = this.compose(tier, window, settled, held);

    if (state.usedXofUnits + xofUnits > state.limitXofUnits) {
      const details: CeilingExceededDetails = {
        limitXofUnits: state.limitXofUnits.toString(),
        usedXofUnits: state.usedXofUnits.toString(),
        remainingXofUnits: state.remainingXofUnits.toString(),
        requestedXofUnits: xofUnits.toString(),
        windowStart: window.start.toISOString(),
        windowEnd: window.end.toISOString(),
        window: window.kind,
        currentTier: tier,
        // TIER_2 is the only step up that exists, so it is the answer for TIER_0 and
        // TIER_1 alike. A TIER_2 user already over the cap has no self-service remedy;
        // `remainingXofUnits` of 0 is what tells the client not to offer an upgrade.
        requiredTier: 'TIER_2',
      };
      this.logger.warn(
        `ceiling refused for user ${userId}: used ${state.usedXofUnits.toString()} + requested ${xofUnits.toString()} > limit ${state.limitXofUnits.toString()}`,
      );
      throw new CeilingExceededError(details);
    }

    await tx.complianceHold.create({
      data: {
        id: newId(),
        userId,
        txId,
        xofUnits,
        status: 'ACTIVE',
        window: window.kind,
        windowStart: window.start,
        windowEnd: window.end,
        expiresAt: new Date(now.getTime() + this.config.compliance.holdTtlSeconds * 1_000),
      },
    });

    // Refreshed in the same transaction, purely as a read cache for the mobile gauge.
    // `cumulRecomputedAt` is what makes a stale cache detectable instead of invisible.
    await tx.user.update({
      where: { id: userId },
      data: {
        cumulXofUnits: state.usedXofUnits + xofUnits,
        cumulRecomputedAt: now,
      },
    });

    return state;
  }

  /**
   * Converts a hold into settled consumption. Called when the transfer reaches
   * PAYIN_RESERVED, which is the moment allowance is genuinely spent.
   *
   * The row is kept rather than deleted: an auditor asking "why was this user blocked
   * on 3 February?" needs the holds, not just the transactions.
   */
  async settle(txId: string, tx: PrismaTx): Promise<void> {
    await tx.complianceHold.updateMany({
      where: { txId, status: 'ACTIVE' },
      data: { status: 'SETTLED', settledAt: new Date() },
    });
  }

  /**
   * Releases a hold because the transfer will never consume allowance.
   *
   * Called on PAYIN_FAILED, COMPLIANCE_REJECTED, REVERSED, REFUNDED and EXPIRED. A
   * forgotten release would quietly shrink a user's allowance for the rest of the
   * window, which is why the maintenance sweep also exists as a backstop.
   */
  async release(txId: string, tx: PrismaTx): Promise<void> {
    await tx.complianceHold.updateMany({
      where: { txId, status: 'ACTIVE' },
      data: { status: 'RELEASED', releasedAt: new Date() },
    });
  }

  /** Backstop for holds whose transfer died without releasing them. */
  async sweepExpired(now: Date = new Date()): Promise<number> {
    const { count } = await this.prisma.client.complianceHold.updateMany({
      where: { status: 'ACTIVE', expiresAt: { lt: now } },
      data: { status: 'EXPIRED', releasedAt: now },
    });
    if (count > 0) this.logger.warn(`swept ${count} expired compliance holds`);
    return count;
  }

  /**
   * The authoritative settled sum.
   *
   * Filters on `countsTowardCeilingAt`, not `createdAt`: a transfer that never
   * reserved funds never consumed allowance, however long ago it was drafted.
   */
  private async settledSum(
    userId: string,
    window: CeilingWindow,
    db: PrismaTx | PrismaService['client'],
  ): Promise<bigint> {
    const result = await db.transaction.aggregate({
      _sum: { payoutXofUnits: true },
      where: {
        senderId: userId,
        countsTowardCeilingAt: { gte: window.start, lt: window.end },
        status: { in: COUNTING as TxStatus[] },
      },
    });
    return result._sum.payoutXofUnits ?? 0n;
  }

  /** In-flight claims by this user that have not settled or expired. */
  private async heldSum(
    userId: string,
    now: Date,
    db: PrismaTx | PrismaService['client'],
  ): Promise<bigint> {
    const result = await db.complianceHold.aggregate({
      _sum: { xofUnits: true },
      where: { userId, status: 'ACTIVE', expiresAt: { gt: now } },
    });
    return result._sum.xofUnits ?? 0n;
  }

  private compose(
    tier: KycTier,
    window: CeilingWindow,
    settled: bigint,
    held: bigint,
  ): CeilingState {
    const limitXofUnits = this.limitFor(tier);
    const usedXofUnits = settled + held;
    const remaining = limitXofUnits - usedXofUnits;
    return {
      limitXofUnits,
      settledXofUnits: settled,
      heldXofUnits: held,
      usedXofUnits,
      // Clamped at zero: a negative "remaining" is confusing in a UI gauge and can
      // only arise from a manual adjustment or a tier downgrade.
      remainingXofUnits: remaining > 0n ? remaining : 0n,
      window,
      tier,
    };
  }

  /** Exposed for the integration test that asserts the SQL filter list is correct. */
  static get countingStatuses(): readonly TxStatus[] {
    return COUNTING;
  }
}
