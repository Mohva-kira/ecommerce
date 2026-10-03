/**
 * Queue names, retry policies and DETERMINISTIC job ids.
 *
 * The retry counts are not tuning knobs; each one encodes a financial decision:
 *
 *  - `payout.dispatch` gets THREE attempts only. An ambiguous dispatch must reach
 *    `PAYOUT_UNKNOWN` fast rather than being retried: retrying a disbursement that
 *    may already have succeeded is how a double credit happens. Only a network error
 *    or a 5xx is retried at all; a 4xx fails immediately.
 *  - `payin.capture` gets EIGHT attempts with a 60s cap. The money is already out of
 *    the float, so this must eventually succeed; exhaustion is a treasury loss event
 *    (`CAPTURE_FAILED`) and a P1 alert, not a shrug.
 *  - `payin.void` front-loads its first three attempts at 1+2+4s to meet the 15s
 *    void SLA of success criterion #5.
 *
 * `jobId` is deterministic (`payout-dispatch:{txId}`), so BullMQ itself dedupes: a
 * webhook delivered twice physically cannot create two dispatch jobs, independently
 * of the idempotency layer.
 */
import type { JobsOptions } from 'bullmq';

export const QUEUE = {
  PAYOUT_DISPATCH: 'payout.dispatch',
  PAYOUT_POLL: 'payout.poll',
  PAYIN_CAPTURE: 'payin.capture',
  PAYIN_VOID: 'payin.void',
  PAYIN_REFUND: 'payin.refund',
  COMPLIANCE_SCREENING: 'compliance.screening',
  WEBHOOK_PROCESS: 'webhook.process',
  NOTIFICATIONS: 'notifications',
  RECONCILIATION: 'reconciliation',
  MAINTENANCE: 'maintenance',
  DLQ: 'dlq',
} as const;
export type QueueName = (typeof QUEUE)[keyof typeof QUEUE];
export const QUEUE_NAMES = Object.values(QUEUE) as readonly QueueName[];

/** `removeOnFail: false` everywhere, so the failed job and its DLQ record coexist. */
const KEEP_HISTORY = {
  removeOnComplete: { age: 7 * 24 * 3_600, count: 10_000 },
  removeOnFail: false,
} as const;

export const QUEUE_OPTIONS: Readonly<Record<QueueName, JobsOptions>> = {
  [QUEUE.PAYOUT_DISPATCH]: {
    attempts: 3,
    backoff: { type: 'exponential', delay: 1_000 },
    ...KEEP_HISTORY,
  },
  // Each poll is an INDEPENDENT job that reschedules the next one, rather than a job
  // that sleeps. That way every poll is individually observable in the admin ops view
  // and a stuck ladder is visible instead of hidden inside one long-running job.
  [QUEUE.PAYOUT_POLL]: { attempts: 1, ...KEEP_HISTORY },
  [QUEUE.PAYIN_CAPTURE]: {
    attempts: 8,
    backoff: { type: 'exponential', delay: 2_000 },
    ...KEEP_HISTORY,
  },
  [QUEUE.PAYIN_VOID]: {
    attempts: 6,
    // Custom strategy: 1s, 2s, 4s, then 8s/16s/30s. The first three land inside the
    // 15s SLA of success criterion #5.
    backoff: { type: 'void-sla' },
    ...KEEP_HISTORY,
  },
  [QUEUE.PAYIN_REFUND]: {
    attempts: 6,
    backoff: { type: 'exponential', delay: 5_000 },
    ...KEEP_HISTORY,
  },
  // Enrichment only. It can downgrade a transaction, never unblock a refused one, so
  // a failure here is never a money-path failure.
  [QUEUE.COMPLIANCE_SCREENING]: {
    attempts: 4,
    backoff: { type: 'exponential', delay: 5_000 },
    ...KEEP_HISTORY,
  },
  [QUEUE.WEBHOOK_PROCESS]: {
    attempts: 5,
    backoff: { type: 'exponential', delay: 2_000 },
    ...KEEP_HISTORY,
  },
  // Never on the money path: a failed push notification must not fail a transfer.
  [QUEUE.NOTIFICATIONS]: {
    attempts: 3,
    backoff: { type: 'exponential', delay: 10_000 },
    removeOnComplete: { age: 24 * 3_600, count: 5_000 },
    removeOnFail: false,
  },
  [QUEUE.RECONCILIATION]: { attempts: 2, backoff: { type: 'fixed', delay: 30_000 }, ...KEEP_HISTORY },
  [QUEUE.MAINTENANCE]: { attempts: 2, backoff: { type: 'fixed', delay: 10_000 }, ...KEEP_HISTORY },
  // 0 attempts: a DLQ job is for inspection and explicit replay only. Auto-retrying
  // the dead-letter queue would defeat its purpose.
  [QUEUE.DLQ]: { attempts: 0, removeOnComplete: false, removeOnFail: false },
};

/** The void backoff, registered on the worker as a named strategy. */
export function voidSlaBackoff(attemptsMade: number): number {
  const ladder = [1_000, 2_000, 4_000, 8_000, 16_000, 30_000];
  return ladder[Math.min(attemptsMade - 1, ladder.length - 1)] ?? 30_000;
}

/**
 * The self-rescheduling poll ladder: 2,3,5,8,13,21,34s then 30s x15.
 * Fibonacci-ish early (most operators confirm within ~20s) then flat, so the total
 * window is about 8 minutes before reconciliation takes over.
 */
