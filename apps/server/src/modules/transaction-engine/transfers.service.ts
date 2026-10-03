/**
 * Transfer initiation.
 *
 * This is where invariant #2 and invariant #4 are both enforced, and the ORDER of the
 * steps is the enforcement:
 *
 *   1. redeem the quote            (amounts come from the server, never the client)
 *   2. resolve the beneficiary     (and snapshot it, for the regulatory record)
 *   3. create the DRAFT row        (claims the per-sender idempotency key in the DB)
 *   4. reserve float               (we do not authorize a card we cannot fund)
 *   5. compliance gate             (screening + ceiling, all blocking)
 *   6. authorize the pay-in        <-- the first moment money can move
 *
 * Nothing before step 6 touches a payment provider. Step 5 cannot be skipped to reach
 * step 6 because they are sequential statements in one function, inside one
 * Serializable transaction - and the provider call is deliberately OUTSIDE that
 * transaction, because holding a database transaction open across a network call to
 * Stripe is how connection pools die under load.
 *
 * The split creates one window worth naming: if the process dies between the commit of
 * steps 1-5 and the authorize of step 6, the transaction stays DRAFT with a live
 * ceiling hold. The auth-timeout sweep collects those, which is why that sweep is not
 * optional housekeeping.
 */
import { Inject, Injectable, Logger } from '@nestjs/common';
import type {
  Beneficiary,
  PayoutCountry,
  PayoutOperator,
  Transaction,
  User,
} from '@prisma/client';
import {
  isValidMsisdnForCountry,
  toMinorUnits,
  TX_STATUS,
  type CreateTransferRequest,
  type CreateTransferResponse,
  type PayInAction,
  type Transfer as TransferDto,
  type TransferReceipt,
} from '@corridor/shared';
import {
  ComplianceRejectedError,
  ComplianceUnderReviewError,
  InsufficientFloatError,
  InvalidMsisdnError,
  NotFoundError,
  ParityService,
  PayInDeclinedError,
  newId,
} from '../../common';
import { PrismaService, QueueService, type PrismaTx } from '../../infrastructure';
import { ComplianceService } from '../compliance';
import { BalanceService, RoundingSweepService } from '../ledger';
import { QuotesService } from '../quotes';
import { PAY_IN_PROVIDER, type PayInProvider } from '../payment-in';
import { APP_CONFIG, type AppConfig } from '../../config';
import { TransitionService } from './fsm/transition.service';

/** A beneficiary resolved for this transfer, plus whether it was newly created. */
interface ResolvedBeneficiary {
  readonly record: Beneficiary | null;
  readonly snapshot: {
    fullName: string;
    msisdnE164: string;
    operator: PayoutOperator;
    country: PayoutCountry;
  };
}

