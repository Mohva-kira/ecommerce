import { apiClient } from './client';
import type {
  AdminLoginRequest,
  AdminLoginResponse,
  AdminLogoutResponse,
  AdminProfile,
  AdminSessionResponse,
  AdminTransactionDetail,
  AdminTransactionListItem,
  AmlAlertDetail,
  AmlAlertListItem,
  AmlAlertQuery,
  AmlDecisionRequest,
  AmlDecisionResult,
  AuditLogRow,
  AuditQuery,
  DlqBulkReplayRequest,
  DlqBulkReplayResult,
  DlqDiscardRequest,
  DlqDiscardResult,
  DlqJobDetail,
  DlqJobListItem,
  DlqJobQuery,
  DlqReplayResult,
  FloatHistoryPoint,
  FloatHistoryQuery,
  FloatStatus,
  FloatTopUpRequest,
  FloatTopUpResult,
  FxBridgeView,
  KycApproveRequest,
  KycDecisionResult,
  KycDocumentViewUrl,
  KycRejectRequest,
  KycReviewDetail,
  KycReviewListItem,
  KycReviewQuery,
  KycTierChangeRequest,
  LedgerAccountBalance,
  LedgerAdjustmentRequest,
  LedgerAdjustmentResult,
  LedgerEntryQuery,
  LedgerEntryRow,
  Paginated,
  QueueStateResult,
  QueueStats,
  ReconciliationResolveRequest,
  ReconciliationResolveResult,
  RefundRequest,
  RefundResult,
  TransactionSearchQuery,
  TransactionTimeline,
  TreasuryAlert,
  TrialBalancePerCurrency,
  UserBlockRequest,
  UserBlockResult,
} from './types/admin-api.types';

/**
 * One function per `/admin/v1` endpoint. Feature modules call these and never
 * build a URL themselves, so the endpoint map in `types/admin-api.types.ts` stays
 * the single description of the server surface.
 */

type QueryRecord = Record<string, string | number | boolean | undefined>;

/** Drops `undefined` filter values so an empty filter never becomes `?status=`. */
function asQuery(source: Readonly<Record<string, unknown>>): QueryRecord {
  const out: QueryRecord = {};
  for (const [key, value] of Object.entries(source)) {
    if (value === undefined || value === null || value === '') continue;
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      out[key] = value;
    }
  }
  return out;
}

/* --- AUTH ----------------------------------------------------------------- */

export const authApi = {
  login: (body: AdminLoginRequest): Promise<AdminLoginResponse> =>
    apiClient.request<AdminLoginResponse>('/auth/login', { method: 'POST', body }),

  /** The refresh token travels as an httpOnly cookie; there is no body. */
  refresh: (): Promise<AdminSessionResponse> =>
    apiClient.request<AdminSessionResponse>('/auth/refresh', {
      method: 'POST',
      skipRefresh: true,
    }),

  logout: (): Promise<AdminLogoutResponse> =>
    apiClient.request<AdminLogoutResponse>('/auth/logout', { method: 'POST', skipRefresh: true }),

  me: (): Promise<AdminProfile> => apiClient.request<AdminProfile>('/auth/me'),
};

/* --- KYC ------------------------------------------------------------------ */

