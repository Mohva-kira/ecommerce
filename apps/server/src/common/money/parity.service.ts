/**
 * The single place in apps/server that applies the EUR/XOF parity.
 *
 * It does not reimplement the arithmetic: it delegates to @corridor/shared, whose
 * `constants/currency.ts` is a protected file holding the legal rate as an exact
 * rational. Having one server-side seam matters because every conversion must also
 * produce the audit trail (the persisted numerator/denominator and the sub-franc
 * residual), and a scattered `eurCentsToXof` call would skip that.
 */
import { Injectable } from '@nestjs/common';
import {
  EUR_XOF_PARITY_DENOMINATOR,
  EUR_XOF_PARITY_DISPLAY,
  EUR_XOF_PARITY_NUMERATOR,
  eurCentsToXof,
  xofRemainder,
  xofToEurCents,
} from '@corridor/shared';
import { assertNonNegative } from './bigint';

/** An exact rational, used for the residual that flooring drops. */
export interface Rational {
  readonly numerator: bigint;
  readonly denominator: bigint;
}

export interface ConversionResult {
  readonly eurCents: bigint;
  readonly xofUnits: bigint;
  /** The sub-franc part dropped by flooring, `0 <= num < den`. */
  readonly residual: Rational;
  /** Persisted per transaction and per quote so an audit can replay exactly. */
  readonly parityNum: bigint;
  readonly parityDen: bigint;
  readonly parityDisplay: string;
}

@Injectable()
export class ParityService {
  readonly parityNum = EUR_XOF_PARITY_NUMERATOR;
  readonly parityDen = EUR_XOF_PARITY_DENOMINATOR;
  readonly parityDisplay: string = EUR_XOF_PARITY_DISPLAY;

  /**
   * Converts EUR cents to whole francs, flooring, and reports what was dropped.
   *
   * Flooring rather than rounding, because we must never promise a fraction of a
   * franc we cannot disburse. The residual is not lost: it accrues as an exact
   * rational and is swept into FX_ROUNDING revenue, which is what keeps
   * invariant #5 ("no hidden FX margin") auditable rather than merely asserted.
   */
  convert(eurCents: bigint): ConversionResult {
    assertNonNegative(eurCents, 'eurCents');
    return {
      eurCents,
      xofUnits: eurCentsToXof(eurCents),
      residual: xofRemainder(eurCents),
      parityNum: this.parityNum,
      parityDen: this.parityDen,
      parityDisplay: this.parityDisplay,
    };
  }

  /** Display-only inverse. Flooring is not reversible, so this is never used to price. */
  toEurCents(xofUnits: bigint): bigint {
    return xofToEurCents(xofUnits);
  }

  /**
   * Re-derives a payout from the parity a row was created with, rather than from
   * the current constant. Used by reconciliation: if the legal rate ever changed,
   * a historic transaction must still verify against the rate it was priced at.
   */
  replay(principalEurCents: bigint, parityNum: bigint, parityDen: bigint): bigint {
    assertNonNegative(principalEurCents, 'principalEurCents');
    if (parityDen <= 0n || parityNum <= 0n) throw new RangeError('parity must be positive');
    return (principalEurCents * parityNum) / (parityDen * 100n);
  }
}
