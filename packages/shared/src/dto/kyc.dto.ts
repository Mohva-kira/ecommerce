import { z } from 'zod';
import { zodEnumOf } from './zod-enum';
import { DOC_REVIEW_STATUS, KYC_DOC_TYPE, KYC_STATUS, KYC_TIER } from '../enums/kyc';
import { isoDateTimeSchema, uuidV7Schema } from './primitives';


/**
 * Document upload is a two-step flow: the client asks for a presigned URL, then
 * PUTs the bytes straight to object storage. Document bytes never transit the API
 * and are never stored in Postgres (architecture.md storage model) — the database
 * keeps only a storage key and a sha256.
 */
export const requestUploadUrlRequestSchema = z.object({
  type: zodEnumOf(KYC_DOC_TYPE),
  mimeType: z.enum(['image/jpeg', 'image/png', 'image/heic', 'application/pdf']),
  sizeBytes: z.number().int().positive().max(15 * 1024 * 1024),
  /** Computed client-side; the server verifies it after the upload completes. */
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
});
export type RequestUploadUrlRequest = z.infer<typeof requestUploadUrlRequestSchema>;

export const requestUploadUrlResponseSchema = z.object({
  documentId: uuidV7Schema,
  uploadUrl: z.string().url(),
  method: z.literal('PUT'),
  headers: z.record(z.string(), z.string()),
  expiresAt: isoDateTimeSchema,
});
export type RequestUploadUrlResponse = z.infer<typeof requestUploadUrlResponseSchema>;

export const confirmUploadRequestSchema = z.object({ documentId: uuidV7Schema });
export type ConfirmUploadRequest = z.infer<typeof confirmUploadRequestSchema>;

export const kycDocumentSchema = z.object({
  id: uuidV7Schema,
  type: zodEnumOf(KYC_DOC_TYPE),
  reviewStatus: zodEnumOf(DOC_REVIEW_STATUS),
  rejectionReason: z.string().nullable(),
  reviewedAt: isoDateTimeSchema.nullable(),
  createdAt: isoDateTimeSchema,
});
export type KycDocument = z.infer<typeof kycDocumentSchema>;

export const kycStatusResponseSchema = z.object({
  tier: zodEnumOf(KYC_TIER),
  status: zodEnumOf(KYC_STATUS),
  documents: z.array(kycDocumentSchema),
  /** Which document types are still missing to reach the requested tier. */
  missingDocumentTypes: z.array(zodEnumOf(KYC_DOC_TYPE)),
  canRequestTier2: z.boolean(),
});
export type KycStatusResponse = z.infer<typeof kycStatusResponseSchema>;

export const requestTier2RequestSchema = z.object({
  documentIds: z.array(uuidV7Schema).min(1).max(5),
});
export type RequestTier2Request = z.infer<typeof requestTier2RequestSchema>;
