/* =============================================================================
 * ADMIN API WIRE TYPES — the contract of `/admin/v1/*`
 *
 * Originally written by the admin client as its own types, because the shared package
 * was frozen and the server was being built concurrently. Moved here once both sides
 * existed, so that the server's handlers and the client's calls are checked against the
 * SAME declarations: a divergence is now a compile error on whichever side drifted,
 * instead of a runtime surprise found in integration.
 * =============================================================================
 *
 * This is the ONLY file in apps/admin that declares the shape of an
 * `/admin/v1/*` response. It exists because:
 *
 *   - `packages/shared` is a FROZEN contract for this app: we consume its enums
 *     (ADMIN_ROLE, TX_STATUS, LEDGER_ACCOUNT_CODE, KYC_*, SCREENING_*,
 *     ERROR_CODE), its response envelope and its money helpers, and never
 *     redeclare a type that lives there;
 *   - the server is building `/admin/v1/*` concurrently and keeps its admin DTOs
 *     in `apps/server/src/modules/admin/dto/`, which we cannot import across the
 *     app boundary.
 *
 * So these are the admin client's own types, derived from the "Back-Office de
 * Conformite et de Tresorerie" feature list in context/project-overview.md and
 * the enums in @corridor/shared. Keeping them in one file makes the mismatch
 * surface explicit: at integration, diff this file against the server DTOs. A
 * divergence then becomes a compile error here, not a runtime surprise.
 *
 * CONVENTIONS
 *  - Every monetary field is a decimal string in MINOR UNITS (`MinorUnitsWire`),
 *    never a JSON number: `JSON.stringify` throws on BigInt and a JSON number
 *    loses precision above 2^53. Parse with `fromMinorUnits` from
 *    @corridor/shared (see `src/api/parse.ts`), never with parseFloat.
 *  - Every timestamp is an ISO-8601 string.
 *  - Every id is a UUIDv7 string (time-sortable, which is also the cursor order).
 *
 * ENDPOINT MAP (method, path under `/admin/v1`, request type -> response type)
 *
 *  AUTH
 *   POST   /auth/login                              AdminLoginRequest        -> AdminLoginResponse
 *   POST   /auth/refresh                            (refresh cookie only)    -> AdminSessionResponse
 *   POST   /auth/logout                             -                        -> AdminLogoutResponse
 *   GET    /auth/me                                 -                        -> AdminProfile
 *
 *  KYC REVIEW QUEUE
 *   GET    /kyc/reviews                             KycReviewQuery           -> Paginated<KycReviewListItem>
 *   GET    /kyc/reviews/:userId                     -                        -> KycReviewDetail
 *   POST   /kyc/documents/:documentId/view-url      -                        -> KycDocumentViewUrl
 *   POST   /kyc/reviews/:userId/approve             KycApproveRequest        -> KycDecisionResult
 *   POST   /kyc/reviews/:userId/reject              KycRejectRequest         -> KycDecisionResult
 *   POST   /kyc/reviews/:userId/tier                KycTierChangeRequest     -> KycDecisionResult
 *
 *  AML ALERTS
 *   GET    /aml/alerts                              AmlAlertQuery            -> Paginated<AmlAlertListItem>
 *   GET    /aml/alerts/:alertId                     -                        -> AmlAlertDetail
 *   POST   /aml/alerts/:alertId/decision            AmlDecisionRequest       -> AmlDecisionResult
 *   POST   /users/:userId/block                     UserBlockRequest         -> UserBlockResult
 *
 *  TRANSACTION SEARCH & RECONCILIATION
 *   GET    /transactions                            TransactionSearchQuery   -> Paginated<AdminTransactionListItem>
 *   GET    /transactions/:txId                      -                        -> AdminTransactionDetail
 *   GET    /transactions/:txId/timeline             -                        -> TransactionTimeline
 *   POST   /transactions/:txId/resolve              ReconciliationResolveRequest -> ReconciliationResolveResult
 *   POST   /transactions/:txId/refund               RefundRequest            -> RefundResult
 *
 *  LEDGER
 *   GET    /ledger/accounts                         -                        -> LedgerAccountBalance[]
 *   GET    /ledger/accounts/:accountCode/entries    LedgerEntryQuery         -> Paginated<LedgerEntryRow>
 *   GET    /ledger/trial-balance                    -                        -> TrialBalancePerCurrency[]
 *   GET    /ledger/fx-bridge                        -                        -> FxBridgeView
 *   POST   /ledger/adjustments                      LedgerAdjustmentRequest  -> LedgerAdjustmentResult
 *
 *  OPS / DLQ
 *   GET    /ops/queues                              -                        -> QueueStats[]
 *   GET    /ops/queues/:queueName/failed            DlqJobQuery              -> Paginated<DlqJobListItem>
 *   GET    /ops/queues/:queueName/failed/:jobId     -                        -> DlqJobDetail
 *   POST   /ops/queues/:queueName/failed/:jobId/replay    -                  -> DlqReplayResult
 *   POST   /ops/queues/:queueName/failed/replay     DlqBulkReplayRequest     -> DlqBulkReplayResult
 *   POST   /ops/queues/:queueName/failed/:jobId/discard   DlqDiscardRequest  -> DlqDiscardResult
 *   POST   /ops/queues/:queueName/pause             -                        -> QueueStateResult
 *   POST   /ops/queues/:queueName/resume            -                        -> QueueStateResult
 *
 *  TREASURY / FLOAT
 *   GET    /treasury/float                          -                        -> FloatStatus
 *   GET    /treasury/float/history                  FloatHistoryQuery        -> FloatHistoryPoint[]
 *   POST   /treasury/float/topups                   FloatTopUpRequest        -> FloatTopUpResult
 *   GET    /treasury/alerts                         -                        -> TreasuryAlert[]
 *
 *  AUDIT
 *   GET    /audit                                   AuditQuery               -> Paginated<AuditLogRow>
 * =========================================================================== */