export const PAYOUT_POLL_LADDER_MS: readonly number[] = [
  2_000, 3_000, 5_000, 8_000, 13_000, 21_000, 34_000,
  ...Array.from({ length: 15 }, () => 30_000),
];

/** Deterministic job ids. BullMQ dedupes on these, so a duplicate trigger is a no-op. */
export const jobIds = {
  payoutDispatch: (txId: string): string => `payout-dispatch:${txId}`,
  payoutPoll: (txId: string, attempt: number): string => `payout-poll:${txId}:${attempt}`,
  capture: (txId: string): string => `capture:${txId}`,
  void: (txId: string): string => `void:${txId}`,
  refund: (txId: string): string => `refund:${txId}`,
  screening: (txId: string): string => `screening:${txId}`,
  webhook: (webhookEventId: string): string => `webhook:${webhookEventId}`,
  notification: (txId: string, kind: string): string => `notify:${kind}:${txId}`,
  /** A replay needs a FRESH id: BullMQ would otherwise refuse it as a duplicate. */
  replay: (original: string, nonce: string): string => `${original}:replay:${nonce}`,
} as const;

/** Repeatable schedules. */
export const REPEATABLE = {
  /** The PAYOUT_UNKNOWN sweep: tight, because an indeterminate payout is a live risk. */
  PAYOUT_UNKNOWN_SWEEP: { name: 'payout-unknown-sweep', cron: '*/5 * * * *' },
  /** The full ledger-vs-provider run, off-peak. */
  FULL_RECONCILIATION: { name: 'full-reconciliation', cron: '0 2 * * *' },
  AUTH_EXPIRY: { name: 'auth-expiry', cron: '*/10 * * * *' },
  AUTH_TIMEOUT: { name: 'auth-timeout', cron: '*/2 * * * *' },
  IDEM_SWEEP: { name: 'idem-sweep', cron: '*/15 * * * *' },
  HOLD_SWEEP: { name: 'hold-sweep', cron: '*/5 * * * *' },
  FLOAT_SNAPSHOT: { name: 'float-snapshot', cron: '*/15 * * * *' },
  FX_ROUNDING_SWEEP: { name: 'fx-rounding-sweep', cron: '30 2 * * *' },
  SANCTIONS_LIST_REFRESH: { name: 'sanctions-list-refresh', cron: '0 */6 * * *' },
} as const;

/** Maintenance job names, used as the job `name` on the maintenance queue. */
export const MAINTENANCE_JOB = {
  AUTH_EXPIRY: 'auth-expiry',
  AUTH_TIMEOUT: 'auth-timeout',
  IDEM_SWEEP: 'idem-sweep',
  HOLD_SWEEP: 'hold-sweep',
  FLOAT_SNAPSHOT: 'float-snapshot',
  FX_ROUNDING_SWEEP: 'fx-rounding-sweep',
  SANCTIONS_LIST_REFRESH: 'sanctions-list-refresh',
} as const;
export type MaintenanceJob = (typeof MAINTENANCE_JOB)[keyof typeof MAINTENANCE_JOB];

export const RECONCILIATION_JOB = {
  PAYOUT_UNKNOWN_SWEEP: 'payout-unknown-sweep',
  FULL_RECONCILIATION: 'full-reconciliation',
} as const;
export type ReconciliationJob =
  (typeof RECONCILIATION_JOB)[keyof typeof RECONCILIATION_JOB];

/**
 * Where a transaction must land when a queue exhausts its attempts. Declared next to
 * the retry policy so the two can never drift apart: a queue whose exhaustion has no
 * designated safe state is a queue that can strand money.
 */
export const DLQ_SAFE_STATE: Readonly<Record<string, string | null>> = {
  [QUEUE.PAYOUT_DISPATCH]: 'PAYOUT_UNKNOWN',
  [QUEUE.PAYOUT_POLL]: 'RECONCILIATION_REQUIRED',
  [QUEUE.PAYIN_CAPTURE]: 'CAPTURE_FAILED',
  [QUEUE.PAYIN_VOID]: 'RECONCILIATION_REQUIRED',
  [QUEUE.PAYIN_REFUND]: 'RECONCILIATION_REQUIRED',
  [QUEUE.COMPLIANCE_SCREENING]: null,
  [QUEUE.WEBHOOK_PROCESS]: null,
  [QUEUE.NOTIFICATIONS]: null,
  [QUEUE.RECONCILIATION]: null,
  [QUEUE.MAINTENANCE]: null,
  [QUEUE.DLQ]: null,
};

/** Alert severity per queue, attached to the DLQ record. */
export const DLQ_SEVERITY: Readonly<Record<string, 'P1' | 'P2' | 'P3'>> = {
  [QUEUE.PAYIN_CAPTURE]: 'P1',
  [QUEUE.PAYOUT_DISPATCH]: 'P1',
  [QUEUE.PAYIN_VOID]: 'P1',
  [QUEUE.PAYIN_REFUND]: 'P1',
  [QUEUE.PAYOUT_POLL]: 'P2',
  [QUEUE.WEBHOOK_PROCESS]: 'P2',
  [QUEUE.RECONCILIATION]: 'P2',
  [QUEUE.COMPLIANCE_SCREENING]: 'P2',
  [QUEUE.MAINTENANCE]: 'P3',
  [QUEUE.NOTIFICATIONS]: 'P3',
  [QUEUE.DLQ]: 'P3',
};
