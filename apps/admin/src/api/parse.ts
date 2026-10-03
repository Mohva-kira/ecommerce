import { fromMinorUnits } from '@corridor/shared';
import type { MinorUnitsWire, SignedMinorUnitsWire } from './types/admin-api.types';

/**
 * The money boundary.
 *
 * Amounts cross the wire as decimal strings in minor units and are turned into
 * BigInt exactly here. Nothing downstream is allowed to see a `number` for an
 * amount: `Number('12345678901234567')` is already wrong, and `parseFloat` is
 * banned by the lint config.
 */

/** Parses a non-negative minor-units string. Delegates to the shared contract. */
export function toAmount(value: MinorUnitsWire): bigint {
  return fromMinorUnits(value);
}

/**
 * Parses a possibly negative minor-units string (a net position or a delta).
 *
 * `fromMinorUnits` deliberately rejects a negative value, because an amount on a
 * transfer is never negative. A ledger net position, an FX residual and a float
 * delta genuinely can be, so the sign is stripped, the magnitude validated by the
 * shared parser, and the sign reapplied — the validation is not weakened.
 */
export function toSignedAmount(value: SignedMinorUnitsWire): bigint {
  const negative = value.startsWith('-');
  const magnitude = fromMinorUnits(negative ? value.slice(1) : value);
  return negative ? -magnitude : magnitude;
}

/** Serializes a BigInt amount back onto the wire. */
export function fromAmount(value: bigint): MinorUnitsWire {
  return value.toString();
}

/** `null`-tolerant variant, for optional amount fields. */
export function toAmountOrNull(value: MinorUnitsWire | null): bigint | null {
  return value === null ? null : toAmount(value);
}