import type {
  AdminRole,
  Currency,
  DocReviewStatus,
  KycDocType,
  KycStatus,
  KycTier,
  LedgerAccountCode,
  LedgerAccountType,
  LedgerDirection,
  LedgerEntryType,
  LedgerTxKind,
  PayoutCountry,
  PayoutOperator,
  ScreeningDecision,
  ScreeningList,
  ScreeningType,
  TxStatus,
  UserStatus,
  WebhookSource,
  WebhookStatus,
} from '../enums';

/** A non-negative integer in minor units, as a decimal string. Parse with `fromMinorUnits`. */
export type MinorUnitsWire = string;
/** A possibly negative integer in minor units, as a decimal string (net positions). */
export type SignedMinorUnitsWire = string;
/** ISO-8601 instant. */
export type IsoDateTime = string;
/** UUIDv7. */
export type Uuid = string;

/** Cursor pagination, mirroring `paginatedSchema` in @corridor/shared. */
export interface Paginated<T> {
  readonly items: readonly T[];
  readonly nextCursor: string | null;
  readonly hasMore: boolean;
}

export interface PaginationParams {
  readonly cursor?: string;
  readonly limit?: number;
}

/* --- AUTH ----------------------------------------------------------------- */

/**
 * TOTP is mandatory, not an optional second step: the server never issues a
 * session from email + password alone (architecture.md, "Authentification
 * Administrateur").
 */
export interface AdminLoginRequest {
  readonly email: string;
  readonly password: string;
  readonly totpCode: string;
}

export interface AdminProfile {
  readonly id: Uuid;
  readonly email: string;
  readonly displayName: string;
  readonly roles: readonly AdminRole[];
  readonly lastLoginAt: IsoDateTime | null;
  readonly createdAt: IsoDateTime;
}

/**
 * The refresh token is NOT in this payload. It is an httpOnly / Secure /
 * SameSite=Strict cookie the server sets, backed by a revocable `AdminSession`
 * row. The client never reads it and never stores it.
 */
export interface AdminLoginResponse {
  readonly accessToken: string;
  readonly accessTokenExpiresAt: IsoDateTime;
  readonly admin: AdminProfile;
}

export type AdminSessionResponse = AdminLoginResponse;

