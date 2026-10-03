/**
 * The single registry of error codes crossing the API boundary.
 *
 * The three clients (mobile, admin, tests) branch on these codes, never on an
 * HTTP status or a message string. Adding a code here is the only way to
 * introduce a new client-visible failure.
 */
export const ERROR_CODE = {
  // --- Generic ------------------------------------------------------------
  VALIDATION_FAILED: 'VALIDATION_FAILED',
  UNAUTHENTICATED: 'UNAUTHENTICATED',
  FORBIDDEN: 'FORBIDDEN',
  NOT_FOUND: 'NOT_FOUND',
  RATE_LIMITED: 'RATE_LIMITED',
  INTERNAL_ERROR: 'INTERNAL_ERROR',
  SERVICE_TEMPORARILY_UNAVAILABLE: 'SERVICE_TEMPORARILY_UNAVAILABLE',

  // --- Idempotency (architecture.md invariant #1) -------------------------
  IDEMPOTENCY_KEY_REQUIRED: 'IDEMPOTENCY_KEY_REQUIRED',
  INVALID_IDEMPOTENCY_KEY: 'INVALID_IDEMPOTENCY_KEY',
  /** Same key, different body: a client bug mapping two amounts onto one key. */
  IDEMPOTENCY_KEY_REUSE: 'IDEMPOTENCY_KEY_REUSE',
  /** A genuine concurrent duplicate. The client polls the transaction instead. */
  IDEMPOTENT_REQUEST_IN_PROGRESS: 'IDEMPOTENT_REQUEST_IN_PROGRESS',

  // --- Auth ---------------------------------------------------------------
  OTP_INVALID: 'OTP_INVALID',
  OTP_EXPIRED: 'OTP_EXPIRED',
  OTP_MAX_ATTEMPTS: 'OTP_MAX_ATTEMPTS',
  TOKEN_EXPIRED: 'TOKEN_EXPIRED',
  TOKEN_REVOKED: 'TOKEN_REVOKED',
  PIN_INVALID: 'PIN_INVALID',
  PIN_LOCKED: 'PIN_LOCKED',
  /** A financial mutation arrived without a biometric/PIN step-up assertion. */
  STEP_UP_REQUIRED: 'STEP_UP_REQUIRED',
  STEP_UP_INVALID: 'STEP_UP_INVALID',
  TOTP_REQUIRED: 'TOTP_REQUIRED',
  TOTP_INVALID: 'TOTP_INVALID',

  // --- Compliance (architecture.md invariant #4) --------------------------
  /** Carries limit/used/remaining/window and requiredTier so the mobile app can
   *  launch the Tier 2 KYC flow. Success criterion #4. */
  CEILING_EXCEEDED: 'CEILING_EXCEEDED',
  KYC_TIER_INSUFFICIENT: 'KYC_TIER_INSUFFICIENT',
  KYC_PENDING_REVIEW: 'KYC_PENDING_REVIEW',
  /** Deliberately generic toward the client: never disclose a sanctions hit. */
  COMPLIANCE_REJECTED: 'COMPLIANCE_REJECTED',
  COMPLIANCE_UNDER_REVIEW: 'COMPLIANCE_UNDER_REVIEW',
  USER_SUSPENDED: 'USER_SUSPENDED',
  BENEFICIARY_BLOCKED: 'BENEFICIARY_BLOCKED',

  // --- Quote / corridor ---------------------------------------------------
  QUOTE_EXPIRED: 'QUOTE_EXPIRED',
  QUOTE_ALREADY_CONSUMED: 'QUOTE_ALREADY_CONSUMED',
  QUOTE_MISMATCH: 'QUOTE_MISMATCH',
  CORRIDOR_NOT_SUPPORTED: 'CORRIDOR_NOT_SUPPORTED',
  AMOUNT_BELOW_MINIMUM: 'AMOUNT_BELOW_MINIMUM',
  AMOUNT_ABOVE_MAXIMUM: 'AMOUNT_ABOVE_MAXIMUM',
  INVALID_MSISDN: 'INVALID_MSISDN',

  // --- Transaction engine -------------------------------------------------
  /** The FSM refused the transition; the caller's view of the state is stale. */
  INVALID_STATE_TRANSITION: 'INVALID_STATE_TRANSITION',
  TRANSACTION_ALREADY_FINAL: 'TRANSACTION_ALREADY_FINAL',
  PAYIN_DECLINED: 'PAYIN_DECLINED',
  PAYIN_AUTH_EXPIRED: 'PAYIN_AUTH_EXPIRED',
  PAYOUT_REJECTED_BY_OPERATOR: 'PAYOUT_REJECTED_BY_OPERATOR',
  /** Pre-flight float reservation failed: we will not authorize a card we
   *  cannot fund the disbursement for. */
  INSUFFICIENT_FLOAT: 'INSUFFICIENT_FLOAT',
  PROVIDER_UNAVAILABLE: 'PROVIDER_UNAVAILABLE',

  // --- Ledger / admin -----------------------------------------------------
  LEDGER_IMMUTABLE: 'LEDGER_IMMUTABLE',
  LEDGER_UNBALANCED: 'LEDGER_UNBALANCED',
  /** A ledger adjustment or refund needs a second authorized approver. */
  DUAL_CONTROL_REQUIRED: 'DUAL_CONTROL_REQUIRED',
  WEBHOOK_SIGNATURE_INVALID: 'WEBHOOK_SIGNATURE_INVALID',
} as const;

export type ErrorCode = (typeof ERROR_CODE)[keyof typeof ERROR_CODE];
