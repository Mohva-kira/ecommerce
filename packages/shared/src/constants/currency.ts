/**
 * ============================================================================
 * PROTECTED FILE — context/ai-workflow-rules.md "Protected Files"
 * Do not modify without an explicit instruction in the active unit spec.
 * ============================================================================
 *
 * The EUR/XOF parity is a legal fixed rate of the UEMOA monetary zone, not a
 * market rate. architecture.md invariant #5 forbids any override, spread or
 * arbitrary drift. It is therefore expressed once, here, as an exact rational
 * (numerator / denominator) in BigInt — never as a float.
 *
 *   1 EUR = 655.957 XOF   =>   655957 / 1000
 *
 * Why a rational and not `655.957`: the IEEE-754 double nearest to 655.957 is
 * 655.95699999999999363..., so `amount * 655.957` silently loses value on large
 * sums. Integer arithmetic over an exact fraction cannot drift.
 */

/** Numerator of the legal EUR -> XOF parity. */
export const EUR_XOF_PARITY_NUMERATOR = 655_957n;

/** Denominator of the legal EUR -> XOF parity. */
export const EUR_XOF_PARITY_DENOMINATOR = 1_000n;

/**
 * Human-readable parity, for display and receipts only.
 * Never use this value in a calculation.
 */
export const EUR_XOF_PARITY_DISPLAY = '655,957' as const;

/**
 * Minor units per major unit, per ISO 4217.
 *
 * EUR has exponent 2 (cents). XOF has exponent 0 — the franc CFA has **no
 * subunit**. Introducing an "xofCents" would silently multiply every XOF amount
 * by 100, so the minor unit of XOF is the franc itself.
 */
export const CURRENCY_MINOR_UNITS = {
  EUR: 100n,
  XOF: 1n,
} as const;

/** ISO 4217 numeric codes, required by some provider payloads. */
export const CURRENCY_ISO_NUMERIC = {
  EUR: '978',
  XOF: '952',
} as const;