export interface AdminLogoutResponse {
  readonly revoked: true;
}

/* --- KYC REVIEW QUEUE ----------------------------------------------------- */

export interface KycReviewQuery extends PaginationParams {
  readonly reviewStatus?: DocReviewStatus;
  readonly tier?: KycTier;
}

export interface KycReviewListItem {
  readonly userId: Uuid;
  readonly phoneE164: string;
  readonly fullName: string | null;
  readonly currentTier: KycTier;
  readonly requestedTier: KycTier;
  readonly kycStatus: KycStatus;
  readonly reviewStatus: DocReviewStatus;
  readonly documentCount: number;
  readonly submittedAt: IsoDateTime;
  readonly waitingSeconds: number;
}

export interface KycDocumentSummary {
  readonly documentId: Uuid;
  readonly docType: KycDocType;
  readonly reviewStatus: DocReviewStatus;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly uploadedAt: IsoDateTime;
}

export interface KycPreviousDecision {
  readonly id: Uuid;
  readonly decision: 'APPROVED' | 'REJECTED' | 'TIER_CHANGED';
  readonly reason: string;
  readonly actorEmail: string;
  readonly decidedAt: IsoDateTime;
}

export interface KycReviewDetail {
  readonly userId: Uuid;
  readonly phoneE164: string;
  readonly email: string | null;
  readonly firstName: string | null;
  readonly lastName: string | null;
  readonly dateOfBirth: string | null;
  readonly countryOfResidence: string;
  readonly status: UserStatus;
  readonly currentTier: KycTier;
  readonly requestedTier: KycTier;
  readonly kycStatus: KycStatus;
  readonly reviewStatus: DocReviewStatus;
  readonly submittedAt: IsoDateTime;
  readonly documents: readonly KycDocumentSummary[];
  readonly ceilingLimitXofUnits: MinorUnitsWire;
  readonly ceilingUsedXofUnits: MinorUnitsWire;
  readonly previousDecisions: readonly KycPreviousDecision[];
}

/**
 * A short-lived presigned URL, one per view. Every view is written to `AuditLog`
 * server-side, so the client must NOT prefetch or cache these: a cached URL
 * reused later produces an audit trail that does not match what a human actually
 * looked at.
 */
export interface KycDocumentViewUrl {
  readonly documentId: Uuid;
  readonly url: string;
  readonly expiresAt: IsoDateTime;
  readonly mimeType: string;
  readonly auditLogId: Uuid;
}

export interface KycApproveRequest {
  readonly grantedTier: KycTier;
  readonly note: string;
}

export interface KycRejectRequest {
  readonly reason: string;
  readonly rejectedDocumentIds: readonly Uuid[];
}

/** A tier change moves a regulatory ceiling, so a written justification is required. */
export interface KycTierChangeRequest {
  readonly targetTier: KycTier;
  readonly justification: string;
}

export interface KycDecisionResult {
  readonly userId: Uuid;
  readonly kycStatus: KycStatus;
  readonly tier: KycTier;
  readonly auditLogId: Uuid;
}

/* --- AML ALERTS ----------------------------------------------------------- */

export interface AmlAlertQuery extends PaginationParams {
  readonly decision?: ScreeningDecision;
  readonly screeningType?: ScreeningType;
  readonly minScore?: number;
}

export interface AmlAlertListItem {
  readonly alertId: Uuid;
  readonly userId: Uuid;
  readonly txId: Uuid | null;
  readonly screeningType: ScreeningType;
  readonly decision: ScreeningDecision;
  /** 0..100 similarity. A score, not money — a number is correct here. */
  readonly score: number;
  readonly subjectName: string;
  readonly listsHit: readonly ScreeningList[];
  readonly screenedAt: IsoDateTime;
}

export interface AmlListMatch {
  readonly list: ScreeningList;
  readonly matchedName: string;
  readonly score: number;
  readonly programme: string | null;
  readonly externalRef: string | null;
}

export interface AmlAlertNote {
  readonly id: Uuid;
  readonly actorEmail: string;
  readonly decision: ScreeningDecision;
  readonly note: string;
  readonly createdAt: IsoDateTime;
}

