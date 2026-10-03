/**
 * Quote issuance and redemption.
 *
 * A quote is a server-side promise. The transfer request references it by id and
 * carries no amounts at all, so a client cannot ask to send a different figure than
 * the one it was shown. Every amount on the resulting transaction is copied from the
 * quote row, which is what makes success criterion #3 enforceable rather than trusted.
 *
 * The module performs no money movement and holds no ledger dependency - it is a
 * pricing read path, and keeping it that way means a pricing bug cannot post an entry.
 */
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { PayoutCountry, PayoutOperator, Quote } from '@prisma/client';
import {
  ERROR_CODE,
  isCorridorSupported,
  SUGGESTED_AMOUNTS_EUR_CENTS,
  toMinorUnits,
  type CorridorLimits,
  type Quote as QuoteDto,
} from '@corridor/shared';
import {
  AmountOutOfBoundsError,
  CorridorNotSupportedError,
  NotFoundError,
  ParityService,
  QuoteError,
  newId,
} from '../../common';
import { PrismaService, type PrismaTx } from '../../infrastructure';
import { APP_CONFIG, type AppConfig } from '../../config';
import { FeeService } from './fee.service';

/** Raised when a quote is used past its validity. The client must re-quote. */
class QuoteExpiredError extends QuoteError {
  constructor(expiredAt: Date) {
    super(ERROR_CODE.QUOTE_EXPIRED, `quote expired at ${expiredAt.toISOString()}`);
  }
}

/**
 * Raised when a quote has already funded a transfer. The unique
 * `Quote.consumedByTxId` is the storage-level guarantee; this is the readable one.
 */
class QuoteAlreadyConsumedError extends QuoteError {
  constructor(txId: string) {
    super(ERROR_CODE.QUOTE_ALREADY_CONSUMED, `quote already consumed by transaction ${txId}`);
  }
}

