/**
 * Runtime validation for `/admin/v1` request bodies and queries.
 *
 * The TYPES of these payloads live in `@corridor/shared` (`admin-api.types.ts`) and are
 * shared with the admin client. Zod schemas are declared here, and each is bound to its
 * shared type with `satisfies z.ZodType<...>` so a field added to the contract but not to
 * the validator (or the reverse) fails to compile. Without that binding, the validator
 * and the type would be two statements of the same shape that drift apart silently.
 */
import { z } from 'zod';
import {
  ADMIN_ROLE_VALUES,
  CURRENCY_VALUES,
  KYC_TIER,
  LEDGER_ACCOUNT_CODE,
  SCREENING_DECISION,
  TX_STATUS_VALUES,
  zodEnumOf,
  type AdminRole,
  type ApprovalDecisionRequest,
  type CreateAdminRequest,
  type DlqBulkReplayRequest,
  type DlqDiscardRequest,
  type KycApproveRequest,
  type KycRejectRequest,
  type KycTierChangeRequest,
  type UpdateAdminRolesRequest,
  type UserBlockRequest,
} from '@corridor/shared';

const uuid = z.string().uuid();
/** A written justification must be real text, not a space or a single character. */
const justification = z.string().trim().min(10, 'a written justification of at least 10 characters is required').max(2_000);
const note = z.string().trim().min(3).max(2_000);
const minorUnits = z.string().regex(/^(0|[1-9]\d{0,24})$/);
const roleSchema = z.enum(ADMIN_ROLE_VALUES as unknown as [AdminRole, ...AdminRole[]]);

export const pagination = {
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
};

/* --- KYC -------------------------------------------------------------------- */

export const kycReviewQuerySchema = z
  .object({
    ...pagination,
    reviewStatus: z.enum(['UPLOADED', 'PENDING_REVIEW', 'APPROVED', 'REJECTED']).optional(),
    tier: zodEnumOf(KYC_TIER).optional(),
  })
  .strict();

export const kycApproveSchema = z
  .object({ grantedTier: zodEnumOf(KYC_TIER), note })
  .strict() satisfies z.ZodType<KycApproveRequest>;

export const kycRejectSchema = z
  .object({ reason: justification, rejectedDocumentIds: z.array(uuid).max(20) })
  .strict() satisfies z.ZodType<KycRejectRequest>;

export const kycTierChangeSchema = z
  .object({ targetTier: zodEnumOf(KYC_TIER), justification })
  .strict() satisfies z.ZodType<KycTierChangeRequest>;

/* --- AML -------------------------------------------------------------------- */

export const amlQuerySchema = z
  .object({
    ...pagination,
    decision: zodEnumOf(SCREENING_DECISION).optional(),
    screeningType: z.enum(['SENDER', 'BENEFICIARY']).optional(),
    minScore: z.coerce.number().int().min(0).max(100).optional(),
  })
  .strict();

export const amlDecisionSchema = z
  .object({ decision: z.enum(['CLEAR', 'CONFIRMED_MATCH']), note: justification })
  .strict();

export const userBlockSchema = z
  .object({ status: z.enum(['SUSPENDED', 'CLOSED']), reason: justification })
  .strict() satisfies z.ZodType<UserBlockRequest>;

/* --- Transactions ------------------------------------------------------------ */

export const transactionSearchSchema = z
  .object({
    ...pagination,
    status: z.enum(TX_STATUS_VALUES as unknown as [string, ...string[]]).optional(),
    senderPhone: z.string().max(20).optional(),
    beneficiaryMsisdn: z.string().max(20).optional(),
    reference: z.string().max(40).optional(),
    payInRef: z.string().max(120).optional(),
    payOutRef: z.string().max(120).optional(),
    minEurCents: minorUnits.optional(),
    maxEurCents: minorUnits.optional(),
    from: z.string().datetime().optional(),
    to: z.string().datetime().optional(),
  })
  .strict();

export const resolveSchema = z
  .object({
    resolution: z.enum(['CONFIRM_PAYOUT', 'DECLARE_REJECTED']),
    operatorReference: z.string().trim().min(1).max(120).nullable(),
    justification,
  })
  .strict();

export const refundSchema = z
  .object({
    amountEurCents: minorUnits,
    justification,
    idempotencyKey: z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i),
  })
  .strict();

/* --- Ledger ----------------------------------------------------------------- */

export const ledgerEntryQuerySchema = z
  .object({
    ...pagination,
    currency: zodEnumOf({ EUR: 'EUR', XOF: 'XOF' }).optional(),
    kind: z.string().max(40).optional(),
    from: z.string().datetime().optional(),
    to: z.string().datetime().optional(),
  })
  .strict();

export const ledgerAdjustmentSchema = z
  .object({
    currency: z.enum(CURRENCY_VALUES as unknown as ['EUR', 'XOF']),
    lines: z
      .array(
        z
          .object({
            accountCode: zodEnumOf(LEDGER_ACCOUNT_CODE),
            direction: z.enum(['DEBIT', 'CREDIT']),
            amountMinorUnits: minorUnits,
          })
          .strict(),
      )
      .min(2)
      .max(20),
    memo: z.string().trim().min(3).max(300),
    justification,
    idempotencyKey: z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i),
  })
  .strict();

/* --- Ops -------------------------------------------------------------------- */

export const dlqQuerySchema = z
  .object({ ...pagination, jobName: z.string().max(80).optional() })
  .strict();

export const dlqBulkReplaySchema = z
  .object({ jobIds: z.array(z.string().min(1).max(200)).min(1).max(100) })
  .strict() satisfies z.ZodType<DlqBulkReplayRequest>;

export const dlqDiscardSchema = z
  .object({ reason: justification })
  .strict() satisfies z.ZodType<DlqDiscardRequest>;

/* --- Treasury ---------------------------------------------------------------- */

export const floatHistoryQuerySchema = z
  .object({ days: z.coerce.number().int().min(1).max(180).default(30) })
  .strict();

export const floatTopUpSchema = z
  .object({
    amountMinorUnits: minorUnits,
    currency: z.literal('XOF'),
    bankReference: z.string().trim().min(3).max(120),
    valueDate: z.string().date(),
    note,
    idempotencyKey: z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i),
  })
  .strict();

/* --- Audit / approvals / admins --------------------------------------------- */

export const auditQuerySchema = z
  .object({
    ...pagination,
    entityType: z.string().max(60).optional(),
    entityId: z.string().max(200).optional(),
    actorId: uuid.optional(),
    action: z.string().max(80).optional(),
    from: z.string().datetime().optional(),
    to: z.string().datetime().optional(),
  })
  .strict();

export const approvalQuerySchema = z
  .object({
    ...pagination,
    status: z.enum(['PENDING', 'APPROVED', 'REJECTED', 'EXECUTED', 'FAILED']).optional(),
  })
  .strict();

export const approvalDecisionSchema = z
  .object({ note })
  .strict() satisfies z.ZodType<ApprovalDecisionRequest>;

export const createAdminSchema = z
  .object({
    email: z.string().email().max(254),
    displayName: z.string().trim().min(2).max(120),
    roles: z.array(roleSchema).min(1).max(6),
  })
  .strict() satisfies z.ZodType<CreateAdminRequest>;

export const updateAdminRolesSchema = z
  .object({ roles: z.array(roleSchema).min(1).max(6) })
  .strict() satisfies z.ZodType<UpdateAdminRolesRequest>;