export interface AmlAlertDetail {
  readonly alertId: Uuid;
  readonly userId: Uuid;
  readonly txId: Uuid | null;
  readonly screeningType: ScreeningType;
  readonly decision: ScreeningDecision;
  readonly score: number;
  readonly subjectName: string;
  readonly subjectDateOfBirth: string | null;
  readonly subjectCountry: string | null;
  readonly matches: readonly AmlListMatch[];
  /**
   * The sanctions list version the decision was computed against. Required for
   * audit replay: without it a past decision cannot be re-derived, because the
   * lists move.
   */
  readonly listVersion: string;
  readonly listVersionPublishedAt: IsoDateTime;
  readonly screenedAt: IsoDateTime;
  readonly notes: readonly AmlAlertNote[];
}

export interface AmlDecisionRequest {
  /** CLEAR = false positive; CONFIRMED_MATCH = true hit, the user is blocked. */
  readonly decision: Extract<ScreeningDecision, 'CLEAR' | 'CONFIRMED_MATCH'>;
  readonly note: string;
}

export interface AmlDecisionResult {
  readonly alertId: Uuid;
  readonly decision: ScreeningDecision;
  readonly userStatus: UserStatus;
  readonly auditLogId: Uuid;
}

export interface UserBlockRequest {
  readonly status: Extract<UserStatus, 'SUSPENDED' | 'CLOSED'>;
  readonly reason: string;
}

export interface UserBlockResult {
  readonly userId: Uuid;
  readonly status: UserStatus;
  readonly auditLogId: Uuid;
}

/* --- TRANSACTION SEARCH --------------------------------------------------- */

export interface TransactionSearchQuery extends PaginationParams {
  readonly status?: TxStatus;
  readonly senderPhone?: string;
  readonly beneficiaryMsisdn?: string;
  readonly reference?: string;
  readonly payInRef?: string;
  readonly payOutRef?: string;
  readonly minEurCents?: MinorUnitsWire;
  readonly maxEurCents?: MinorUnitsWire;
  readonly from?: IsoDateTime;
  readonly to?: IsoDateTime;
}

export interface AdminTransactionListItem {
  readonly txId: Uuid;
  readonly reference: string;
  readonly status: TxStatus;
  readonly senderPhone: string;
  readonly beneficiaryMsisdn: string;
  readonly country: PayoutCountry;
  readonly operator: PayoutOperator;
  readonly principalEurCents: MinorUnitsWire;
  readonly feeEurCents: MinorUnitsWire;
  readonly totalEurCents: MinorUnitsWire;
  readonly payoutXofUnits: MinorUnitsWire;
  readonly createdAt: IsoDateTime;
  readonly updatedAt: IsoDateTime;
}

export interface AdminTransactionDetail extends AdminTransactionListItem {
  readonly senderUserId: Uuid;
  readonly beneficiaryName: string | null;
  readonly idempotencyKey: string;
  readonly payInProviderRef: string | null;
  readonly payOutProviderRef: string | null;
  readonly quoteId: Uuid;
  /**
   * The sub-franc value dropped by flooring, in MILLI-francs (850 means 0,850 FCFA). A
   * residual is always under one franc, so it cannot be expressed in whole XOF units
   * without always reading 0.
   */
  readonly fxRoundingResidualMilliXof: MinorUnitsWire;
  readonly failureCode: string | null;
  readonly failureMessage: string | null;
  readonly refundedEurCents: MinorUnitsWire;
  readonly canRefund: boolean;
  readonly canResolve: boolean;
}

/* --- UNIFIED TIMELINE ----------------------------------------------------- */

export interface TxStatusHistoryItem {
  readonly id: Uuid;
  readonly fromStatus: TxStatus | null;
  readonly toStatus: TxStatus;
  readonly reason: string | null;
  readonly actor: string;
  readonly occurredAt: IsoDateTime;
}

export interface TxLedgerEntryLine {
  readonly entryId: Uuid;
  readonly accountCode: LedgerAccountCode;
  readonly direction: LedgerDirection;
  readonly currency: Currency;
  readonly amountMinorUnits: MinorUnitsWire;
}