export const kycApi = {
  list: (query: KycReviewQuery): Promise<Paginated<KycReviewListItem>> =>
    apiClient.request<Paginated<KycReviewListItem>>('/kyc/reviews', { query: asQuery(query) }),

  detail: (userId: string): Promise<KycReviewDetail> =>
    apiClient.request<KycReviewDetail>(`/kyc/reviews/${encodeURIComponent(userId)}`),

  /**
   * POST, not GET, and never cached: the server audits every presigned URL it
   * issues, so one call must correspond to one human actually looking at the
   * document.
   */
  documentViewUrl: (documentId: string): Promise<KycDocumentViewUrl> =>
    apiClient.request<KycDocumentViewUrl>(
      `/kyc/documents/${encodeURIComponent(documentId)}/view-url`,
      { method: 'POST' },
    ),

  approve: (userId: string, body: KycApproveRequest): Promise<KycDecisionResult> =>
    apiClient.request<KycDecisionResult>(`/kyc/reviews/${encodeURIComponent(userId)}/approve`, {
      method: 'POST',
      body,
    }),

  reject: (userId: string, body: KycRejectRequest): Promise<KycDecisionResult> =>
    apiClient.request<KycDecisionResult>(`/kyc/reviews/${encodeURIComponent(userId)}/reject`, {
      method: 'POST',
      body,
    }),

  changeTier: (userId: string, body: KycTierChangeRequest): Promise<KycDecisionResult> =>
    apiClient.request<KycDecisionResult>(`/kyc/reviews/${encodeURIComponent(userId)}/tier`, {
      method: 'POST',
      body,
    }),
};

/* --- AML ------------------------------------------------------------------ */

export const amlApi = {
  list: (query: AmlAlertQuery): Promise<Paginated<AmlAlertListItem>> =>
    apiClient.request<Paginated<AmlAlertListItem>>('/aml/alerts', { query: asQuery(query) }),

  detail: (alertId: string): Promise<AmlAlertDetail> =>
    apiClient.request<AmlAlertDetail>(`/aml/alerts/${encodeURIComponent(alertId)}`),

  decide: (alertId: string, body: AmlDecisionRequest): Promise<AmlDecisionResult> =>
    apiClient.request<AmlDecisionResult>(`/aml/alerts/${encodeURIComponent(alertId)}/decision`, {
      method: 'POST',
      body,
    }),

  blockUser: (userId: string, body: UserBlockRequest): Promise<UserBlockResult> =>
    apiClient.request<UserBlockResult>(`/users/${encodeURIComponent(userId)}/block`, {
      method: 'POST',
      body,
    }),
};

/* --- TRANSACTIONS --------------------------------------------------------- */

export const transactionsApi = {
  search: (query: TransactionSearchQuery): Promise<Paginated<AdminTransactionListItem>> =>
    apiClient.request<Paginated<AdminTransactionListItem>>('/transactions', {
      query: asQuery(query),
    }),

  detail: (txId: string): Promise<AdminTransactionDetail> =>
    apiClient.request<AdminTransactionDetail>(`/transactions/${encodeURIComponent(txId)}`),

  timeline: (txId: string): Promise<TransactionTimeline> =>
    apiClient.request<TransactionTimeline>(`/transactions/${encodeURIComponent(txId)}/timeline`),

  resolve: (
    txId: string,
    body: ReconciliationResolveRequest,
  ): Promise<ReconciliationResolveResult> =>
    apiClient.request<ReconciliationResolveResult>(
      `/transactions/${encodeURIComponent(txId)}/resolve`,
      { method: 'POST', body },
    ),

  /** A financial mutation: the Idempotency-Key header is mandatory (invariant #1). */
  refund: (txId: string, body: RefundRequest): Promise<RefundResult> =>
    apiClient.request<RefundResult>(`/transactions/${encodeURIComponent(txId)}/refund`, {
      method: 'POST',
      body,
      idempotencyKey: body.idempotencyKey,
    }),
};

/* --- LEDGER --------------------------------------------------------------- */

