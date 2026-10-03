import { z } from 'zod';
import { KYC_STATUS, KYC_TIER } from '../enums/kyc';
import { USER_STATUS } from '../enums/admin';
import { isoDateTimeSchema, minorUnitsSchema, phoneE164Schema, uuidV7Schema } from './primitives';

const enumOf = <T extends Record<string, string>>(e: T) =>
  z.enum(Object.values(e) as [string, ...string[]]);

export const requestOtpRequestSchema = z.object({
  phoneE164: phoneE164Schema,
  /** Stable per-install id, used to bind the refresh token to a device. */
  deviceId: z.string().min(8).max(128),
});
export type RequestOtpRequest = z.infer<typeof requestOtpRequestSchema>;

export const requestOtpResponseSchema = z.object({
  challengeId: uuidV7Schema,
  expiresAt: isoDateTimeSchema,
  /** How long before the client may request a new code. */
  resendAfterSeconds: z.number().int().positive(),
  /** Length the client should render, rather than hardcoding 6. */
  codeLength: z.number().int().min(4).max(8),
});
export type RequestOtpResponse = z.infer<typeof requestOtpResponseSchema>;

export const verifyOtpRequestSchema = z.object({
  challengeId: uuidV7Schema,
  code: z.string().regex(/^\d{4,8}$/),
  deviceId: z.string().min(8).max(128),
});
export type VerifyOtpRequest = z.infer<typeof verifyOtpRequestSchema>;

export const userProfileSchema = z.object({
  id: uuidV7Schema,
  phoneE164: phoneE164Schema,
  email: z.string().email().nullable(),
  firstName: z.string().nullable(),
  lastName: z.string().nullable(),
  dateOfBirth: z.string().date().nullable(),
  countryOfResidence: z.string().length(2),
  kycTier: enumOf(KYC_TIER),
  kycStatus: enumOf(KYC_STATUS),
  status: enumOf(USER_STATUS),
  hasPinSet: z.boolean(),
  /** Allowance gauge. A read cache on the server — never the basis of a
   *  ceiling decision, which is always recomputed under a lock. */
  ceilingLimitXofUnits: minorUnitsSchema,
  ceilingUsedXofUnits: minorUnitsSchema,
  ceilingRemainingXofUnits: minorUnitsSchema,
  ceilingWindowStart: isoDateTimeSchema,
  ceilingWindowEnd: isoDateTimeSchema,
  createdAt: isoDateTimeSchema,
});
export type UserProfile = z.infer<typeof userProfileSchema>;

export const authTokensSchema = z.object({
  accessToken: z.string(),
  refreshToken: z.string(),
  accessTokenExpiresAt: isoDateTimeSchema,
  refreshTokenExpiresAt: isoDateTimeSchema,
  tokenType: z.literal('Bearer'),
});
export type AuthTokens = z.infer<typeof authTokensSchema>;

export const authSessionSchema = z.object({
  tokens: authTokensSchema,
  user: userProfileSchema,
  /** True on first verification of this phone, so the client can route to onboarding. */
  isNewUser: z.boolean(),
});
export type AuthSession = z.infer<typeof authSessionSchema>;

export const refreshTokenRequestSchema = z.object({
  refreshToken: z.string().min(16),
  deviceId: z.string().min(8).max(128),
});
export type RefreshTokenRequest = z.infer<typeof refreshTokenRequestSchema>;

export const setPinRequestSchema = z.object({
  pin: z.string().regex(/^\d{4}$/, 'the fallback PIN is 4 digits'),
});
export type SetPinRequest = z.infer<typeof setPinRequestSchema>;

/**
 * Step-up assertion attached to every financial mutation (architecture.md auth
 * model). The biometric check happens locally on the device; the server records
 * which method was used and binds the assertion to the device and to a nonce it
 * issued, so a replayed assertion is rejected.
 */
export const stepUpAssertionSchema = z.object({
  method: z.enum(['BIOMETRIC', 'PIN']),
  nonce: z.string().min(16),
  deviceId: z.string().min(8).max(128),
  /** Present only for method PIN. */
  pin: z.string().regex(/^\d{4}$/).optional(),
});
export type StepUpAssertion = z.infer<typeof stepUpAssertionSchema>;

export const stepUpNonceResponseSchema = z.object({
  nonce: z.string(),
  expiresAt: isoDateTimeSchema,
});
export type StepUpNonceResponse = z.infer<typeof stepUpNonceResponseSchema>;

export const completeTier1RequestSchema = z.object({
  firstName: z.string().min(1).max(100),
  lastName: z.string().min(1).max(100),
  dateOfBirth: z.string().date(),
  countryOfResidence: z.string().length(2),
  email: z.string().email().optional(),
});
export type CompleteTier1Request = z.infer<typeof completeTier1RequestSchema>;
