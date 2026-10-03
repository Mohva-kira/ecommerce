/**
 * The daily FX rounding sweep.
 *
 * Each conversion floors and drops under one franc. Those fractions are recorded as
 * exact rationals on `FxRoundingAccrual`; this service periodically sums the unswept
 * ones, posts the whole-franc part as FX_ROUNDING revenue, and carries the remainder
 * forward as a fresh accrual row.
 *
 * Why not simply ignore sub-franc amounts: across volume they are real money, and an
 * unexplained gap between the EUR and XOF legs of the bridge is indistinguishable
 * from a reconciliation failure. Recognising the residual explicitly keeps the bridge
 * exact and makes the gain auditable, which invariant #5 requires.
 */
import { Injectable, Logger } from '@nestjs/common';
import { newId, sumRationals, sweep, type Rational } from '../../common';
import { PrismaService } from '../../infrastructure';
import { jFxRoundingSweep } from './journals/treasury.journals';
import { PostingService } from './posting.service';

export interface SweepOutcome {
  readonly accrualsConsidered: number;
  readonly postedXofUnits: bigint;
  readonly carriedForward: Rational;
  readonly ledgerTxId: string | null;
}

@Injectable()
export class RoundingSweepService {
  private readonly logger = new Logger(RoundingSweepService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly posting: PostingService,
  ) {}

  /**
   * Records the residual produced by one conversion.
   *
   * Called inside the caller's transaction, alongside the transfer row, so a
   * transfer can never exist without its residual accounted for.
   */
  async accrue(
    residual: Rational,
    txId: string,
    tx: Parameters<PostingService['post']>[1],
  ): Promise<void> {
    if (residual.numerator === 0n) return; // an exact conversion drops nothing
    await tx.fxRoundingAccrual.create({
      data: {
        id: newId(),
        txId,
        numerator: residual.numerator,
        denominator: residual.denominator,
      },
    });
  }

  /**
   * Sweeps all unswept accruals.
   *
   * The whole operation runs in one transaction: the accruals are marked swept and
   * the journal is posted together, so a crash cannot leave value recognised twice or
   * silently dropped.
   */
  async runSweep(): Promise<SweepOutcome> {
    return this.prisma.serializable(async (tx) => {
      const accruals = await tx.fxRoundingAccrual.findMany({
        where: { sweptAt: null },
        select: { id: true, numerator: true, denominator: true },
        take: 50_000,
      });

      if (accruals.length === 0) {
        return {
          accrualsConsidered: 0,
          postedXofUnits: 0n,
          carriedForward: { numerator: 0n, denominator: 1n },
          ledgerTxId: null,
        };
      }

      const total = sumRationals(
        accruals.map((a) => ({ numerator: a.numerator, denominator: a.denominator })),
      );
      const { wholeUnits, carry } = sweep(total);

      // Nothing to post yet: the accrued total is still below one franc. The rows stay
      // unswept so they are included next time, rather than being marked done and lost.
      if (wholeUnits <= 0n) {
        this.logger.debug(
          `rounding sweep: accrued total is below one franc, leaving ${accruals.length} accruals open`,
        );
        return {
          accrualsConsidered: accruals.length,
          postedXofUnits: 0n,
          carriedForward: carry,
          ledgerTxId: null,
        };
      }

      const ids = accruals.map((a) => a.id);
      const journal = await this.posting.post(jFxRoundingSweep(wholeUnits, ids), tx);

      await tx.fxRoundingAccrual.updateMany({
        where: { id: { in: ids } },
        data: { sweptAt: new Date(), sweptLedgerTxId: journal.id },
      });

      // The sub-franc remainder becomes a new open accrual with no txId: it belongs to
      // no single transfer any more, it is the running carry of the whole book.
      if (carry.numerator > 0n) {
        await tx.fxRoundingAccrual.create({
          data: {
            id: newId(),
            txId: null,
            numerator: carry.numerator,
            denominator: carry.denominator,
          },
        });
      }

      this.logger.log(
        `rounding sweep posted ${wholeUnits.toString()} XOF from ${accruals.length} accruals`,
      );

      return {
        accrualsConsidered: accruals.length,
        postedXofUnits: wholeUnits,
        carriedForward: carry,
        ledgerTxId: journal.id,
      };
    });
  }

  /** The currently unrecognised residual, shown next to the FX bridge figure. */
  async openAccrual(): Promise<Rational> {
    const accruals = await this.prisma.client.fxRoundingAccrual.findMany({
      where: { sweptAt: null },
      select: { numerator: true, denominator: true },
    });
    return sumRationals(
      accruals.map((a) => ({ numerator: a.numerator, denominator: a.denominator })),
    );
  }
}