export interface TxLedgerJournal {
  readonly journalId: Uuid;
  readonly kind: LedgerTxKind;
  readonly entryType: LedgerEntryType;
  readonly currency: Currency;
  readonly postedAt: IsoDateTime;
  readonly lines: readonly TxLedgerEntryLine[];
}

export interface TxWebhookEvent {
  readonly id: Uuid;
  readonly source: WebhookSource;
  readonly eventType: string;
  readonly status: WebhookStatus;
  readonly signatureValid: boolean;
  readonly receivedAt: IsoDateTime;
  readonly processedAt: IsoDateTime | null;
  readonly failureReason: string | null;
}

export type QueueJobState =
  | 'waiting'
  | 'active'
  | 'completed'
  | 'failed'
  | 'delayed'
  | 'paused';

export interface TxQueueJob {
  readonly jobId: string;
  readonly queueName: string;
  readonly jobName: string;
  readonly state: QueueJobState;
  readonly attemptsMade: number;
  readonly enqueuedAt: IsoDateTime;
  readonly finishedAt: IsoDateTime | null;
  readonly failureReason: string | null;
}

/**
 * One screen, four systems. Without it an operator correlates the FSM history,
 * the ledger, the provider webhooks and BullMQ by hand — which is how a ticket
 * on an indeterminate payout becomes an afternoon.
 */
export interface TransactionTimeline {
  readonly txId: Uuid;
  readonly statusHistory: readonly TxStatusHistoryItem[];
  readonly ledgerJournals: readonly TxLedgerJournal[];
  readonly webhooks: readonly TxWebhookEvent[];
  readonly queueJobs: readonly TxQueueJob[];
}

/* --- RECONCILIATION & REFUND (DUAL CONTROL) ------------------------------- */

/**
 * Resolving an indeterminate transaction means asserting what actually happened
 * at the operator. The two possible truths are explicit; the FSM then applies
 * the matching compensation. Never inferred by the client.
 */
export interface ReconciliationResolveRequest {
  readonly resolution: 'CONFIRM_PAYOUT' | 'DECLARE_REJECTED';
  readonly operatorReference: string | null;
  readonly justification: string;
}

export interface ReconciliationResolveResult {
  readonly txId: Uuid;
  readonly status: TxStatus;
  readonly auditLogId: Uuid;
}

export interface RefundRequest {
  readonly amountEurCents: MinorUnitsWire;
  readonly justification: string;
  /** Idempotency-Key (UUIDv7) — architecture.md invariant #1. */
  readonly idempotencyKey: string;
}

export interface RefundResult {
  readonly txId: Uuid;
  readonly status: TxStatus;
  readonly refundedEurCents: MinorUnitsWire;
  readonly ledgerJournalId: Uuid | null;
  readonly auditLogId: Uuid;
  /** Set when a second, distinct approver is still required (dual control). */
  readonly pendingApprovalId: Uuid | null;
}

/* --- LEDGER --------------------------------------------------------------- */

/**
 * Debits and credits are two separate totals, never one signed figure: a signed
 * column hides which side an account carries and makes a trial balance
 * uncheckable by eye.
 */
export interface LedgerAccountBalance {
  readonly accountCode: LedgerAccountCode;
  readonly accountType: LedgerAccountType;
  readonly currency: Currency;
  readonly debitTotalMinorUnits: MinorUnitsWire;
  readonly creditTotalMinorUnits: MinorUnitsWire;
  /** Signed, as the net position. The UI still renders both columns. */
  readonly balanceMinorUnits: SignedMinorUnitsWire;
  readonly entryCount: number;
  readonly lastEntryAt: IsoDateTime | null;
}

export interface LedgerEntryQuery extends PaginationParams {
  readonly currency?: Currency;
  readonly kind?: LedgerTxKind;
  readonly from?: IsoDateTime;
  readonly to?: IsoDateTime;
}