@Injectable()
export class QuotesService {
  private readonly logger = new Logger(QuotesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly fees: FeeService,
    private readonly parity: ParityService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /**
   * Prices a transfer and persists the quote.
   *
   * Order matters: the corridor is validated, then the amount bounds, then the
   * operator wallet limits, and only then is the fee resolved. Checking the operator
   * limits here rather than at dispatch is what prevents a payout being rejected for
   * being out of bounds *after* the card has already been authorized
   * (progress-tracker.md Open Question 13).
   */
  async create(
    userId: string,
    grossEurCents: bigint,
    country: PayoutCountry,
    operator: PayoutOperator,
  ): Promise<Quote> {
    if (!isCorridorSupported(country, operator)) {
      throw new CorridorNotSupportedError(country, operator);
    }
    if (grossEurCents < this.config.engine.minTransferEurCents) {
      throw new AmountOutOfBoundsError(
        ERROR_CODE.AMOUNT_BELOW_MINIMUM,
        `minimum transfer is ${this.config.engine.minTransferEurCents.toString()} EUR cents`,
        { minEurCents: this.config.engine.minTransferEurCents.toString() },
      );
    }
    if (grossEurCents > this.config.engine.maxTransferEurCents) {
      throw new AmountOutOfBoundsError(
        ERROR_CODE.AMOUNT_ABOVE_MAXIMUM,
        `maximum transfer is ${this.config.engine.maxTransferEurCents.toString()} EUR cents`,
        { maxEurCents: this.config.engine.maxTransferEurCents.toString() },
      );
    }

    const limit = await this.prisma.client.payoutLimit.findUnique({
      where: { country_operator: { country, operator } },
    });
    if (!limit || !limit.active) {
      throw new CorridorNotSupportedError(country, operator);
    }

    const fee = await this.fees.resolve(grossEurCents, country, operator);
    const principalEurCents = grossEurCents - fee.feeEurCents;
    const conversion = this.parity.convert(principalEurCents);

    if (conversion.xofUnits < limit.minPayoutXofUnits) {
      throw new AmountOutOfBoundsError(
        ERROR_CODE.AMOUNT_BELOW_MINIMUM,
        `the operator will not accept a payout below ${limit.minPayoutXofUnits.toString()} XOF`,
        { minPayoutXofUnits: limit.minPayoutXofUnits.toString() },
      );
    }
    if (conversion.xofUnits > limit.maxPayoutXofUnits) {
      throw new AmountOutOfBoundsError(
        ERROR_CODE.AMOUNT_ABOVE_MAXIMUM,
        `the operator will not accept a payout above ${limit.maxPayoutXofUnits.toString()} XOF`,
        { maxPayoutXofUnits: limit.maxPayoutXofUnits.toString() },
      );
    }

    const expiresAt = new Date(Date.now() + this.config.engine.quoteTtlSeconds * 1_000);

    return this.prisma.client.quote.create({
      data: {
        id: newId(),
        userId,
        grossEurCents,
        feeEurCents: fee.feeEurCents,
        principalEurCents,
        payoutXofUnits: conversion.xofUnits,
        parityNum: conversion.parityNum,
        parityDen: conversion.parityDen,
        residualNum: conversion.residual.numerator,
        residualDen: conversion.residual.denominator,
        country,
        operator,
        feeRuleVersion: fee.ruleVersion,
        estimatedDeliverySeconds: limit.estimatedDeliverySeconds,
        expiresAt,
      },
    });
  }

  /**
   * Loads a quote for redemption and refuses it if it is not usable.
   *
   * Runs inside the initiation transaction and takes the row lock implicitly via the
   * subsequent consume, so two concurrent transfers cannot both claim one quote.
   */
  async loadForConsumption(quoteId: string, userId: string, tx: PrismaTx): Promise<Quote> {
    const quote = await tx.quote.findUnique({ where: { id: quoteId } });
    if (!quote) throw new NotFoundError('quote', quoteId);

    // Ownership before anything else: never leak whether another user's quote exists.
    if (quote.userId !== userId) throw new NotFoundError('quote', quoteId);

    if (quote.consumedByTxId) throw new QuoteAlreadyConsumedError(quote.consumedByTxId);
    if (quote.expiresAt.getTime() <= Date.now()) throw new QuoteExpiredError(quote.expiresAt);

    return quote;
  }

  /**
   * Marks the quote consumed by a transaction.
   *
   * `consumedByTxId` is unique in the schema, so this is the storage-level guarantee
   * that one quote funds at most one transfer even if the check above raced.
   */
  async markConsumed(quoteId: string, txId: string, tx: PrismaTx): Promise<void> {
    await tx.quote.update({
      where: { id: quoteId },
      data: { consumedAt: new Date(), consumedByTxId: txId },
    });
  }

  /** Corridor metadata for the mobile UI: bounds, suggested pills, availability. */
  async corridorLimits(): Promise<readonly CorridorLimits[]> {
    const limits = await this.prisma.client.payoutLimit.findMany({ where: { active: true } });
    return limits
      .filter((l) => isCorridorSupported(l.country, l.operator))
      .map(
        (l): CorridorLimits => ({
          country: l.country,
          operator: l.operator,
          minEurCents: toMinorUnits(this.config.engine.minTransferEurCents),
          maxEurCents: toMinorUnits(this.config.engine.maxTransferEurCents),
          minPayoutXofUnits: toMinorUnits(l.minPayoutXofUnits),
          maxPayoutXofUnits: toMinorUnits(l.maxPayoutXofUnits),
          suggestedAmountsEurCents: SUGGESTED_AMOUNTS_EUR_CENTS.map(toMinorUnits),
          available: true,
        }),
      );
  }

  /** Maps a persisted quote onto the wire DTO, amounts as decimal strings. */
  toDto(quote: Quote): QuoteDto {
    return {
      id: quote.id,
      grossEurCents: toMinorUnits(quote.grossEurCents),
      feeEurCents: toMinorUnits(quote.feeEurCents),
      principalEurCents: toMinorUnits(quote.principalEurCents),
      payoutXofUnits: toMinorUnits(quote.payoutXofUnits),
      parityNumerator: quote.parityNum.toString(),
      parityDenominator: quote.parityDen.toString(),
      parityDisplay: this.parity.parityDisplay,
      // Disclosed, not hidden: invariant #5 forbids an undisclosed FX margin, and the
      // floored sub-franc is exactly such a margin if the receipt stays silent.
      roundingResidualXofNumerator: quote.residualNum.toString(),
      roundingResidualXofDenominator: quote.residualDen.toString(),
      country: quote.country,
      operator: quote.operator,
      feeRuleVersion: quote.feeRuleVersion,
      estimatedDeliverySeconds: quote.estimatedDeliverySeconds,
      expiresAt: quote.expiresAt.toISOString(),
      createdAt: quote.createdAt.toISOString(),
    };
  }

  /** Housekeeping: drops quotes that expired without being consumed. */
  async purgeExpired(olderThan: Date): Promise<number> {
    const { count } = await this.prisma.client.quote.deleteMany({
      where: { consumedByTxId: null, expiresAt: { lt: olderThan } },
    });
    if (count > 0) this.logger.debug(`purged ${count} expired unconsumed quotes`);
    return count;
  }
}

export { QuoteExpiredError, QuoteAlreadyConsumedError };
