import { z } from 'zod';
import { zodEnumOf } from './zod-enum';
import { PAYOUT_COUNTRY, PAYOUT_OPERATOR } from '../enums/corridor';
import { TX_STATUS } from '../enums/transaction-status';
import { stepUpAssertionSchema } from './auth.dto';
import {
  isoDateTimeSchema,
  minorUnitsSchema,
  msisdnSchema,
  paginationQuerySchema,
  uuidV7Schema,
} from './primitives';


/**
 * Transfer initiation. Requires the `Idempotency-Key` header (UUIDv7) and a
 * step-up assertion; neither is part of the body, so the guard can reject before
 * the handler runs.
 *
 * The body carries no amounts: everything is derived from the server-held quote.
 * A client cannot ask to send a different amount than the one it was shown.
 */
export const createTransferRequestSchema = z.object({
  quoteId: uuidV7Schema,
  /** Either an existing beneficiary, or a new one created inline. */
  beneficiaryId: uuidV7Schema.optional(),
  newBeneficiary: z
    .object({
      fullName: z.string().min(2).max(140),
      msisdnE164: msisdnSchema,
      operator: zodEnumOf(PAYOUT_OPERATOR),
      country: zodEnumOf(PAYOUT_COUNTRY),
      saveToContacts: z.boolean().default(true),
    })
    .optional(),
  stepUp: stepUpAssertionSchema,
  /** Where the provider sends the user back after a 3DS challenge. */
  returnUrl: z.string().url().optional(),
})
  // Strict: an unknown key is a client bug. The request carries no amounts by design,
  // so a client sending `amountEurCents` here believes it is choosing the amount, and
  // silently ignoring it would hide that misunderstanding.
  .strict()
  .refine(
    (v) => (v.beneficiaryId === undefined) !== (v.newBeneficiary === undefined),
    { message: 'provide exactly one of beneficiaryId or newBeneficiary' },
  );
export type CreateTransferRequest = z.infer<typeof createTransferRequestSchema>;

/**
 * What the client must do next. Modelled as a discriminated union rather than a
 * set of nullable fields, so an unhandled case is a compile error.
 */
export const payInActionSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('NONE') }),
  z.object({
    kind: z.literal('CONFIRM_PAYMENT'),
    provider: z.literal('STRIPE'),
    clientSecret: z.string(),
    publishableKey: z.string(),
  }),
  z.object({
    kind: z.literal('REDIRECT_3DS'),
    url: z.string().url(),
    returnUrl: z.string().url(),
  }),
  z.object({
    /** Stub provider only: the client confirms with no real payment sheet. */
    kind: z.literal('STUB_CONFIRM'),
    confirmToken: z.string(),
  }),
]);
export type PayInAction = z.infer<typeof payInActionSchema>;

export const transferSchema = z.object({
  id: uuidV7Schema,
  /** Human-facing reference printed on the receipt. */
  reference: z.string(),
  status: zodEnumOf(TX_STATUS),
  statusChangedAt: isoDateTimeSchema,
  grossEurCents: minorUnitsSchema,
  feeEurCents: minorUnitsSchema,
  principalEurCents: minorUnitsSchema,
  payoutXofUnits: minorUnitsSchema,
  parityDisplay: z.string(),
  beneficiary: z.object({
    /** Snapshot taken at execution time: a later edit of the contact must not
     *  rewrite what was actually sent. */
    fullName: z.string(),
    msisdnE164: msisdnSchema,
    operator: zodEnumOf(PAYOUT_OPERATOR),
    country: zodEnumOf(PAYOUT_COUNTRY),
  }),
  /** Operator reference, available once the disbursement is accepted. */
  payOutRef: z.string().nullable(),
  failureCode: z.string().nullable(),
  failureMessage: z.string().nullable(),
  createdAt: isoDateTimeSchema,
  completedAt: isoDateTimeSchema.nullable(),
});
export type Transfer = z.infer<typeof transferSchema>;

export const createTransferResponseSchema = z.object({
  transfer: transferSchema,
  nextAction: payInActionSchema,
});
export type CreateTransferResponse = z.infer<typeof createTransferResponseSchema>;

export const listTransfersQuerySchema = paginationQuerySchema.extend({
  status: zodEnumOf(TX_STATUS).optional(),
  from: isoDateTimeSchema.optional(),
  to: isoDateTimeSchema.optional(),
});
export type ListTransfersQuery = z.infer<typeof listTransfersQuerySchema>;

/** Receipt, rendered in-app and attached to notifications. */
export const transferReceiptSchema = z.object({
  transfer: transferSchema,
  /** Fee breakdown, itemized: project-overview.md requires transparent fees. */
  breakdown: z.array(
    z.object({
      label: z.string(),
      amount: minorUnitsSchema,
      currency: z.enum(['EUR', 'XOF']),
      kind: z.enum(['DEBIT', 'FEE', 'CONVERTED', 'CREDITED', 'ROUNDING']),
    }),
  ),
  parityDisplay: z.string(),
  issuedAt: isoDateTimeSchema,
});
export type TransferReceipt = z.infer<typeof transferReceiptSchema>;
