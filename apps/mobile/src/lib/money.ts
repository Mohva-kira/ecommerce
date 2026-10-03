/**
 * Money, at the UI boundary.
 *
 * Amounts arrive from the API as decimal strings in minor units (`minorUnitsSchema`).
 * `fromMinorUnits` parses them to BigInt, `formatMoney` renders them, `eurCentsToXof`
 * converts at the legal parity. All four come from `@corridor/shared`; nothing here
 * reimplements arithmetic or hardcodes 655.957.
 *
 * This module exists only to keep those three steps in one call per use site, so no
 * screen is tempted to do `Number(amount) / 100`.
 */
import { CURRENCY, eurCentsToXof, formatMoney, fromMinorUnits, xofRemainder } from '@corridor/shared';
import type { Currency } from '@corridor/shared';

/** Parses a wire amount. Throws on a malformed value rather than yielding NaN. */
export function parseWireAmount(value: string): bigint {
  return fromMinorUnits(value);
}

/** Renders a wire amount for display, in French locale. */
export function formatWireAmount(value: string, currency: Currency): string {
  return formatMoney(fromMinorUnits(value), currency);
}

export function formatEurCents(eurCents: bigint): string {
  return formatMoney(eurCents, CURRENCY.EUR);
}

export function formatXof(xofUnits: bigint): string {
  return formatMoney(xofUnits, CURRENCY.XOF);
}

/**
 * The live conversion shown in the conversational flow before the server answers.
 *
 * It converts the **gross** amount the user typed, because at that point no quote
 * exists and therefore no fee is known. The figure is labelled as an estimate in the
 * UI; the authoritative numbers always come from the server-issued `Quote`, which is
 * what makes success criterion #3 enforceable.
 */
export function previewXof(eurCents: bigint): bigint {
  return eurCentsToXof(eurCents);
}

/**
 * The sub-franc residual dropped by flooring, rendered for disclosure.
 *
 * architecture.md invariant #5 forbids a hidden FX margin, so the recap and the
 * receipt show it rather than quietly keeping it. Rendered as a decimal fraction of a
 * franc computed by integer division — never by dividing two numbers.
 */
export function formatResidual(numerator: bigint, denominator: bigint, decimals = 3): string {
  if (denominator === 0n) return '0';
  const scale = 10n ** BigInt(decimals);
  const scaled = (numerator * scale) / denominator;
  const whole = scaled / scale;
  const fraction = (scaled % scale).toString().padStart(decimals, '0');
  return `${whole.toString()},${fraction}`;
}

/** Same, straight from an EUR amount, for the pre-quote preview. */
export function formatResidualForEurCents(eurCents: bigint): string {
  const residual = xofRemainder(eurCents);
  return formatResidual(residual.numerator, residual.denominator);
}

/** Progress ratio in [0, 1] for the remaining-allowance gauge. Integer maths only. */
export function allowanceRatio(usedXofUnits: bigint, limitXofUnits: bigint): number {
  if (limitXofUnits <= 0n) return 1;
  if (usedXofUnits >= limitXofUnits) return 1;
  // Scaled to basis points first so the only float involved is the final division of
  // two small integers, which cannot lose a franc.
  const basisPoints = (usedXofUnits * 10_000n) / limitXofUnits;
  return Number(basisPoints) / 10_000;
}
