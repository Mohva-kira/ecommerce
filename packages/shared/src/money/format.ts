import { CURRENCY_MINOR_UNITS } from '../constants/currency';
import type { Currency } from '../enums/currency';

/** No-break space (U+00A0), used before a currency symbol per French typography. */
const NBSP = String.fromCharCode(0x00a0);
/** Euro sign (U+20AC). */
const EURO_SIGN = String.fromCharCode(0x20ac);

/**
 * Formats a minor-unit BigInt amount for display.
 *
 * The amount is split into major/minor parts with integer arithmetic and only
 * then handed to `Intl.NumberFormat`, so it never passes through a float.
 * `Number(bigint)` would be lossy above 2^53.
 */
export function formatMoney(amount: bigint, currency: Currency, locale = 'fr-FR'): string {
  const minorPerMajor = CURRENCY_MINOR_UNITS[currency];
  const negative = amount < 0n;
  const abs = negative ? -amount : amount;
  const major = abs / minorPerMajor;
  const minor = abs % minorPerMajor;

  const groupedMajor = new Intl.NumberFormat(locale, { useGrouping: true }).format(major);
  const decimals = minorPerMajor === 1n ? 0 : minorPerMajor.toString().length - 1;
  const fraction = decimals === 0 ? '' : `,${minor.toString().padStart(decimals, '0')}`;
  const symbol = currency === 'EUR' ? `${NBSP}${EURO_SIGN}` : `${NBSP}FCFA`;

  return `${negative ? '-' : ''}${groupedMajor}${fraction}${symbol}`;
}

/**
 * Parses a user-typed major-unit amount ("50", "50,25", "1 234.5") into minor
 * units. Returns `null` on anything it cannot parse exactly — callers surface a
 * validation error rather than guessing. Never uses parseFloat.
 */
export function parseMajorUnits(input: string, currency: Currency): bigint | null {
  const minorPerMajor = CURRENCY_MINOR_UNITS[currency];
  const decimals = minorPerMajor === 1n ? 0 : minorPerMajor.toString().length - 1;


  // Strips whitespace (including the no-break space used as a thousands
  // separator in French) and underscores. Filtered character by character rather
  // than with a regex: an invisible character cannot hide in a character class
  // this way, and the source file stays pure ASCII.
  const isGrouping = (char: string): boolean =>
    char === NBSP || char === '_' || char.trim() === '';
  const cleaned = [...input]
    .filter((char) => !isGrouping(char))
    .join('')
    .replace(',', '.');
  if (cleaned === '' || !/^\d+(\.\d+)?$/.test(cleaned)) return null;

  const [majorPart = '0', fractionPart = ''] = cleaned.split('.');
  if (fractionPart.length > decimals) return null;

  const paddedFraction = fractionPart.padEnd(decimals, '0');
  return BigInt(majorPart) * minorPerMajor + (decimals === 0 ? 0n : BigInt(paddedFraction));
}