export const ledgerApi = {
  accounts: (): Promise<readonly LedgerAccountBalance[]> =>
    apiClient.request<readonly LedgerAccountBalance[]>('/ledger/accounts'),

  entries: (accountCode: string, query: LedgerEntryQuery): Promise<Paginated<LedgerEntryRow>> =>
    apiClient.request<Paginated<LedgerEntryRow>>(
      `/ledger/accounts/${encodeURIComponent(accountCode)}/entries`,
      { query: asQuery(query) },
    ),

  trialBalance: (): Promise<readonly TrialBalancePerCurrency[]> =>
    apiClient.request<readonly TrialBalancePerCurrency[]>('/ledger/trial-balance'),

  fxBridge: (): Promise<FxBridgeView> => apiClient.request<FxBridgeView>('/ledger/fx-bridge'),

  /** Append-only: this posts a NEW compensating journal, under dual control. */
  adjust: (body: LedgerAdjustmentRequest): Promise<LedgerAdjustmentResult> =>
    apiClient.request<LedgerAdjustmentResult>('/ledger/adjustments', {
      method: 'POST',
      body,
      idempotencyKey: body.idempotencyKey,
    }),
};

/* --- OPS / DLQ ------------------------------------------------------------ */

export const opsApi = {
  queues: (): Promise<readonly QueueStats[]> =>
    apiClient.request<readonly QueueStats[]>('/ops/queues'),

  failedJobs: (queueName: string, query: DlqJobQuery): Promise<Paginated<DlqJobListItem>> =>
    apiClient.request<Paginated<DlqJobListItem>>(
      `/ops/queues/${encodeURIComponent(queueName)}/failed`,
      { query: asQuery(query) },
    ),

  failedJob: (queueName: string, jobId: string): Promise<DlqJobDetail> =>
    apiClient.request<DlqJobDetail>(
      `/ops/queues/${encodeURIComponent(queueName)}/failed/${encodeURIComponent(jobId)}`,
    ),

  replay: (queueName: string, jobId: string): Promise<DlqReplayResult> =>
    apiClient.request<DlqReplayResult>(
      `/ops/queues/${encodeURIComponent(queueName)}/failed/${encodeURIComponent(jobId)}/replay`,
      { method: 'POST' },
    ),

  bulkReplay: (queueName: string, body: DlqBulkReplayRequest): Promise<DlqBulkReplayResult> =>
    apiClient.request<DlqBulkReplayResult>(
      `/ops/queues/${encodeURIComponent(queueName)}/failed/replay`,
      { method: 'POST', body },
    ),

  discard: (
    queueName: string,
    jobId: string,
    body: DlqDiscardRequest,
  ): Promise<DlqDiscardResult> =>
    apiClient.request<DlqDiscardResult>(
      `/ops/queues/${encodeURIComponent(queueName)}/failed/${encodeURIComponent(jobId)}/discard`,
      { method: 'POST', body },
    ),

  pause: (queueName: string): Promise<QueueStateResult> =>
    apiClient.request<QueueStateResult>(`/ops/queues/${encodeURIComponent(queueName)}/pause`, {
      method: 'POST',
    }),

  resume: (queueName: string): Promise<QueueStateResult> =>
    apiClient.request<QueueStateResult>(`/ops/queues/${encodeURIComponent(queueName)}/resume`, {
      method: 'POST',
    }),
};

/* --- TREASURY ------------------------------------------------------------- */

export const treasuryApi = {
  float: (): Promise<FloatStatus> => apiClient.request<FloatStatus>('/treasury/float'),

  history: (query: FloatHistoryQuery): Promise<readonly FloatHistoryPoint[]> =>
    apiClient.request<readonly FloatHistoryPoint[]>('/treasury/float/history', {
      query: asQuery(query),
    }),

  recordTopUp: (body: FloatTopUpRequest): Promise<FloatTopUpResult> =>
    apiClient.request<FloatTopUpResult>('/treasury/float/topups', {
      method: 'POST',
      body,
      idempotencyKey: body.idempotencyKey,
    }),

  alerts: (): Promise<readonly TreasuryAlert[]> =>
    apiClient.request<readonly TreasuryAlert[]>('/treasury/alerts'),
};

/* --- AUDIT ---------------------------------------------------------------- */

export const auditApi = {
  list: (query: AuditQuery): Promise<Paginated<AuditLogRow>> =>
    apiClient.request<Paginated<AuditLogRow>>('/audit', { query: asQuery(query) }),
};