export interface LedgerEntryRow {
  readonly entryId: Uuid;
  readonly journalId: Uuid;
  readonly txId: Uuid | null;
  readonly kind: LedgerTxKind;
  readonly entryType: LedgerEntryType;
  readonly accountCode: LedgerAccountCode;
  readonly currency: Currency;
  readonly debitMinorUnits: MinorUnitsWire;
  readonly creditMinorUnits: MinorUnitsWire;
  readonly runningBalanceMinorUnits: SignedMinorUnitsWire;
  readonly memo: string | null;
  readonly postedAt: IsoDateTime;
}

export interface TrialBalanceRow {
  readonly accountCode: LedgerAccountCode;
  readonly accountType: LedgerAccountType;
  readonly debitMinorUnits: MinorUnitsWire;
  readonly creditMinorUnits: MinorUnitsWire;
}

/**
 * Debits must equal credits in each currency INDEPENDENTLY. A combined trial
 * balance would be meaningless: the two books are bridged by FX_CLEARING, not
 * summed through a rate.
 */
export interface TrialBalancePerCurrency {
  readonly currency: Currency;
  readonly debitTotalMinorUnits: MinorUnitsWire;
  readonly creditTotalMinorUnits: MinorUnitsWire;
  readonly balanced: boolean;
  readonly rows: readonly TrialBalanceRow[];
  readonly computedAt: IsoDateTime;
}

/**
 * The FX bridge. The FX_CLEARING residual is the real treasury exposure: a
 * non-zero figure means XOF was disbursed that EUR has not yet funded.
 */
export interface FxBridgeView {
  readonly eurLegDebitCents: MinorUnitsWire;
  readonly eurLegCreditCents: MinorUnitsWire;
  readonly xofLegDebitUnits: MinorUnitsWire;
  readonly xofLegCreditUnits: MinorUnitsWire;
  /** Signed: the open position on each side of the bridge. */
  readonly residualEurCents: SignedMinorUnitsWire;
  readonly residualXofUnits: SignedMinorUnitsWire;
  /** The EUR residual restated in XOF at the fixed parity, for comparison. */
  readonly residualEurAsXofUnits: SignedMinorUnitsWire;
  readonly roundingResidualXofUnits: MinorUnitsWire;
  readonly unsettledJournalCount: number;
  readonly computedAt: IsoDateTime;
}

export interface LedgerAdjustmentLineInput {
  readonly accountCode: LedgerAccountCode;
  readonly direction: LedgerDirection;
  readonly amountMinorUnits: MinorUnitsWire;
}

/**
 * The ledger is append-only (invariant #3): an adjustment is a NEW compensating
 * double entry, never an edit. Dual control applies.
 */
export interface LedgerAdjustmentRequest {
  readonly currency: Currency;
  readonly lines: readonly LedgerAdjustmentLineInput[];
  readonly memo: string;
  readonly justification: string;
  readonly idempotencyKey: string;
}

export interface LedgerAdjustmentResult {
  readonly journalId: Uuid | null;
  readonly entryType: LedgerEntryType;
  readonly balanced: boolean;
  readonly auditLogId: Uuid;
  readonly pendingApprovalId: Uuid | null;
}

/* --- OPS / DLQ ------------------------------------------------------------ */

export interface QueueStats {
  readonly queueName: string;
  readonly waiting: number;
  readonly active: number;
  readonly delayed: number;
  readonly failed: number;
  readonly completed: number;
  readonly paused: boolean;
  /** Throughput over the last window, not money. */
  readonly completedPerMinute: number;
  readonly failedPerMinute: number;
  readonly oldestWaitingAgeSeconds: number | null;
}

export interface DlqJobQuery extends PaginationParams {
  readonly jobName?: string;
}

export interface DlqJobListItem {
  readonly jobId: string;
  readonly queueName: string;
  readonly jobName: string;
  readonly txId: Uuid | null;
  readonly attemptsMade: number;
  readonly failedReason: string;
  readonly failedAt: IsoDateTime;
}

