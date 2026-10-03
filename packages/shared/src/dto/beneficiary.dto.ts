import { z } from 'zod';
import { PAYOUT_COUNTRY, PAYOUT_OPERATOR } from '../enums/corridor';
import { isoDateTimeSchema, msisdnSchema, uuidV7Schema } from './primitives';

const enumOf = <T extends Record<string, string>>(e: T) =>
  z.enum(Object.values(e) as [string, ...string[]]);

export const createBeneficiaryRequestSchema = z.object({
  fullName: z.string().min(2).max(140),
  msisdnE164: msisdnSchema,
  operator: enumOf(PAYOUT_OPERATOR),
  country: enumOf(PAYOUT_COUNTRY),
  nickname: z.string().min(1).max(40).optional(),
});
export type CreateBeneficiaryRequest = z.infer<typeof createBeneficiaryRequestSchema>;

export const beneficiarySchema = z.object({
  id: uuidV7Schema,
  fullName: z.string(),
  msisdnE164: msisdnSchema,
  operator: enumOf(PAYOUT_OPERATOR),
  country: enumOf(PAYOUT_COUNTRY),
  nickname: z.string().nullable(),
  lastUsedAt: isoDateTimeSchema.nullable(),
  useCount: z.number().int().nonnegative(),
  /** Set when a sanctions screening blocked this beneficiary. */
  isBlocked: z.boolean(),
  createdAt: isoDateTimeSchema,
});
export type Beneficiary = z.infer<typeof beneficiarySchema>;
