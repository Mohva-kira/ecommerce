-- CreateEnum
CREATE TYPE "KycTier" AS ENUM ('TIER_0', 'TIER_1', 'TIER_2');

-- CreateEnum
CREATE TYPE "KycStatus" AS ENUM ('NONE', 'PENDING', 'APPROVED', 'REJECTED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "KycDocType" AS ENUM ('CNI', 'PASSPORT', 'RESIDENCE_PERMIT', 'SELFIE_LIVENESS', 'PROOF_OF_ADDRESS');

-- CreateEnum
CREATE TYPE "DocReviewStatus" AS ENUM ('UPLOADED', 'PENDING_REVIEW', 'APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "UserStatus" AS ENUM ('ACTIVE', 'SUSPENDED', 'CLOSED');

-- CreateEnum
CREATE TYPE "PayoutOperator" AS ENUM ('ORANGE_MONEY', 'MTN_MOMO', 'WAVE', 'MOOV');

-- CreateEnum
CREATE TYPE "PayoutCountry" AS ENUM ('CI', 'SN', 'BF', 'ML', 'TG', 'BJ', 'NE', 'GW');

-- CreateEnum
CREATE TYPE "Currency" AS ENUM ('EUR', 'XOF');

-- CreateEnum
CREATE TYPE "TxStatus" AS ENUM ('DRAFT', 'COMPLIANCE_PENDING', 'COMPLIANCE_REJECTED', 'AWAITING_PAYIN_AUTH', 'PAYIN_RESERVED', 'PAYIN_FAILED', 'PAYOUT_QUEUED', 'PAYOUT_DISPATCHED', 'PAYOUT_CONFIRMED', 'PAYIN_CAPTURING', 'COMPLETED', 'PAYOUT_REJECTED', 'PAYIN_VOIDING', 'REVERSED', 'REFUND_PENDING', 'REFUNDED', 'PAYOUT_UNKNOWN', 'RECONCILIATION_REQUIRED', 'EXPIRED', 'CAPTURE_FAILED');

-- CreateEnum
CREATE TYPE "ComplianceStatus" AS ENUM ('NOT_CHECKED', 'CLEAR', 'UNDER_REVIEW', 'REJECTED');

-- CreateEnum
CREATE TYPE "ScreeningType" AS ENUM ('SENDER', 'BENEFICIARY');

-- CreateEnum
CREATE TYPE "ScreeningDecision" AS ENUM ('CLEAR', 'POTENTIAL_MATCH', 'CONFIRMED_MATCH', 'ERROR');

-- CreateEnum
CREATE TYPE "ScreeningList" AS ENUM ('UN', 'OFAC', 'EU_CFSP', 'BCEAO', 'INTERNAL_BLOCKLIST', 'PEP');

-- CreateEnum
CREATE TYPE "ComplianceHoldStatus" AS ENUM ('ACTIVE', 'SETTLED', 'RELEASED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "LedgerAccountCode" AS ENUM ('PAYIN_AUTH_SUSPENSE', 'STRIPE_RECEIVABLE', 'BANK_EUR', 'USER_LIABILITY', 'FEE_REVENUE', 'FX_CLEARING', 'PSP_FEE_EXPENSE', 'PAYIN_WRITEOFF', 'PREFUND_FLOAT', 'PARTNER_RECEIVABLE', 'FX_ROUNDING', 'OPERATOR_FEE_EXPENSE');

-- CreateEnum
CREATE TYPE "LedgerAccountType" AS ENUM ('ASSET', 'LIABILITY', 'REVENUE', 'EXPENSE', 'CLEARING');

-- CreateEnum
CREATE TYPE "LedgerDirection" AS ENUM ('DEBIT', 'CREDIT');

-- CreateEnum
CREATE TYPE "LedgerEntryType" AS ENUM ('NORMAL', 'REVERSAL', 'ADJUSTMENT');

-- CreateEnum
CREATE TYPE "LedgerTxKind" AS ENUM ('PAYIN_RESERVE', 'PAYOUT_DISPATCH', 'PAYOUT_CONFIRM', 'PAYIN_CAPTURE', 'PAYIN_VOID', 'PAYOUT_REVERSE', 'REFUND', 'CAPTURE_WRITEOFF', 'FLOAT_TOPUP', 'STRIPE_SETTLEMENT', 'FX_ROUNDING_SWEEP', 'MANUAL_ADJUSTMENT');

-- CreateEnum
CREATE TYPE "PayInProviderKind" AS ENUM ('STRIPE_CARD', 'STRIPE_PISP', 'STUB');

-- CreateEnum
CREATE TYPE "PayOutProviderKind" AS ENUM ('ORANGE_MONEY_DIRECT', 'HUB2', 'BIZAO', 'STUB');

-- CreateEnum
CREATE TYPE "WebhookSource" AS ENUM ('STRIPE', 'ORANGE_MONEY', 'HUB2', 'BIZAO', 'STUB');

-- CreateEnum
CREATE TYPE "WebhookStatus" AS ENUM ('RECEIVED', 'PROCESSED', 'IGNORED', 'FAILED');

-- CreateEnum
CREATE TYPE "IdemStatus" AS ENUM ('IN_FLIGHT', 'COMPLETED', 'FAILED');

-- CreateEnum
CREATE TYPE "AdminRole" AS ENUM ('COMPLIANCE_ANALYST', 'COMPLIANCE_OFFICER', 'TREASURY_OPS', 'SUPPORT_AGENT', 'ADMIN_SUPER', 'READ_ONLY_AUDITOR');

-- CreateEnum
CREATE TYPE "ComplianceWindow" AS ENUM ('ROLLING_30D', 'CALENDAR_MONTH');

-- CreateEnum
CREATE TYPE "ReconciliationRunKind" AS ENUM ('PAYOUT_UNKNOWN_SWEEP', 'LEDGER_VS_PROVIDER', 'FLOAT_SNAPSHOT');

-- CreateEnum
CREATE TYPE "ReconciliationRunStatus" AS ENUM ('RUNNING', 'COMPLETED', 'FAILED');

-- CreateTable
CREATE TABLE "users" (
    "id" TEXT NOT NULL,
    "phone_e164" TEXT NOT NULL,
    "email" TEXT,
    "first_name" TEXT,
    "last_name" TEXT,
    "date_of_birth" DATE,
    "country_of_residence" CHAR(2) NOT NULL DEFAULT 'FR',
    "status" "UserStatus" NOT NULL DEFAULT 'ACTIVE',
    "kyc_tier" "KycTier" NOT NULL DEFAULT 'TIER_0',
    "kyc_status" "KycStatus" NOT NULL DEFAULT 'NONE',
    "pin_hash" TEXT,
    "pin_failed_attempts" INTEGER NOT NULL DEFAULT 0,
    "pin_locked_until" TIMESTAMP(3),
    "cumul_xof_units" BIGINT NOT NULL DEFAULT 0,
    "cumul_recomputed_at" TIMESTAMP(3),
    "legal_hold" BOOLEAN NOT NULL DEFAULT false,
    "legal_hold_reason" TEXT,
    "erased_at" TIMESTAMP(3),
    "is_blocked" BOOLEAN NOT NULL DEFAULT false,
    "blocked_reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_devices" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "device_id" TEXT NOT NULL,
    "label" TEXT,
    "platform" TEXT,
    "last_seen_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revoked_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_devices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "refresh_tokens" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "token_hash" TEXT NOT NULL,
    "device_id" TEXT NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "revoked_at" TIMESTAMP(3),
    "rotated_to" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "refresh_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "otp_challenges" (
    "id" TEXT NOT NULL,
    "user_id" TEXT,
    "phone_e164" TEXT NOT NULL,
    "code_hash" TEXT NOT NULL,
    "device_id" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "max_attempts" INTEGER NOT NULL DEFAULT 5,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "consumed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "otp_challenges_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "step_up_nonces" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "nonce" TEXT NOT NULL,
    "device_id" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "consumed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "step_up_nonces_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "kyc_documents" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "type" "KycDocType" NOT NULL,
    "review_status" "DocReviewStatus" NOT NULL DEFAULT 'UPLOADED',
    "storage_key" TEXT NOT NULL,
    "sha256" TEXT NOT NULL,
    "mime_type" TEXT NOT NULL,
    "size_bytes" BIGINT NOT NULL,
    "uploaded_at" TIMESTAMP(3),
    "reviewed_by_admin_id" TEXT,
    "reviewed_at" TIMESTAMP(3),
    "rejection_reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "kyc_documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "beneficiaries" (
    "id" TEXT NOT NULL,
    "owner_id" TEXT NOT NULL,
    "full_name" TEXT NOT NULL,
    "msisdn_e164" TEXT NOT NULL,
    "operator" "PayoutOperator" NOT NULL,
    "country" "PayoutCountry" NOT NULL,
    "nickname" TEXT,
    "last_used_at" TIMESTAMP(3),
    "use_count" INTEGER NOT NULL DEFAULT 0,
    "is_blocked" BOOLEAN NOT NULL DEFAULT false,
    "blocked_reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "beneficiaries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fee_rules" (
    "id" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "country" "PayoutCountry",
    "operator" "PayoutOperator",
    "min_eur_cents" BIGINT NOT NULL,
    "max_eur_cents" BIGINT,
    "fixed_fee_eur_cents" BIGINT NOT NULL DEFAULT 0,
    "percent_bps" INTEGER NOT NULL DEFAULT 0,
    "min_fee_eur_cents" BIGINT NOT NULL DEFAULT 0,
    "max_fee_eur_cents" BIGINT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "effective_from" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "effective_to" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "fee_rules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payout_limits" (
    "id" TEXT NOT NULL,
    "country" "PayoutCountry" NOT NULL,
    "operator" "PayoutOperator" NOT NULL,
    "min_payout_xof_units" BIGINT NOT NULL,
    "max_payout_xof_units" BIGINT NOT NULL,
    "operator_fee_xof_units" BIGINT NOT NULL DEFAULT 0,
    "estimated_delivery_seconds" INTEGER NOT NULL DEFAULT 30,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payout_limits_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "quotes" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "gross_eur_cents" BIGINT NOT NULL,
    "fee_eur_cents" BIGINT NOT NULL,
    "principal_eur_cents" BIGINT NOT NULL,
    "payout_xof_units" BIGINT NOT NULL,
    "parity_num" BIGINT NOT NULL,
    "parity_den" BIGINT NOT NULL,
    "residual_num" BIGINT NOT NULL,
    "residual_den" BIGINT NOT NULL,
    "country" "PayoutCountry" NOT NULL,
    "operator" "PayoutOperator" NOT NULL,
    "fee_rule_version" INTEGER NOT NULL,
    "estimated_delivery_seconds" INTEGER NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "consumed_at" TIMESTAMP(3),
    "consumed_by_tx_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "quotes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "transactions" (
    "id" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "sender_id" TEXT NOT NULL,
    "beneficiary_id" TEXT,
    "quote_id" TEXT NOT NULL,
    "status" "TxStatus" NOT NULL DEFAULT 'DRAFT',
    "status_changed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "fsm_version" INTEGER NOT NULL DEFAULT 0,
    "idempotency_key" TEXT NOT NULL,
    "beneficiary_snapshot" JSONB NOT NULL,
    "gross_eur_cents" BIGINT NOT NULL,
    "fee_eur_cents" BIGINT NOT NULL,
    "principal_eur_cents" BIGINT NOT NULL,
    "payout_xof_units" BIGINT NOT NULL,
    "parity_num" BIGINT NOT NULL,
    "parity_den" BIGINT NOT NULL,
    "payin_provider" "PayInProviderKind" NOT NULL,
    "payin_intent_ref" TEXT,
    "payin_charge_ref" TEXT,
    "payin_refund_ref" TEXT,
    "payin_authorized_at" TIMESTAMP(3),
    "payin_captured_at" TIMESTAMP(3),
    "payin_voided_at" TIMESTAMP(3),
    "payin_refunded_at" TIMESTAMP(3),
    "payin_auth_expires_at" TIMESTAMP(3),
    "payout_provider" "PayOutProviderKind",
    "payout_ref" TEXT,
    "payout_provider_request_id" TEXT,
    "payout_dispatched_at" TIMESTAMP(3),
    "payout_confirmed_at" TIMESTAMP(3),
    "payout_rejected_at" TIMESTAMP(3),
    "payout_poll_attempts" INTEGER NOT NULL DEFAULT 0,
    "failure_code" TEXT,
    "failure_message" TEXT,
    "compliance_status" "ComplianceStatus" NOT NULL DEFAULT 'NOT_CHECKED',
    "compliance_checked_at" TIMESTAMP(3),
    "counts_toward_ceiling_at" TIMESTAMP(3),
    "reconciled_at" TIMESTAMP(3),
    "reconciliation_note" TEXT,
    "reconciled_by_admin_id" TEXT,
    "last_provider_status" TEXT,
    "last_provider_polled_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "completed_at" TIMESTAMP(3),

    CONSTRAINT "transactions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "transaction_status_history" (
    "id" TEXT NOT NULL,
    "tx_id" TEXT NOT NULL,
    "from_status" "TxStatus",
    "to_status" "TxStatus" NOT NULL,
    "fsm_version" INTEGER NOT NULL,
    "driver" TEXT NOT NULL,
    "reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "transaction_status_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ledger_accounts" (
    "id" TEXT NOT NULL,
    "code" "LedgerAccountCode" NOT NULL,
    "currency" "Currency" NOT NULL,
    "type" "LedgerAccountType" NOT NULL,
    "subject_user_id" TEXT,
    "subject_key" TEXT NOT NULL DEFAULT 'GLOBAL',
    "normal_balance" "LedgerDirection" NOT NULL,
    "label" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ledger_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ledger_transactions" (
    "id" TEXT NOT NULL,
    "tx_id" TEXT,
    "kind" "LedgerTxKind" NOT NULL,
    "reverses_ledger_tx_id" TEXT,
    "description" TEXT,
    "metadata" JSONB,
    "posted_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ledger_transactions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ledger_entries" (
    "id" TEXT NOT NULL,
    "ledger_transaction_id" TEXT NOT NULL,
    "account_id" TEXT NOT NULL,
    "direction" "LedgerDirection" NOT NULL,
    "amount" BIGINT NOT NULL,
    "currency" "Currency" NOT NULL,
    "entry_type" "LedgerEntryType" NOT NULL DEFAULT 'NORMAL',
    "subject_user_id" TEXT,
    "memo" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ledger_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fx_rounding_accruals" (
    "id" TEXT NOT NULL,
    "tx_id" TEXT,
    "numerator" BIGINT NOT NULL,
    "denominator" BIGINT NOT NULL,
    "swept_at" TIMESTAMP(3),
    "swept_ledger_tx_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "fx_rounding_accruals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "idempotency_records" (
    "id" TEXT NOT NULL,
    "scope" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "status" "IdemStatus" NOT NULL DEFAULT 'IN_FLIGHT',
    "request_hash" TEXT NOT NULL,
    "response_status" INTEGER,
    "response_body" JSONB,
    "resource_id" TEXT,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMP(3),

    CONSTRAINT "idempotency_records_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "aml_screenings" (
    "id" TEXT NOT NULL,
    "tx_id" TEXT,
    "user_id" TEXT,
    "type" "ScreeningType" NOT NULL,
    "subject_name" TEXT NOT NULL,
    "subject_msisdn" TEXT,
    "decision" "ScreeningDecision" NOT NULL,
    "score_bps" INTEGER NOT NULL DEFAULT 0,
    "lists_hit" "ScreeningList"[],
    "matched_entry_ids" TEXT[],
    "list_version" TEXT,
    "is_gating" BOOLEAN NOT NULL DEFAULT true,
    "provider" TEXT,
    "raw_response" JSONB,
    "reviewed_by_admin_id" TEXT,
    "reviewed_at" TIMESTAMP(3),
    "review_decision" TEXT,
    "review_note" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "aml_screenings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sanctions_list_entries" (
    "id" TEXT NOT NULL,
    "list" "ScreeningList" NOT NULL,
    "external_id" TEXT NOT NULL,
    "full_name" TEXT NOT NULL,
    "normalized_name" TEXT NOT NULL,
    "aliases" TEXT[],
    "date_of_birth" TEXT,
    "nationalities" TEXT[],
    "list_version" TEXT NOT NULL,
    "program" TEXT,
    "remarks" TEXT,
    "fetched_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sanctions_list_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "compliance_holds" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "tx_id" TEXT,
    "xof_units" BIGINT NOT NULL,
    "status" "ComplianceHoldStatus" NOT NULL DEFAULT 'ACTIVE',
    "window" "ComplianceWindow" NOT NULL,
    "window_start" TIMESTAMP(3) NOT NULL,
    "window_end" TIMESTAMP(3) NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "released_at" TIMESTAMP(3),
    "settled_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "compliance_holds_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_logs" (
    "id" TEXT NOT NULL,
    "actor_type" TEXT NOT NULL,
    "actor_id" TEXT,
    "action" TEXT NOT NULL,
    "entity_type" TEXT NOT NULL,
    "entity_id" TEXT,
    "payload" JSONB,
    "ip_address" TEXT,
    "user_agent" TEXT,
    "request_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "admin_users" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "password_hash" TEXT NOT NULL,
    "full_name" TEXT NOT NULL,
    "roles" "AdminRole"[],
    "totp_secret_enc" TEXT,
    "totp_enrolled_at" TIMESTAMP(3),
    "disabled_at" TIMESTAMP(3),
    "failed_attempts" INTEGER NOT NULL DEFAULT 0,
    "locked_until" TIMESTAMP(3),
    "last_login_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "admin_users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "admin_sessions" (
    "id" TEXT NOT NULL,
    "admin_user_id" TEXT NOT NULL,
    "refresh_token_hash" TEXT NOT NULL,
    "last_seen_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "idle_timeout_seconds" INTEGER NOT NULL DEFAULT 900,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "revoked_at" TIMESTAMP(3),
    "ip_address" TEXT,
    "user_agent" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "admin_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "webhook_events" (
    "id" TEXT NOT NULL,
    "source" "WebhookSource" NOT NULL,
    "provider_event_id" TEXT NOT NULL,
    "event_type" TEXT NOT NULL,
    "tx_id" TEXT,
    "status" "WebhookStatus" NOT NULL DEFAULT 'RECEIVED',
    "payload" JSONB NOT NULL,
    "headers" JSONB,
    "signature_valid" BOOLEAN NOT NULL DEFAULT false,
    "processed_at" TIMESTAMP(3),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "last_error" TEXT,
    "received_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "webhook_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reconciliation_runs" (
    "id" TEXT NOT NULL,
    "kind" "ReconciliationRunKind" NOT NULL,
    "status" "ReconciliationRunStatus" NOT NULL DEFAULT 'RUNNING',
    "started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMP(3),
    "scanned" INTEGER NOT NULL DEFAULT 0,
    "resolved" INTEGER NOT NULL DEFAULT 0,
    "discrepancies" INTEGER NOT NULL DEFAULT 0,
    "report" JSONB,
    "error" TEXT,

    CONSTRAINT "reconciliation_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "float_snapshots" (
    "id" TEXT NOT NULL,
    "provider" "PayOutProviderKind" NOT NULL,
    "provider_xof_units" BIGINT NOT NULL,
    "ledger_xof_units" BIGINT NOT NULL,
    "delta_xof_units" BIGINT NOT NULL,
    "burn_rate_xof_units_per_day" BIGINT NOT NULL DEFAULT 0,
    "as_of" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "float_snapshots_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_phone_e164_key" ON "users"("phone_e164");

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE INDEX "users_status_kyc_tier_idx" ON "users"("status", "kyc_tier");

-- CreateIndex
CREATE UNIQUE INDEX "user_devices_user_id_device_id_key" ON "user_devices"("user_id", "device_id");

-- CreateIndex
CREATE UNIQUE INDEX "refresh_tokens_token_hash_key" ON "refresh_tokens"("token_hash");

-- CreateIndex
CREATE INDEX "refresh_tokens_user_id_expires_at_idx" ON "refresh_tokens"("user_id", "expires_at");

-- CreateIndex
CREATE INDEX "otp_challenges_phone_e164_created_at_idx" ON "otp_challenges"("phone_e164", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "step_up_nonces_nonce_key" ON "step_up_nonces"("nonce");

-- CreateIndex
CREATE INDEX "step_up_nonces_user_id_expires_at_idx" ON "step_up_nonces"("user_id", "expires_at");

-- CreateIndex
CREATE INDEX "kyc_documents_review_status_created_at_idx" ON "kyc_documents"("review_status", "created_at");

-- CreateIndex
CREATE INDEX "kyc_documents_user_id_type_idx" ON "kyc_documents"("user_id", "type");

-- CreateIndex
CREATE INDEX "beneficiaries_owner_id_last_used_at_idx" ON "beneficiaries"("owner_id", "last_used_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "beneficiaries_owner_id_msisdn_e164_operator_key" ON "beneficiaries"("owner_id", "msisdn_e164", "operator");

-- CreateIndex
CREATE INDEX "fee_rules_active_country_operator_min_eur_cents_idx" ON "fee_rules"("active", "country", "operator", "min_eur_cents");

-- CreateIndex
CREATE UNIQUE INDEX "payout_limits_country_operator_key" ON "payout_limits"("country", "operator");

-- CreateIndex
CREATE UNIQUE INDEX "quotes_consumed_by_tx_id_key" ON "quotes"("consumed_by_tx_id");

-- CreateIndex
CREATE INDEX "quotes_user_id_created_at_idx" ON "quotes"("user_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "quotes_expires_at_idx" ON "quotes"("expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "transactions_reference_key" ON "transactions"("reference");

-- CreateIndex
CREATE UNIQUE INDEX "transactions_payin_intent_ref_key" ON "transactions"("payin_intent_ref");

-- CreateIndex
CREATE UNIQUE INDEX "transactions_payout_ref_key" ON "transactions"("payout_ref");

-- CreateIndex
CREATE UNIQUE INDEX "transactions_payout_provider_request_id_key" ON "transactions"("payout_provider_request_id");

-- CreateIndex
CREATE INDEX "transactions_sender_id_created_at_idx" ON "transactions"("sender_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "transactions_status_status_changed_at_idx" ON "transactions"("status", "status_changed_at");

-- CreateIndex
CREATE INDEX "transactions_sender_id_counts_toward_ceiling_at_idx" ON "transactions"("sender_id", "counts_toward_ceiling_at");

-- CreateIndex
CREATE INDEX "transactions_reference_idx" ON "transactions"("reference");

-- CreateIndex
CREATE UNIQUE INDEX "transactions_sender_id_idempotency_key_key" ON "transactions"("sender_id", "idempotency_key");

-- CreateIndex
CREATE INDEX "transaction_status_history_tx_id_created_at_idx" ON "transaction_status_history"("tx_id", "created_at");

-- CreateIndex
CREATE INDEX "ledger_accounts_currency_code_idx" ON "ledger_accounts"("currency", "code");

-- CreateIndex
CREATE UNIQUE INDEX "ledger_accounts_code_currency_subject_key_key" ON "ledger_accounts"("code", "currency", "subject_key");

-- CreateIndex
CREATE INDEX "ledger_transactions_kind_posted_at_idx" ON "ledger_transactions"("kind", "posted_at");

-- CreateIndex
CREATE UNIQUE INDEX "ledger_transactions_tx_id_kind_key" ON "ledger_transactions"("tx_id", "kind");

-- CreateIndex
CREATE INDEX "ledger_entries_account_id_created_at_idx" ON "ledger_entries"("account_id", "created_at");

-- CreateIndex
CREATE INDEX "ledger_entries_ledger_transaction_id_idx" ON "ledger_entries"("ledger_transaction_id");

-- CreateIndex
CREATE INDEX "ledger_entries_subject_user_id_currency_idx" ON "ledger_entries"("subject_user_id", "currency");

-- CreateIndex
CREATE INDEX "fx_rounding_accruals_swept_at_idx" ON "fx_rounding_accruals"("swept_at");

-- CreateIndex
CREATE INDEX "idempotency_records_expires_at_idx" ON "idempotency_records"("expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "idempotency_records_scope_key_key" ON "idempotency_records"("scope", "key");

-- CreateIndex
CREATE INDEX "aml_screenings_decision_created_at_idx" ON "aml_screenings"("decision", "created_at" DESC);

-- CreateIndex
CREATE INDEX "aml_screenings_tx_id_idx" ON "aml_screenings"("tx_id");

-- CreateIndex
CREATE INDEX "sanctions_list_entries_list_list_version_idx" ON "sanctions_list_entries"("list", "list_version");

-- CreateIndex
CREATE UNIQUE INDEX "sanctions_list_entries_list_external_id_key" ON "sanctions_list_entries"("list", "external_id");

-- CreateIndex
CREATE UNIQUE INDEX "compliance_holds_tx_id_key" ON "compliance_holds"("tx_id");

-- CreateIndex
CREATE INDEX "compliance_holds_user_id_status_window_start_idx" ON "compliance_holds"("user_id", "status", "window_start");

-- CreateIndex
CREATE INDEX "compliance_holds_status_expires_at_idx" ON "compliance_holds"("status", "expires_at");

-- CreateIndex
CREATE INDEX "audit_logs_entity_type_entity_id_created_at_idx" ON "audit_logs"("entity_type", "entity_id", "created_at");

-- CreateIndex
CREATE INDEX "audit_logs_actor_type_actor_id_created_at_idx" ON "audit_logs"("actor_type", "actor_id", "created_at");

-- CreateIndex
CREATE INDEX "audit_logs_action_created_at_idx" ON "audit_logs"("action", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "admin_users_email_key" ON "admin_users"("email");

-- CreateIndex
CREATE UNIQUE INDEX "admin_sessions_refresh_token_hash_key" ON "admin_sessions"("refresh_token_hash");

-- CreateIndex
CREATE INDEX "admin_sessions_admin_user_id_expires_at_idx" ON "admin_sessions"("admin_user_id", "expires_at");

-- CreateIndex
CREATE INDEX "webhook_events_status_received_at_idx" ON "webhook_events"("status", "received_at");

-- CreateIndex
CREATE INDEX "webhook_events_tx_id_idx" ON "webhook_events"("tx_id");

-- CreateIndex
CREATE UNIQUE INDEX "webhook_events_source_provider_event_id_key" ON "webhook_events"("source", "provider_event_id");

-- CreateIndex
CREATE INDEX "reconciliation_runs_kind_started_at_idx" ON "reconciliation_runs"("kind", "started_at" DESC);

-- CreateIndex
CREATE INDEX "float_snapshots_provider_as_of_idx" ON "float_snapshots"("provider", "as_of" DESC);

-- AddForeignKey
ALTER TABLE "user_devices" ADD CONSTRAINT "user_devices_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refresh_tokens" ADD CONSTRAINT "refresh_tokens_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "otp_challenges" ADD CONSTRAINT "otp_challenges_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "step_up_nonces" ADD CONSTRAINT "step_up_nonces_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "kyc_documents" ADD CONSTRAINT "kyc_documents_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "beneficiaries" ADD CONSTRAINT "beneficiaries_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_sender_id_fkey" FOREIGN KEY ("sender_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_beneficiary_id_fkey" FOREIGN KEY ("beneficiary_id") REFERENCES "beneficiaries"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_quote_id_fkey" FOREIGN KEY ("quote_id") REFERENCES "quotes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transaction_status_history" ADD CONSTRAINT "transaction_status_history_tx_id_fkey" FOREIGN KEY ("tx_id") REFERENCES "transactions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_transactions" ADD CONSTRAINT "ledger_transactions_tx_id_fkey" FOREIGN KEY ("tx_id") REFERENCES "transactions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_transactions" ADD CONSTRAINT "ledger_transactions_reverses_ledger_tx_id_fkey" FOREIGN KEY ("reverses_ledger_tx_id") REFERENCES "ledger_transactions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_ledger_transaction_id_fkey" FOREIGN KEY ("ledger_transaction_id") REFERENCES "ledger_transactions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "ledger_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fx_rounding_accruals" ADD CONSTRAINT "fx_rounding_accruals_tx_id_fkey" FOREIGN KEY ("tx_id") REFERENCES "transactions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "aml_screenings" ADD CONSTRAINT "aml_screenings_tx_id_fkey" FOREIGN KEY ("tx_id") REFERENCES "transactions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "aml_screenings" ADD CONSTRAINT "aml_screenings_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "compliance_holds" ADD CONSTRAINT "compliance_holds_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "compliance_holds" ADD CONSTRAINT "compliance_holds_tx_id_fkey" FOREIGN KEY ("tx_id") REFERENCES "transactions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "admin_sessions" ADD CONSTRAINT "admin_sessions_admin_user_id_fkey" FOREIGN KEY ("admin_user_id") REFERENCES "admin_users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

