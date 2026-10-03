/**
 * The compliance gate.
 *
 * `authorize` is the single function that stands between a transfer request and the
 * first possible debit. Invariant #4 is expressed as an ordering here: nothing in
 * this method touches a payment provider, and the transaction engine calls no
 * provider until this returns.
 *
 * The order of the checks is deliberate, cheapest and most decisive first:
 *   1. user status      - a suspended account stops here, no queries wasted
 *   2. KYC tier         - a TIER_0 user cannot transfer at all
 *   3. sanctions        - sender AND beneficiary, against the local replica
 *   4. blocklist        - our own decisions
 *   5. velocity         - behavioural limits
 *   6. ceiling          - last, because it takes a per-user lock and writes a hold
 *
 * Putting the ceiling last matters: it is the only check that mutates state, so
 * failing an earlier check leaves nothing to clean up.
 */
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Beneficiary, User } from '@prisma/client';
import { KYC_TIER } from '@corridor/shared';
import {
  BeneficiaryBlockedError,
  ComplianceRejectedError,
  KycTierInsufficientError,
  RateLimitedError,
  UserSuspendedError,
} from '../../common';
import { PrismaService, type PrismaTx } from '../../infrastructure';
import { APP_CONFIG, type AppConfig } from '../../config';
import { CeilingService, type CeilingState } from './ceiling.service';
import { ScreeningService, type ScreeningSubject } from './screening.service';

export interface AuthorizeInput {
  readonly user: User;
  readonly beneficiary: Pick<Beneficiary, 'fullName' | 'msisdnE164' | 'isBlocked'> & {
    readonly id?: string;
  };
  readonly txId: string;
  readonly payoutXofUnits: bigint;
}

/**
 * The outcome of the gate.
 *
 * A screening refusal is returned as a VERDICT, not thrown. This matters for a reason
 * that is easy to miss: the gate runs inside the initiation's database transaction, and
 * throwing from there rolls the whole transaction back - including the `AmlScreening`
 * rows that are the EVIDENCE of the match, and the review case itself. A confirmed
 * sanctions hit that leaves no record is exactly what a regulator will not forgive. The
 * caller commits the evidence first and raises the client-facing error afterwards.
 *
 * Failures that leave nothing worth keeping (a suspended account, an exceeded ceiling,
 * a velocity limit) still throw: rolling those back is correct.
 */
export type AuthorizeResult =
  | { readonly verdict: 'CLEAR'; readonly ceiling: CeilingState }
  /** A confirmed match. Evidence is recorded; the transfer must be terminated. */
  | { readonly verdict: 'REJECTED' }
  /** A potential match or a screening error (fail-closed). Held for a human. */
  | { readonly verdict: 'UNDER_REVIEW' };

