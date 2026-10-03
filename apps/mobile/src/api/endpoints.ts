/**
 * Every endpoint the mobile app calls, in one place, each bound to the zod schema
 * that validates its response.
 *
 * Keeping the paths here rather than inline in hooks means the BFF's surface is
 * reviewable as a list, and a path typo is a single-file fix. The response schemas all
 * come from `@corridor/shared` — none is redeclared.
 */
import {
  authSessionSchema,
  authTokensSchema,
  beneficiarySchema,
  corridorLimitsSchema,
  kycStatusResponseSchema,
  kycDocumentSchema,
  paginatedSchema,
  quoteSchema,
  requestOtpResponseSchema,
  requestUploadUrlResponseSchema,
  stepUpNonceResponseSchema,
  transferSchema,
  transferReceiptSchema,
  createTransferResponseSchema,
  userProfileSchema,
} from '@corridor/shared';
import type {
  AuthSession,
  AuthTokens,
  Beneficiary,
  CorridorLimits,
  CreateBeneficiaryRequest,
  CreateQuoteRequest,
  CreateTransferRequest,
  CreateTransferResponse,
  CompleteTier1Request,
  KycDocument,
  KycStatusResponse,
  PayoutCountry,
  PayoutOperator,
  Quote,
  RequestOtpRequest,
  RequestUploadUrlRequest,
  RequestUploadUrlResponse,
  SetPinRequest,
  StepUpNonceResponse,
  Transfer,
  TransferReceipt,
  UserProfile,
  VerifyOtpRequest,
} from '@corridor/shared';
import { z } from 'zod';
import { request } from './http-client';

const API = '/api/v1';

const transferPageSchema = paginatedSchema(transferSchema);
export type TransferPage = z.infer<typeof transferPageSchema>;

const emptySchema = z.object({}).passthrough();

export const authApi = {
  requestOtp: (body: RequestOtpRequest) =>
    request({
      method: 'POST',
      path: `${API}/auth/otp/request`,
      schema: requestOtpResponseSchema,
      body,
      anonymous: true,
    }),

  verifyOtp: (body: VerifyOtpRequest): Promise<AuthSession> =>
    request({
      method: 'POST',
      path: `${API}/auth/otp/verify`,
      schema: authSessionSchema,
      body,
      anonymous: true,
    }),

  refresh: (body: { refreshToken: string; deviceId: string }): Promise<{ tokens: AuthTokens }> =>
    request({
      method: 'POST',
      path: `${API}/auth/refresh`,
      schema: z.object({ tokens: authTokensSchema }),
      body,
      anonymous: true,
    }),

  logout: () => request({ method: 'POST', path: `${API}/auth/logout`, schema: emptySchema }),

  me: (): Promise<UserProfile> =>
    request({ path: `${API}/users/me`, schema: userProfileSchema }),

  completeTier1: (body: CompleteTier1Request): Promise<UserProfile> =>
    request({ method: 'POST', path: `${API}/users/me/tier1`, schema: userProfileSchema, body }),

  setPin: (body: SetPinRequest) =>
    request({ method: 'POST', path: `${API}/auth/pin`, schema: emptySchema, body }),

  /**
   * A server-issued nonce the step-up assertion is bound to. Without it a captured
   * assertion could be replayed; `stepUpAssertionSchema` requires it for that reason.
   */
  stepUpNonce: (): Promise<StepUpNonceResponse> =>
    request({ method: 'POST', path: `${API}/auth/step-up/nonce`, schema: stepUpNonceResponseSchema }),
};

export const quoteApi = {
  create: (body: CreateQuoteRequest): Promise<Quote> =>
    request({ method: 'POST', path: `${API}/quotes`, schema: quoteSchema, body }),

  corridorLimits: (country: PayoutCountry, operator: PayoutOperator): Promise<CorridorLimits> =>
    request({
      path: `${API}/corridors/${country}/${operator}/limits`,
      schema: corridorLimitsSchema,
    }),
};

export const beneficiaryApi = {
  list: (): Promise<Beneficiary[]> =>
    request({ path: `${API}/beneficiaries`, schema: z.array(beneficiarySchema) }),

  create: (body: CreateBeneficiaryRequest, idempotencyKey: string): Promise<Beneficiary> =>
    request({
      method: 'POST',
      path: `${API}/beneficiaries`,
      schema: beneficiarySchema,
      body,
      idempotencyKey,
    }),
};

export const transferApi = {
  /**
   * Initiates the transfer. The `Idempotency-Key` is the UUIDv7 minted when the
   * conversational flow started and is reused verbatim on every retry — that is what
   * makes success criterion #2 hold across a repeated tap or a dropped connection.
   */
  create: (body: CreateTransferRequest, idempotencyKey: string): Promise<CreateTransferResponse> =>
    request({
      method: 'POST',
      path: `${API}/transfers`,
      schema: createTransferResponseSchema,
      body,
      idempotencyKey,
    }),

  get: (id: string): Promise<Transfer> =>
    request({ path: `${API}/transfers/${id}`, schema: transferSchema }),

  receipt: (id: string): Promise<TransferReceipt> =>
    request({ path: `${API}/transfers/${id}/receipt`, schema: transferReceiptSchema }),

  list: (params: { cursor?: string; limit?: number }): Promise<TransferPage> =>
    request({
      path: `${API}/transfers`,
      schema: transferPageSchema,
      query: { cursor: params.cursor, limit: params.limit ?? 20 },
    }),

  /**
   * Stub pay-in confirmation. The STUB provider has no payment sheet, so the client
   * confirms with the token the server handed back in `nextAction`.
   */
  confirmStubPayIn: (id: string, confirmToken: string, idempotencyKey: string): Promise<Transfer> =>
    request({
      method: 'POST',
      path: `${API}/transfers/${id}/payin/confirm`,
      schema: transferSchema,
      body: { confirmToken },
      idempotencyKey,
    }),
};

export const kycApi = {
  status: (): Promise<KycStatusResponse> =>
    request({ path: `${API}/kyc/status`, schema: kycStatusResponseSchema }),

  requestUploadUrl: (body: RequestUploadUrlRequest): Promise<RequestUploadUrlResponse> =>
    request({
      method: 'POST',
      path: `${API}/kyc/documents/upload-url`,
      schema: requestUploadUrlResponseSchema,
      body,
    }),

  confirmUpload: (documentId: string): Promise<KycDocument> =>
    request({
      method: 'POST',
      path: `${API}/kyc/documents/confirm`,
      schema: kycDocumentSchema,
      body: { documentId },
    }),

  requestTier2: (documentIds: string[], idempotencyKey: string): Promise<KycStatusResponse> =>
    request({
      method: 'POST',
      path: `${API}/kyc/tier2`,
      schema: kycStatusResponseSchema,
      body: { documentIds },
      idempotencyKey,
    }),
};
