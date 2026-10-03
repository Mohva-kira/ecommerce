import { z } from 'zod';
import { PAYOUT_COUNTRY, PAYOUT_OPERATOR } from '../enums/corridor';
import { isoDateTimeSchema, minorUnitsSchema, uuidV7Schema } from './primitives';

const enumOf = <T extends Record<string, string>>(e: T) =>
  z.enum(Object.values(e) as [string, ...string[]]);

export const createQuoteRequestSchema = z.object({
  /** The sender always prices in EUR. XOF is derived, never the other way round. */
  amountEurCents: minorUnitsSchema,
  country: enumOf(PAYOUT_COUNTRY),
  operator: enumOf(PAYOUT_OPERATOR),
});
export type CreateQuoteRequest = z.infer<typeof createQuoteRequestSchema>;

/**
 * A server-issued quote. The transfer request references it by id, and the server
 * recomputes every amount from the stored quote rather than trusting the client.
 * That is what makes success criterion #3 — "the fees charged match the
 * simulation" — enforceable instead of a promise.
 */
export const quoteSchema = z.object({
  id: uuidV7Schema,
  /** What the card is debited. */
  grossEurCents: minorUnitsSchema,
  /** Service fee, broken out explicitly: no hidden margin. */
  feeEurCents: minorUnitsSchema,
  /** gross - fee, the amount actually converted. */
  principalEurCents: minorUnitsSchema,
  /** What the beneficiary receives, floor(principal x 655.957). */
  payoutXofUnits: minorUnitsSchema,
  /** The parity as an exact rational, echoed for auditability and display. */
  parityNumerator: z.string(),
  parityDenominator: z.string(),
  parityDisplay: z.string(),
  /**
   * The sub-franc value dropped by flooring, disclosed on the receipt.
   * invariant #5 forbids a hidden FX margin, so the residual is shown rather
   * than quietly kept.
   */
  roundingResidualXofNumerator: z.string(),
  roundingResidualXofDenominator: z.string(),
  country: enumOf(PAYOUT_COUNTRY),
  operator: enumOf(PAYOUT_OPERATOR),
  feeRuleVersion: z.number().int(),
  estimatedDeliverySeconds: z.number().int().positive(),
  expiresAt: isoDateTimeSchema,
  createdAt: isoDateTimeSchema,
});
export type Quote = z.infer<typeof quoteSchema>;

/** Static corridor metadata the mobile app needs to render limits and pills. */
export const corridorLimitsSchema = z.object({
  country: enumOf(PAYOUT_COUNTRY),
  operator: enumOf(PAYOUT_OPERATOR),
  minEurCents: minorUnitsSchema,
  maxEurCents: minorUnitsSchema,
  /** Operator-side wallet limits, validated at quote time so a payout is not
   *  rejected after the card has already been authorized. */
  minPayoutXofUnits: minorUnitsSchema,
  maxPayoutXofUnits: minorUnitsSchema,
  suggestedAmountsEurCents: z.array(minorUnitsSchema),
  available: z.boolean(),
});
export type CorridorLimits = z.infer<typeof corridorLimitsSchema>;