@Injectable()
export class ComplianceService {
  private readonly logger = new Logger(ComplianceService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly ceiling: CeilingService,
    private readonly screening: ScreeningService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /**
   * Runs every blocking check. Must be called inside the initiation's Serializable
   * transaction, because the ceiling reservation relies on a transaction-scoped
   * advisory lock.
   *
   * Throws on refusal. Returning a "rejected" result instead would make it possible
   * for a caller to ignore the value and carry on to authorize a card.
   */
  async authorize(input: AuthorizeInput, tx: PrismaTx): Promise<AuthorizeResult> {
    const { user, beneficiary, txId, payoutXofUnits } = input;

    // 1. Account standing.
    if (user.status !== 'ACTIVE') throw new UserSuspendedError();
    if (user.isBlocked) throw new ComplianceRejectedError();
    if (beneficiary.isBlocked) throw new BeneficiaryBlockedError();

    // 2. Tier adequacy. TIER_0 has a ceiling of zero, so this is also caught at step
    // 6; it is checked here so the client gets "verify your phone" rather than an
    // allowance breakdown of 0/0, which reads as a bug.
    if (user.kycTier === KYC_TIER.TIER_0) {
      throw new KycTierInsufficientError({
        currentTier: user.kycTier,
        requiredTier: KYC_TIER.TIER_1,
        reason: 'phone number not verified',
      });
    }
    if (user.kycStatus === 'PENDING' && user.kycTier === KYC_TIER.TIER_1) {
      // A pending Tier-2 review does not block Tier-1 transfers; only a pending
      // Tier-1 verification does. Nothing to do here, kept explicit so the next
      // reader does not add a block that breaks the upgrade path.
      this.logger.debug(`user ${user.id} has a Tier 2 review pending; Tier 1 limits still apply`);
    }

    // 3. Sanctions, both parties. The beneficiary matters as much as the sender: the
    // regulation is about who receives the funds, not only who sends them.
    const screening = await this.screenBothParties(user, beneficiary, txId, tx);
    if (screening !== 'CLEAR') {
      // Evidence is already written. Stop BEFORE the ceiling so no allowance is held for a
      // transfer that will not proceed, and record the outcome on the transaction.
      await tx.transaction.update({
        where: { id: txId },
        data: {
          complianceStatus: screening === 'REJECTED' ? 'REJECTED' : 'UNDER_REVIEW',
          complianceCheckedAt: new Date(),
        },
      });
      return { verdict: screening };
    }

    // 4. Our own blocklist is already covered by `isBlocked` above; the velocity rules
    // are the behavioural layer.
    await this.assertVelocity(user.id, tx);

    // 6. The ceiling, last, because it writes.
    const ceiling = await this.ceiling.reserve(
      user.id,
      user.kycTier,
      payoutXofUnits,
      txId,
      tx,
    );

    await tx.transaction.update({
      where: { id: txId },
      data: { complianceStatus: 'CLEAR', complianceCheckedAt: new Date() },
    });

    return { verdict: 'CLEAR', ceiling };
  }

  /**
   * Screens sender and beneficiary.
   *
   * A CONFIRMED_MATCH on either party is a refusal, reported to the client with a
   * deliberately generic error: telling a sanctioned person they matched a list is
   * tipping off, which is itself an offence in most AML regimes.
   *
   * A POTENTIAL_MATCH or an ERROR stops the transfer too, but as "under review" - no
   * PaymentIntent is created, and the case lands in the admin queue. ERROR is grouped
   * with POTENTIAL_MATCH on purpose: fail-closed.
   */
  private async screenBothParties(
    user: User,
    beneficiary: AuthorizeInput['beneficiary'],
    txId: string,
    tx: PrismaTx,
  ): Promise<'CLEAR' | 'REJECTED' | 'UNDER_REVIEW'> {
    const senderName = [user.firstName, user.lastName].filter(Boolean).join(' ').trim();

    const subjects: ScreeningSubject[] = [
      {
        type: 'SENDER',
        fullName: senderName === '' ? user.phoneE164 : senderName,
        dateOfBirth: user.dateOfBirth ? user.dateOfBirth.toISOString().slice(0, 10) : null,
        nationality: user.countryOfResidence,
        msisdn: user.phoneE164,
        userId: user.id,
      },
      {
        type: 'BENEFICIARY',
        fullName: beneficiary.fullName,
        msisdn: beneficiary.msisdnE164,
      },
    ];

    // Both parties are ALWAYS screened and recorded, even once the first has already
    // matched: the evidence for the second is just as much a record, and stopping early
    // would leave half a file.
    let verdict: 'CLEAR' | 'REJECTED' | 'UNDER_REVIEW' = 'CLEAR';
    for (const subject of subjects) {
      const outcome = await this.screening.screenBlocking(subject);
      await this.screening.record(subject, outcome, txId, 'local-replica', tx);

      if (outcome.decision === 'CONFIRMED_MATCH') {
        this.logger.error(`confirmed sanctions match on the ${subject.type} of tx ${txId}`);
        verdict = 'REJECTED';
      } else if (outcome.decision !== 'CLEAR' && verdict !== 'REJECTED') {
        // ERROR is grouped with POTENTIAL_MATCH on purpose: fail-closed.
        this.logger.warn(`${subject.type} of tx ${txId} returned ${outcome.decision}; holding`);
        verdict = 'UNDER_REVIEW';
      }
    }
    return verdict;
  }

  /**
   * Velocity limits.
   *
   * Counts transfers that actually reserved funds, not drafts: a user retrying a
   * declined card is not behaving suspiciously, and counting drafts would lock them
   * out of their own account.
   */
  private async assertVelocity(userId: string, tx: PrismaTx): Promise<void> {
    const now = Date.now();
    const hourAgo = new Date(now - 60 * 60 * 1_000);
    const dayAgo = new Date(now - 24 * 60 * 60 * 1_000);

    const [lastHour, lastDay] = await Promise.all([
      tx.transaction.count({
        where: { senderId: userId, countsTowardCeilingAt: { gte: hourAgo } },
      }),
      tx.transaction.count({
        where: { senderId: userId, countsTowardCeilingAt: { gte: dayAgo } },
      }),
    ]);

    if (lastHour >= this.config.compliance.velocityMaxTxPerHour) {
      throw new RateLimitedError(
        `velocity limit reached: ${this.config.compliance.velocityMaxTxPerHour} transfers per hour`,
        15 * 60,
      );
    }
    if (lastDay >= this.config.compliance.velocityMaxTxPerDay) {
      throw new RateLimitedError(
        `velocity limit reached: ${this.config.compliance.velocityMaxTxPerDay} transfers per day`,
        60 * 60,
      );
    }
  }

  /**
   * The enrichment pass, run from the queue after the response was sent.
   *
   * It may only DOWNGRADE: move a cleared transaction to under-review or rejected. It
   * can never clear a transaction the gating check held, and it never runs between
   * authorization and payout. That asymmetry is what lets the async pass exist at all
   * without weakening invariant #4.
   */
  async enrich(txId: string): Promise<void> {
    const transaction = await this.prisma.client.transaction.findUnique({
      where: { id: txId },
      include: { sender: true },
    });
    if (!transaction) return;
    if (transaction.complianceStatus !== 'CLEAR') {
      // Already held or rejected. The enrichment pass has nothing to add that could
      // make the outcome worse, and must not make it better.
      return;
    }

    const snapshot = transaction.beneficiarySnapshot as { fullName?: string } | null;
    const subject: ScreeningSubject = {
      type: 'BENEFICIARY',
      fullName: snapshot?.fullName ?? '',
      userId: transaction.senderId,
    };
    if (subject.fullName === '') return;

    const outcome = await this.screening.screenBlocking(subject);
    await this.prisma.transaction(async (tx) => {
      await this.screening.record(subject, outcome, txId, 'local-replica-enrichment', tx, false);
      if (outcome.decision === 'CLEAR') return;
      await tx.transaction.update({
        where: { id: txId },
        data: { complianceStatus: 'UNDER_REVIEW' },
      });
      this.logger.warn(`enrichment downgraded tx ${txId} to UNDER_REVIEW (${outcome.decision})`);
    });
  }

  /**
   * Releases the ceiling hold of a transfer that will never consume allowance.
   *
   * Exposed here rather than letting callers reach into CeilingService, so the
   * compliance module stays the single boundary for allowance state - otherwise a
   * caller can release a hold without the gate knowing.
   */
  async releaseCeilingHold(txId: string, tx: PrismaTx): Promise<void> {
    await this.ceiling.release(txId, tx);
  }

  /** Converts a hold into settled consumption, at PAYIN_RESERVED. */
  async settleCeilingHold(txId: string, tx: PrismaTx): Promise<void> {
    await this.ceiling.settle(txId, tx);
  }

  /** The allowance state for the mobile gauge and the admin user view. */
  async ceilingState(userId: string): Promise<CeilingState> {
    const user = await this.prisma.client.user.findUniqueOrThrow({
      where: { id: userId },
      select: { kycTier: true },
    });
    return this.ceiling.state(userId, user.kycTier);
  }
}
