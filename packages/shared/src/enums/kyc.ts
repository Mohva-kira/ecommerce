/**
 * Progressive KYC tiering, per project-overview.md and the BCEAO financial
 * inclusion thresholds.
 *
 * TIER_0 is an unverified phone: the ceiling is 0, so no transfer is possible.
 * TIER_1 is the light onboarding (OTP, name, date of birth), capped at
 * 200 000 XOF per month. TIER_2 is full enrolment (ID document + liveness).
 */
export const KYC_TIER = { TIER_0: 'TIER_0', TIER_1: 'TIER_1', TIER_2: 'TIER_2' } as const;
export type KycTier = (typeof KYC_TIER)[keyof typeof KYC_TIER];

export const KYC_STATUS = {
  NONE: 'NONE',
  PENDING: 'PENDING',
  APPROVED: 'APPROVED',
  REJECTED: 'REJECTED',
  EXPIRED: 'EXPIRED',
} as const;
export type KycStatus = (typeof KYC_STATUS)[keyof typeof KYC_STATUS];

export const KYC_DOC_TYPE = {
  CNI: 'CNI',
  PASSPORT: 'PASSPORT',
  RESIDENCE_PERMIT: 'RESIDENCE_PERMIT',
  SELFIE_LIVENESS: 'SELFIE_LIVENESS',
  PROOF_OF_ADDRESS: 'PROOF_OF_ADDRESS',
} as const;
export type KycDocType = (typeof KYC_DOC_TYPE)[keyof typeof KYC_DOC_TYPE];

export const DOC_REVIEW_STATUS = {
  UPLOADED: 'UPLOADED',
  PENDING_REVIEW: 'PENDING_REVIEW',
  APPROVED: 'APPROVED',
  REJECTED: 'REJECTED',
} as const;
export type DocReviewStatus = (typeof DOC_REVIEW_STATUS)[keyof typeof DOC_REVIEW_STATUS];
