import { z } from 'zod';
import { COUNTRY_DIAL_PREFIX, COUNTRY_MSISDN_LENGTH, type PayoutCountry } from '../enums/corridor';

/**
 * Monetary amounts cross the wire as decimal strings, never as JSON numbers.
 *
 * `JSON.stringify` throws on BigInt, and a plain number silently loses precision
 * above 2^53. A string keeps the exact minor-unit integer, and both ends parse it
 * back to BigInt. code-standards.md forbids floats on money anywhere.
 */
export const minorUnitsSchema = z
  .string()
  .regex(/^(0|[1-9]\d{0,24})$/, 'must be a non-negative integer in minor units')
  .brand<'MinorUnits'>();
export type MinorUnitsString = z.infer<typeof minorUnitsSchema>;

/**
 * Serializes a BigInt amount for transport.
 *
 * Returns the branded type, so this is the only sanctioned way to produce a value a
 * DTO will accept. A brand with no constructor forces every call site into a cast,
 * which defeats the point of having one.
 */
export function toMinorUnits(amount: bigint): MinorUnitsString {
  if (amount < 0n) throw new RangeError('amounts on the wire are non-negative');
  return amount.toString() as MinorUnitsString;
}

/** Parses a transported amount back to BigInt. */
export function fromMinorUnits(value: string): bigint {
  if (!/^(0|[1-9]\d{0,24})$/.test(value)) {
    throw new TypeError(`not a minor-units string: ${value}`);
  }
  return BigInt(value);
}

/**
 * UUIDv7, required for every id and for the Idempotency-Key header by
 * architecture.md invariant #1. Version 7 specifically: it is time-sortable, so
 * ids index well and order chronologically without a separate sequence.
 */
export const uuidV7Schema = z
  .string()
  .regex(
    /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    'must be a UUIDv7',
  );

export const idempotencyKeySchema = uuidV7Schema;

/** E.164 phone number, the sender's identity per architecture.md. */
export const phoneE164Schema = z
  .string()
  .regex(/^\+[1-9]\d{6,14}$/, 'must be an E.164 phone number');

/**
 * Validates a beneficiary MSISDN against its destination country's dial prefix
 * and national number length. Replaces the single hardcoded regex the legacy app
 * used, which only accepted Mali (+223) while the launch corridors are Côte
 * d'Ivoire (+225) and Senegal (+221).
 */
export function isValidMsisdnForCountry(msisdn: string, country: PayoutCountry): boolean {
  const prefix = COUNTRY_DIAL_PREFIX[country];
  if (!msisdn.startsWith(prefix)) return false;
  const national = msisdn.slice(prefix.length);
  if (national.length !== COUNTRY_MSISDN_LENGTH[country]) return false;
  // Checked digit by digit rather than with a built regex: the length comes from a
  // lookup table, and building a pattern from interpolated data is how a subtle
  // escaping bug slips in.
  return [...national].every((char) => char >= '0' && char <= '9');
}

export const msisdnSchema = z
  .string()
  .regex(/^\+[1-9]\d{6,14}$/, 'must be an E.164 mobile number');

/** Cursor pagination over UUIDv7-ordered rows. */
export const paginationQuerySchema = z.object({
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});
export type PaginationQuery = z.infer<typeof paginationQuerySchema>;

// The return type is the inferred zod object; annotating it explicitly would mean
// restating a deeply generic type that offers no extra safety.
// eslint-disable-next-line @typescript-eslint/explicit-module-boundary-types
export function paginatedSchema<T extends z.ZodTypeAny>(item: T) {
  return z.object({
    items: z.array(item),
    nextCursor: z.string().nullable(),
    hasMore: z.boolean(),
  });
}

export const isoDateTimeSchema = z.string().datetime();
