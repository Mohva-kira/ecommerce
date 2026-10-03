/**
 * Exact-rational accumulation of the sub-franc residuals.
 *
 * Every conversion floors, dropping up to 0.999... of a franc. Across a million
 * transfers that is hundreds of thousands of francs. Keeping the drop as an exact
 * fraction and sweeping only whole francs means the FX bridge is provably exact
 * instead of "within tolerance", which is the only version a regulator will accept
 * under invariant #5.
 *
 * All residuals share the denominator `EUR_XOF_PARITY_DENOMINATOR * 100` (100 000),
 * so the sum is a plain integer addition. The general routine below still handles
 * mixed denominators, because a future corridor could use another exponent.
 */
import type { Rational } from './parity.service';

/** Greatest common divisor over BigInt, for keeping the accrual fraction small. */
export function gcd(a: bigint, b: bigint): bigint {
  let x = a < 0n ? -a : a;
  let y = b < 0n ? -b : b;
  while (y !== 0n) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x === 0n ? 1n : x;
}

export function reduceRational(r: Rational): Rational {
  const d = gcd(r.numerator, r.denominator);
  return { numerator: r.numerator / d, denominator: r.denominator / d };
}

/** Exact sum of rationals, reduced. Never a float. */
export function addRationals(a: Rational, b: Rational): Rational {
  if (a.denominator === b.denominator) {
    return reduceRational({ numerator: a.numerator + b.numerator, denominator: a.denominator });
  }
  return reduceRational({
    numerator: a.numerator * b.denominator + b.numerator * a.denominator,
    denominator: a.denominator * b.denominator,
  });
}

export function sumRationals(values: Iterable<Rational>): Rational {
  let acc: Rational = { numerator: 0n, denominator: 1n };
  for (const v of values) acc = addRationals(acc, v);
  return acc;
}

export interface SweepResult {
  /** Whole francs to post as FX_ROUNDING revenue. May be 0n. */
  readonly wholeUnits: bigint;
  /** What carries forward to the next sweep, `0 <= num < den`. */
  readonly carry: Rational;
}

/**
 * Splits an accrued rational into the whole units to post and the remainder to
 * carry. The carry is what prevents the sweep from either losing value or
 * double-counting it across runs.
 */
export function sweep(total: Rational): SweepResult {
  if (total.denominator <= 0n) throw new RangeError('denominator must be positive');
  const wholeUnits = total.numerator / total.denominator;
  const remainder = total.numerator % total.denominator;
  return {
    wholeUnits,
    carry: reduceRational({ numerator: remainder, denominator: total.denominator }),
  };
}

/** Renders a residual for a receipt: "0,850 FCFA" style, with no float involved. */
export function formatResidual(r: Rational, decimals = 3): string {
  if (r.denominator <= 0n) throw new RangeError('denominator must be positive');
  const scale = 10n ** BigInt(decimals);
  const scaled = (r.numerator * scale) / r.denominator;
  const whole = scaled / scale;
  const frac = (scaled % scale).toString().padStart(decimals, '0');
  return `${whole.toString()},${frac}`;
}
