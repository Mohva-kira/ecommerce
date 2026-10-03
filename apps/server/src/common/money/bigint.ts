/**
 * BigInt money helpers.
 *
 * code-standards.md forbids floats on money anywhere. Every function here is
 * integer-exact; none of them can be called with a `number` by accident because
 * the signatures take `bigint`.
 */

export function assertNonNegative(value: bigint, label: string): bigint {
  if (value < 0n) throw new RangeError(`${label} must be non-negative, got ${value.toString()}`);
  return value;
}

export function assertPositive(value: bigint, label: string): bigint {
  if (value <= 0n) throw new RangeError(`${label} must be positive, got ${value.toString()}`);
  return value;
}

export function sumBigInt(values: Iterable<bigint>): bigint {
  let total = 0n;
  for (const v of values) total += v;
  return total;
}

export function minBigInt(a: bigint, b: bigint): bigint {
  return a < b ? a : b;
}

export function maxBigInt(a: bigint, b: bigint): bigint {
  return a > b ? a : b;
}

export function absBigInt(a: bigint): bigint {
  return a < 0n ? -a : a;
}

/**
 * Applies a basis-point rate to an amount, flooring.
 *
 * Basis points, not a percentage float: 150 bps is exactly 1.50%, whereas 0.015
 * as a double is 0.01499999999999999944... A fee computed from a float drifts by
 * a cent on large amounts, and the fee the user was quoted would then not match
 * the fee charged — which is exactly what success criterion #3 forbids.
 */
export function applyBps(amount: bigint, bps: number): bigint {
  if (!Number.isInteger(bps) || bps < 0) {
    throw new RangeError(`bps must be a non-negative integer, got ${bps}`);
  }
  return (assertNonNegative(amount, 'amount') * BigInt(bps)) / 10_000n;
}

/** Clamps to an inclusive range. Either bound may be omitted. */
export function clampBigInt(value: bigint, min?: bigint, max?: bigint): bigint {
  let out = value;
  if (min !== undefined && out < min) out = min;
  if (max !== undefined && out > max) out = max;
  return out;
}

/**
 * Parses a BigInt out of an untrusted string (a wire payload, a provider
 * response). Returns null rather than throwing, so a caller at a boundary can
 * raise its own validation error with context.
 */
export function parseBigIntStrict(value: unknown): bigint | null {
  if (typeof value === 'bigint') return value;
  if (typeof value !== 'string') return null;
  if (!/^-?(0|[1-9]\d{0,30})$/.test(value)) return null;
  return BigInt(value);
}