export interface DlqJobDetail {
  readonly jobId: string;
  readonly queueName: string;
  readonly jobName: string;
  readonly txId: Uuid | null;
  readonly attemptsMade: number;
  readonly maxAttempts: number;
  readonly failedReason: string;
  readonly stackTrace: string;
  /** The opaque job payload: `unknown`, rendered as formatted JSON. Never `any`. */
  readonly payload: unknown;
  readonly enqueuedAt: IsoDateTime;
  readonly failedAt: IsoDateTime;
  /**
   * The transaction's status NOW, not when the job failed. A replay re-validates
   * the FSM state, so the state may have moved on and the replay may legitimately
   * be refused. Surfacing this is the point.
   */
  readonly currentTxStatus: TxStatus | null;
  readonly replaySafe: boolean;
  readonly replayBlockedReason: string | null;
}

/**
 * REVALIDATED_AND_ENQUEUED — the FSM accepted the transition and the job is back
 * on the queue. REJECTED_BY_FSM — the transaction moved on; nothing was retried.
 * A replay is never a blind retry.
 */
export type DlqReplayOutcome = 'REVALIDATED_AND_ENQUEUED' | 'REJECTED_BY_FSM';

export interface DlqReplayResult {
  readonly jobId: string;
  readonly queueName: string;
  readonly outcome: DlqReplayOutcome;
  readonly newJobId: string | null;
  readonly txStatusAtReplay: TxStatus | null;
  readonly message: string;
  readonly auditLogId: Uuid;
}

export interface DlqBulkReplayRequest {
  readonly jobIds: readonly string[];
}

export interface DlqBulkReplayResult {
  readonly queueName: string;
  readonly results: readonly DlqReplayResult[];
  readonly enqueuedCount: number;
  readonly rejectedCount: number;
}

export interface DlqDiscardRequest {
  readonly reason: string;
}

export interface DlqDiscardResult {
  readonly jobId: string;
  readonly discarded: true;
  readonly auditLogId: Uuid;
}

export interface QueueStateResult {
  readonly queueName: string;
  readonly paused: boolean;
  readonly auditLogId: Uuid;
}

/* --- TREASURY / FLOAT ----------------------------------------------------- */

/**
 * The provider-reported balance against the ledger `PREFUND_FLOAT`. A delta means
 * one of the two is wrong, and the disbursement path depends on the float being
 * real.
 */
export interface FloatStatus {
  readonly currency: Currency;
  readonly providerBalanceMinorUnits: MinorUnitsWire;
  readonly ledgerBalanceMinorUnits: MinorUnitsWire;
  /** Signed: provider minus ledger. */
  readonly deltaMinorUnits: SignedMinorUnitsWire;
  readonly providerSnapshotAt: IsoDateTime;
  readonly burnRatePerDayMinorUnits: MinorUnitsWire;
  /** Null when the burn rate is zero — that is not an infinite runway, it is unknown. */
  readonly daysOfCover: number | null;
  readonly alertThresholdMinorUnits: MinorUnitsWire;
  readonly belowThreshold: boolean;
  readonly provider: string;
}

export interface FloatHistoryQuery {
  readonly days?: number;
}

export interface FloatHistoryPoint {
  readonly date: string;
  readonly providerBalanceMinorUnits: MinorUnitsWire;
  readonly ledgerBalanceMinorUnits: MinorUnitsWire;
  readonly disbursedMinorUnits: MinorUnitsWire;
  readonly toppedUpMinorUnits: MinorUnitsWire;
}

export interface FloatTopUpRequest {
  readonly amountMinorUnits: MinorUnitsWire;
  readonly currency: Currency;
  readonly bankReference: string;
  readonly valueDate: string;
  readonly note: string;
  readonly idempotencyKey: string;
}

export interface FloatTopUpResult {
  readonly topUpId: Uuid;
  readonly ledgerJournalId: Uuid;
  readonly newLedgerBalanceMinorUnits: MinorUnitsWire;
  readonly auditLogId: Uuid;
}

export type TreasuryAlertSeverity = 'INFO' | 'WARNING' | 'CRITICAL';

export type TreasuryAlertCode =
  | 'FLOAT_BELOW_THRESHOLD'
  | 'FLOAT_DELTA_UNEXPLAINED'
  | 'DAYS_OF_COVER_LOW'
  | 'FX_CLEARING_RESIDUAL'
  | 'CAPTURE_FAILED_LOSS';

