import type {
  AmlAlertQuery,
  AuditQuery,
  DlqJobQuery,
  KycReviewQuery,
  LedgerEntryQuery,
  TransactionSearchQuery,
} from './types/admin-api.types';

/**
 * TanStack Query keys, centralised so an invalidation after a decision cannot
 * miss a cache that a feature module built with a slightly different tuple.
 */
export const queryKeys = {
  session: ['session'] as const,

  kyc: {
    all: ['kyc'] as const,
    list: (query: KycReviewQuery) => ['kyc', 'list', query] as const,
    detail: (userId: string) => ['kyc', 'detail', userId] as const,
  },

  aml: {
    all: ['aml'] as const,
    list: (query: AmlAlertQuery) => ['aml', 'list', query] as const,
    detail: (alertId: string) => ['aml', 'detail', alertId] as const,
  },

  transactions: {
    all: ['transactions'] as const,
    search: (query: TransactionSearchQuery) => ['transactions', 'search', query] as const,
    detail: (txId: string) => ['transactions', 'detail', txId] as const,
    timeline: (txId: string) => ['transactions', 'timeline', txId] as const,
  },

  ledger: {
    all: ['ledger'] as const,
    accounts: ['ledger', 'accounts'] as const,
    entries: (accountCode: string, query: LedgerEntryQuery) =>
      ['ledger', 'entries', accountCode, query] as const,
    trialBalance: ['ledger', 'trial-balance'] as const,
    fxBridge: ['ledger', 'fx-bridge'] as const,
  },

  ops: {
    all: ['ops'] as const,
    queues: ['ops', 'queues'] as const,
    failed: (queueName: string, query: DlqJobQuery) =>
      ['ops', 'failed', queueName, query] as const,
    job: (queueName: string, jobId: string) => ['ops', 'job', queueName, jobId] as const,
  },

  treasury: {
    all: ['treasury'] as const,
    float: ['treasury', 'float'] as const,
    history: (days: number) => ['treasury', 'history', days] as const,
    alerts: ['treasury', 'alerts'] as const,
  },

  audit: {
    all: ['audit'] as const,
    list: (query: AuditQuery) => ['audit', 'list', query] as const,
  },
} as const;
