import { z } from 'zod';
import { ERROR_CODE, type ErrorCode } from './codes';

/**
 * The unified response envelope mandated by context/code-standards.md.
 * Every endpoint, success or failure, returns exactly this shape.
 */
export const apiMetaSchema = z.object({
  timestamp: z.string().datetime(),
  requestId: z.string(),
  idempotencyKey: z.string().nullable().optional(),
  /** True when this response was replayed from an idempotency record. */
  idempotentReplay: z.boolean().optional(),
});
export type ApiMeta = z.infer<typeof apiMetaSchema>;

export const apiErrorSchema = z.object({
  code: z.enum(Object.values(ERROR_CODE) as [ErrorCode, ...ErrorCode[]]),
  message: z.string(),
  /** Field-level detail for VALIDATION_FAILED. */
  fields: z.record(z.string(), z.array(z.string())).optional(),
  /** Machine-readable payload specific to the code, e.g. the ceiling breakdown. */
  details: z.unknown().optional(),
});
export type ApiError = z.infer<typeof apiErrorSchema>;

/** Builds the zod schema of a successful envelope around a data schema. */
// eslint-disable-next-line @typescript-eslint/explicit-module-boundary-types
export function successEnvelope<T extends z.ZodTypeAny>(data: T) {
  return z.object({
    success: z.literal(true),
    data,
    error: z.null(),
    meta: apiMetaSchema,
  });
}

export const errorEnvelopeSchema = z.object({
  success: z.literal(false),
  data: z.null(),
  error: apiErrorSchema,
  meta: apiMetaSchema,
});

export type SuccessEnvelope<T> = { success: true; data: T; error: null; meta: ApiMeta };
export type ErrorEnvelope = z.infer<typeof errorEnvelopeSchema>;
export type ApiEnvelope<T> = SuccessEnvelope<T> | ErrorEnvelope;

/**
 * Narrowing helper for the clients: lets mobile and admin branch on `success`
 * and get a typed `data` or a typed `error` without casting.
 */
export function isSuccess<T>(envelope: ApiEnvelope<T>): envelope is SuccessEnvelope<T> {
  return envelope.success;
}

/**
 * Detail payload carried by CEILING_EXCEEDED. The mobile app reads
 * `requiredTier` to launch the Tier 2 KYC flow (success criterion #4).
 */
export const ceilingExceededDetailsSchema = z.object({
  limitXofUnits: z.string(),
  usedXofUnits: z.string(),
  remainingXofUnits: z.string(),
  requestedXofUnits: z.string(),
  windowStart: z.string().datetime(),
  windowEnd: z.string().datetime(),
  window: z.enum(['ROLLING_30D', 'CALENDAR_MONTH']),
  currentTier: z.enum(['TIER_0', 'TIER_1', 'TIER_2']),
  requiredTier: z.enum(['TIER_1', 'TIER_2']),
});
export type CeilingExceededDetails = z.infer<typeof ceilingExceededDetailsSchema>;