@Injectable()
export class TransfersService {
  private readonly logger = new Logger(TransfersService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly quotes: QuotesService,
    private readonly compliance: ComplianceService,
    private readonly transitions: TransitionService,
    private readonly balances: BalanceService,
    private readonly rounding: RoundingSweepService,
    private readonly queues: QueueService,
    private readonly parity: ParityService,
    @Inject(PAY_IN_PROVIDER) private readonly payIn: PayInProvider,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /**
   * Creates a transfer and authorizes the pay-in.
   *
   * `idempotencyKey` comes from the request header and is also written to the
   * transaction row, where `@@unique([senderId, idempotencyKey])` makes a replay
   * impossible at the storage layer even if the Redis-backed idempotency cache was
   * flushed. Defence in depth is the correct posture for a "zero double-debit" goal.
   */
  async create(
    userId: string,
    body: CreateTransferRequest,
    idempotencyKey: string,
  ): Promise<CreateTransferResponse> {
    // Steps 1-5, atomically. The ceiling's advisory lock lives for this transaction.
    const prepared = await this.prisma.serializable(async (tx) => {
      const user = await tx.user.findUniqueOrThrow({ where: { id: userId } });
      const quote = await this.quotes.loadForConsumption(body.quoteId, userId, tx);
      const beneficiary = await this.resolveBeneficiary(user, body, quote.country, tx);

      const transaction = await tx.transaction.create({
        data: {
          id: newId(),
          reference: this.newReference(),
          senderId: userId,
          beneficiaryId: beneficiary.record?.id ?? null,
          quoteId: quote.id,
          status: TX_STATUS.DRAFT,
          idempotencyKey,
          beneficiarySnapshot: beneficiary.snapshot,
          grossEurCents: quote.grossEurCents,
          feeEurCents: quote.feeEurCents,
          principalEurCents: quote.principalEurCents,
          payoutXofUnits: quote.payoutXofUnits,
          parityNum: quote.parityNum,
          parityDen: quote.parityDen,
          payInProvider: this.config.providers.payIn,
        },
      });

      await this.quotes.markConsumed(quote.id, transaction.id, tx);

      // The residual is accrued now, with the transfer, so a conversion can never
      // exist without the dropped sub-franc being accounted for.
      await this.rounding.accrue(
        { numerator: quote.residualNum, denominator: quote.residualDen },
        transaction.id,
        tx,
      );

      const draft = await this.transitions.apply(
        {
          txId: transaction.id,
          from: TX_STATUS.DRAFT,
          to: TX_STATUS.COMPLIANCE_PENDING,
          fsmVersion: transaction.fsmVersion,
          driver: 'HTTP',
          reason: 'compliance gate entered',
        },
        tx,
      );

      // Step 4. The 2PC authorizes the card before the payout is attempted, which
      // means without this check we could authorize a customer for a disbursement our
      // float cannot cover (progress-tracker.md Open Question 11).
      await this.assertFloatCovers(quote.payoutXofUnits);

      // Step 5. The gate returns a VERDICT for screening outcomes rather than throwing,
      // because throwing here would roll back the transaction - and with it the
      // `AmlScreening` evidence and the review case. Failures with nothing worth keeping
      // (suspended account, ceiling, velocity) still throw and still roll back, which is
      // correct for them.
      const verdict = await this.compliance.authorize(
        {
          user,
          beneficiary: {
            fullName: beneficiary.snapshot.fullName,
            msisdnE164: beneficiary.snapshot.msisdnE164,
            isBlocked: beneficiary.record?.isBlocked ?? false,
            ...(beneficiary.record?.id ? { id: beneficiary.record.id } : {}),
          },
          txId: transaction.id,
          payoutXofUnits: quote.payoutXofUnits,
        },
        tx,
      );

      if (verdict.verdict === 'REJECTED') {
        await this.transitions.apply(
          {
            txId: transaction.id,
            from: TX_STATUS.COMPLIANCE_PENDING,
            to: TX_STATUS.COMPLIANCE_REJECTED,
            fsmVersion: draft.fsmVersion,
            driver: 'HTTP',
            reason: 'screening produced a confirmed match',
            patch: {
              failureCode: 'COMPLIANCE_REJECTED',
              failureMessage: 'rejected by compliance',
              completedAt: new Date(),
            },
          },
          tx,
        );
        return { refusal: new ComplianceRejectedError() };
      }
      if (verdict.verdict === 'UNDER_REVIEW') {
        // Stays COMPLIANCE_PENDING. No payment intent exists, so there is nothing to
        // unwind; the case waits in the admin review queue.
        return { refusal: new ComplianceUnderReviewError() };
      }

      return {
        refusal: null,
        transaction: draft,
        user,
        msisdn: beneficiary.snapshot.msisdnE164,
      };
    });

    // The evidence is committed. Only now is the refusal raised to the client.
    if (prepared.refusal !== null) throw prepared.refusal;

    // Step 6, outside the transaction. See the file header on why.
    return this.authorizePayIn(prepared.transaction, prepared.msisdn, idempotencyKey);
  }

  /**
   * Calls the pay-in provider and records the outcome.
   *
   * A decline is a terminal business outcome, not an exception to retry: the compliance
   * hold is released and the transaction ends in PAYIN_FAILED. Leaving it in
   * COMPLIANCE_PENDING would quietly consume the sender's allowance until the sweep
   * caught it.
   */
  private async authorizePayIn(
    transaction: Transaction,
    msisdn: string,
    idempotencyKey: string,
  ): Promise<CreateTransferResponse> {
    const result = await this.payIn.authorize({
      txId: transaction.id,
      idempotencyKey,
      amountEurCents: transaction.grossEurCents,
      senderUserId: transaction.senderId,
      metadata: {
        txId: transaction.id,
        reference: transaction.reference,
        // The stub picks its scenario from the MSISDN suffix. Passed explicitly rather
        // than re-derived inside the adapter, so the decision is visible here.
        stubScenario: msisdn.slice(-2),
      },
    });

    if (result.kind === 'DECLINED') {
      await this.prisma.serializable(async (tx) => {
        await this.transitions.apply(
          {
            txId: transaction.id,
            from: TX_STATUS.COMPLIANCE_PENDING,
            to: TX_STATUS.PAYIN_FAILED,
            fsmVersion: transaction.fsmVersion,
            driver: 'HTTP',
            reason: `pay-in declined: ${result.code}`,
            patch: {
              failureCode: result.code,
              failureMessage: result.message,
              ...(result.intentRef ? { payInIntentRef: result.intentRef } : {}),
            },
          },
          tx,
        );
        // The transfer will never consume allowance, so the hold goes back.
        await this.compliance.releaseCeilingHold(transaction.id, tx);
      });
      throw new PayInDeclinedError(result.code, result.message);
    }

    const updated = await this.prisma.serializable(async (tx) =>
      this.transitions.apply(
        {
          txId: transaction.id,
          from: TX_STATUS.COMPLIANCE_PENDING,
          to: TX_STATUS.AWAITING_PAYIN_AUTH,
          fsmVersion: transaction.fsmVersion,
          driver: 'HTTP',
          reason: 'payment intent created',
          patch: {
            payInIntentRef: result.intentRef,
            ...(result.kind === 'RESERVED' ? { payInAuthExpiresAt: result.authExpiresAt } : {}),
          },
        },
        tx,
      ),
    );

    // A provider that authorized synchronously still goes through the webhook path for
    // PAYIN_RESERVED, so there is exactly ONE code path that opens the payout phase.
    // Two paths into phase 2 would be two places to get invariant #2 wrong.
    if (result.kind === 'RESERVED') {
      await this.queues.enqueueSynchronousAuthorization(transaction.id, result.intentRef);
    }

    return {
      transfer: this.toDto(updated),
      nextAction: this.nextActionFor(result),
    };
  }

  private nextActionFor(
    result: Extract<
      Awaited<ReturnType<PayInProvider['authorize']>>,
      { kind: 'RESERVED' | 'REQUIRES_ACTION' }
    >,
  ): PayInAction {
    if (result.kind === 'REQUIRES_ACTION') {
      const config = this.payIn.clientConfig();
      return config.provider === 'STUB'
        ? { kind: 'STUB_CONFIRM', confirmToken: result.intentRef }
        : {
            kind: 'CONFIRM_PAYMENT',
            provider: 'STRIPE',
            clientSecret: result.clientSecret,
            publishableKey: config.publishableKey,
          };
    }
    return { kind: 'NONE' };
  }

  /**
   * Pre-flight float check.
   *
   * Compares the requested payout against the LEDGER float balance, not the provider's
   * reported one: the ledger already reflects every dispatched-but-unconfirmed order
   * (journal J2 debits the float at dispatch), so it is the figure that accounts for
   * money already committed.
   */
  private async assertFloatCovers(payoutXofUnits: bigint): Promise<void> {
    const available = await this.balances.floatBalanceXof();
    if (available < payoutXofUnits) {
      this.logger.error(
        `float shortfall: ${available.toString()} XOF available, ${payoutXofUnits.toString()} requested`,
      );
      throw new InsufficientFloatError();
    }
  }

  /** Resolves an existing beneficiary or creates one, and builds the audit snapshot. */
  private async resolveBeneficiary(
    user: User,
    body: CreateTransferRequest,
    quoteCountry: PayoutCountry,
    tx: PrismaTx,
  ): Promise<ResolvedBeneficiary> {
    if (body.beneficiaryId) {
      const record = await tx.beneficiary.findUnique({ where: { id: body.beneficiaryId } });
      // Ownership checked before existence is revealed: a 404 either way, so an
      // attacker cannot probe for other users' beneficiary ids.
      if (!record || record.ownerId !== user.id) {
        throw new NotFoundError('beneficiary', body.beneficiaryId);
      }
      return { record, snapshot: TransfersService.snapshotOf(record) };
    }

    const incoming = body.newBeneficiary;
    if (!incoming) throw new NotFoundError('beneficiary');

    if (incoming.country !== quoteCountry) {
      throw new InvalidMsisdnError(incoming.msisdnE164, incoming.country);
    }
    if (!isValidMsisdnForCountry(incoming.msisdnE164, incoming.country)) {
      throw new InvalidMsisdnError(incoming.msisdnE164, incoming.country);
    }

    if (!incoming.saveToContacts) {
      // Not persisted, but still snapshotted: the regulatory record of who was paid
      // does not depend on the sender choosing to keep a contact.
      return {
        record: null,
        snapshot: {
          fullName: incoming.fullName,
          msisdnE164: incoming.msisdnE164,
          operator: incoming.operator,
          country: incoming.country,
        },
      };
    }

    // Upsert on the natural key, so sending twice to the same number does not create a
    // duplicate contact.
    const record = await tx.beneficiary.upsert({
      where: {
        ownerId_msisdnE164_operator: {
          ownerId: user.id,
          msisdnE164: incoming.msisdnE164,
          operator: incoming.operator,
        },
      },
      create: {
        id: newId(),
        ownerId: user.id,
        fullName: incoming.fullName,
        msisdnE164: incoming.msisdnE164,
        operator: incoming.operator,
        country: incoming.country,
      },
      update: { fullName: incoming.fullName },
    });
    return { record, snapshot: TransfersService.snapshotOf(record) };
  }

  private static snapshotOf(b: Beneficiary): ResolvedBeneficiary['snapshot'] {
    return {
      fullName: b.fullName,
      msisdnE164: b.msisdnE164,
      operator: b.operator,
      country: b.country,
    };
  }

  /**
   * A short human-facing reference.
   *
   * Crockford-ish base32 without I, L, O or U: a reference is read aloud to support
   * and typed back, so characters that look like digits are removed rather than
   * explained.
   */
  private newReference(): string {
    const alphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
    const raw = newId().replace(/-/g, '');
    let out = '';
    for (let i = 0; i < 8; i += 1) {
      const nibble = Number.parseInt(raw.slice(i * 2, i * 2 + 2), 16) % alphabet.length;
      out += alphabet[nibble] ?? '0';
    }
    return `${this.config.engine.referencePrefix}-${out.slice(0, 4)}-${out.slice(4)}`;
  }

  /** Reads one transfer, scoped to its owner. */
  async findOne(userId: string, txId: string): Promise<TransferDto> {
    const transaction = await this.prisma.client.transaction.findUnique({ where: { id: txId } });
    if (!transaction || transaction.senderId !== userId) {
      throw new NotFoundError('transfer', txId);
    }
    return this.toDto(transaction);
  }

  /** Transfer history, newest first. */
  async list(
    userId: string,
    options: { cursor?: string; limit?: number; status?: Transaction['status'] },
  ): Promise<{ items: TransferDto[]; nextCursor: string | null; hasMore: boolean }> {
    const limit = Math.min(options.limit ?? 25, 100);
    const rows = await this.prisma.client.transaction.findMany({
      where: { senderId: userId, ...(options.status ? { status: options.status } : {}) },
      // Ordered by id, not createdAt: ids are UUIDv7 so they already sort
      // chronologically, and a single-column cursor cannot skip or repeat rows the way
      // a timestamp cursor does when two transfers share a millisecond.
      orderBy: { id: 'desc' },
      take: limit + 1,
      ...(options.cursor ? { cursor: { id: options.cursor }, skip: 1 } : {}),
    });

    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    return {
      items: page.map((row) => this.toDto(row)),
      nextCursor: hasMore ? (page[page.length - 1]?.id ?? null) : null,
      hasMore,
    };
  }

  /**
   * The receipt, itemised.
   *
   * Includes the sub-franc rounding residual as its own line. Invariant #5 forbids a
   * hidden FX margin, and flooring the conversion is exactly a margin if the receipt
   * stays silent about it: the sender sent 50 EUR worth 32 797,85 FCFA and the wallet
   * received 32 797. Showing the 0,85 is what makes the rounding disclosed rather than
   * kept.
   */
  async receipt(userId: string, txId: string): Promise<TransferReceipt> {
    const transaction = await this.prisma.client.transaction.findUnique({
      where: { id: txId },
      include: { quote: true },
    });
    if (!transaction || transaction.senderId !== userId) {
      throw new NotFoundError('transfer', txId);
    }

    const { residualNum, residualDen } = transaction.quote;
    // Rendered as milli-francs (an integer) so the wire amount stays a plain integer and
    // never a float. 0,850 FCFA travels as 850.
    const residualMilliXof = (residualNum * 1_000n) / residualDen;

    return {
      transfer: this.toDto(transaction),
      breakdown: [
        { label: 'Montant débité', amount: toMinorUnits(transaction.grossEurCents), currency: 'EUR', kind: 'DEBIT' },
        { label: 'Frais de service', amount: toMinorUnits(transaction.feeEurCents), currency: 'EUR', kind: 'FEE' },
        { label: 'Montant converti', amount: toMinorUnits(transaction.principalEurCents), currency: 'EUR', kind: 'CONVERTED' },
        { label: 'Montant reçu', amount: toMinorUnits(transaction.payoutXofUnits), currency: 'XOF', kind: 'CREDITED' },
        {
          label: 'Arrondi (milli-FCFA)',
          amount: toMinorUnits(residualMilliXof),
          currency: 'XOF',
          kind: 'ROUNDING',
        },
      ],
      parityDisplay: this.parity.parityDisplay,
      issuedAt: new Date().toISOString(),
    };
  }

  toDto(t: Transaction): TransferDto {
    const snapshot = t.beneficiarySnapshot as ResolvedBeneficiary['snapshot'];
    return {
      id: t.id,
      reference: t.reference,
      status: t.status,
      statusChangedAt: t.statusChangedAt.toISOString(),
      grossEurCents: toMinorUnits(t.grossEurCents),
      feeEurCents: toMinorUnits(t.feeEurCents),
      principalEurCents: toMinorUnits(t.principalEurCents),
      payoutXofUnits: toMinorUnits(t.payoutXofUnits),
      parityDisplay: this.parity.parityDisplay,
      beneficiary: {
        fullName: snapshot.fullName,
        msisdnE164: snapshot.msisdnE164,
        operator: snapshot.operator,
        country: snapshot.country,
      },
      payOutRef: t.payOutRef,
      failureCode: t.failureCode,
      failureMessage: t.failureMessage,
      createdAt: t.createdAt.toISOString(),
      completedAt: t.completedAt?.toISOString() ?? null,
    };
  }
}