export interface TreasuryAlert {
  readonly id: Uuid;
  readonly severity: TreasuryAlertSeverity;
  readonly code: TreasuryAlertCode;
  readonly message: string;
  readonly raisedAt: IsoDateTime;
  readonly acknowledgedAt: IsoDateTime | null;
}

/* --- AUDIT ---------------------------------------------------------------- */

export interface AuditQuery extends PaginationParams {
  readonly entityType?: string;
  readonly entityId?: string;
  readonly actorId?: Uuid;
  readonly action?: string;
  readonly from?: IsoDateTime;
  readonly to?: IsoDateTime;
}

export interface AuditLogRow {
  readonly id: Uuid;
  readonly actorId: Uuid | null;
  readonly actorEmail: string | null;
  readonly actorRoles: readonly AdminRole[];
  readonly action: string;
  readonly entityType: string;
  readonly entityId: string;
  readonly ipAddress: string | null;
  readonly metadata: unknown;
  readonly occurredAt: IsoDateTime;
}

/* --- DUAL CONTROL: APPROVALS ---------------------------------------------- */

/**
 * Added on the server side of the integration. The client already carried
 * `pendingApprovalId` on refund and adjustment results; these are the endpoints that
 * resolve it.
 *
 *   GET    /approvals                     ApprovalQuery           -> Paginated<ApprovalListItem>
 *   POST   /approvals/:id/approve         ApprovalDecisionRequest -> ApprovalDecisionResult
 *   POST   /approvals/:id/reject          ApprovalDecisionRequest -> ApprovalDecisionResult
 *
 * Approving is what EXECUTES the action: the request that created the approval moved no
 * money. The approver must be a different administrator than the requester.
 */
export type ApprovalKindWire = 'REFUND' | 'LEDGER_ADJUSTMENT';
export type ApprovalStatusWire = 'PENDING' | 'APPROVED' | 'REJECTED' | 'EXECUTED' | 'FAILED';

export interface ApprovalQuery extends PaginationParams {
  readonly status?: ApprovalStatusWire;
}

export interface ApprovalListItem {
  readonly id: Uuid;
  readonly kind: ApprovalKindWire;
  readonly status: ApprovalStatusWire;
  /** What will happen, in words, so the approver reads exactly what they are approving. */
  readonly summary: string;
  readonly justification: string;
  readonly requestedByEmail: string;
  readonly createdAt: IsoDateTime;
  readonly expiresAt: IsoDateTime;
  /** False for the requester: four-eyes means someone ELSE decides. */
  readonly canDecide: boolean;
}

export interface ApprovalDecisionRequest {
  readonly note: string;
}

export interface ApprovalDecisionResult {
  readonly approvalId: Uuid;
  readonly status: ApprovalStatusWire;
  readonly resultRef: string | null;
  readonly auditLogId: Uuid;
}

/* --- ADMIN MANAGEMENT ----------------------------------------------------- */

/**
 *   GET   /admins                 -> Paginated<AdminListItem>
 *   POST  /admins                 CreateAdminRequest      -> CreateAdminResult
 *   PATCH /admins/:id/roles       UpdateAdminRolesRequest -> AdminListItem
 *   POST  /admins/:id/disable     -                       -> AdminListItem
 */
export interface AdminListItem {
  readonly id: Uuid;
  readonly email: string;
  readonly displayName: string;
  readonly roles: readonly AdminRole[];
  readonly totpEnrolled: boolean;
  readonly disabled: boolean;
  readonly lastLoginAt: IsoDateTime | null;
  readonly createdAt: IsoDateTime;
}

export interface CreateAdminRequest {
  readonly email: string;
  readonly displayName: string;
  readonly roles: readonly AdminRole[];
}

/**
 * Returned ONCE. The temporary password and the TOTP enrolment secret are shown on
 * creation and never again: the server stores only a hash and an encrypted secret.
 */
export interface CreateAdminResult {
  readonly admin: AdminListItem;
  readonly temporaryPassword: string;
  readonly totpSecret: string;
  readonly totpUri: string;
}

export interface UpdateAdminRolesRequest {
  readonly roles: readonly AdminRole[];
}
