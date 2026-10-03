import {
  CURRENCY_MINOR_UNITS,
  EUR_XOF_PARITY_DENOMINATOR,
  EUR_XOF_PARITY_NUMERATOR,
} from '../constants/currency';

/**
 * Exact EUR cents -> XOF units conversion at the legal fixed parity.
 *
 *   xof = floor(eurCents * 655957 / (1000 * 100))
 *
 * The division floors, because XOF has no subunit and we must never credit a
 * fraction of a franc we cannot actually disburse. The dropped fraction is not
 * lost silently: the server accumulates it as an exact rational and sweeps whole
 * francs into the FX_ROUNDING revenue account, so the residual is auditable.
 * See `xofRemainder` below and the FX rounding sweep on the server.
 *
 * Floor (rather than round) is a disclosed product decision recorded in
 * context/progress-tracker.md Open Questions.
 */
export function eurCentsToXof(eurCents: bigint): bigint {
  assertNonNegative(eurCents, 'eurCents');
  return (eurCents * EUR_XOF_PARITY_NUMERATOR) / (EUR_XOF_PARITY_DENOMINATOR * CURRENCY_MINOR_UNITS.EUR);
}

/**
 * The fraction of a franc dropped by `eurCentsToXof`, as an exact rational
 * `{ numerator, denominator }` with `0 <= numerator < denominator`.
 * The server accumulates these to keep the FX bridge provably exact rather than
 * "within tolerance".
 */
export function xofRemainder(eurCents: bigint): { numerator: bigint; denominator: bigint } {
  assertNonNegative(eurCents, 'eurCents');
  const denominator = EUR_XOF_PARITY_DENOMINATOR * CURRENCY_MINOR_UNITS.EUR;
  return { numerator: (eurCents * EUR_XOF_PARITY_NUMERATOR) % denominator, denominator };
}

/**
 * Inverse conversion, for display only (e.g. "how many euros is 50 000 FCFA?").
 *
 * This is NOT the inverse of `eurCentsToXof`: flooring is not reversible, so
 * round-tripping an amount may shift it by one cent. A transfer is always
 * authoritatively priced from its EUR amount, never from a XOF amount.
 */
export function xofToEurCents(xofUnits: bigint): bigint {
  assertNonNegative(xofUnits, 'xofUnits');
  return (
    (xofUnits * EUR_XOF_PARITY_DENOMINATOR * CURRENCY_MINOR_UNITS.EUR) / EUR_XOF_PARITY_NUMERATOR
  );
}

function assertNonNegative(value: bigint, label: string): void {
  if (value < 0n) {
    throw new RangeError(`${label} must be non-negative, received ${value.toString()}`);
  }
}
