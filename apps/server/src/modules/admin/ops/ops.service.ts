/**
 * Queue operations and the dead-letter view.
 *
 * The rule that shapes everything here: a replay is NEVER a blind retry. By the time an
 * operator looks at a failed job, the transaction it belongs to may have moved on - a
 * webhook may have confirmed the payout, or an expiry sweep may have closed it. Re-running
 * the old job against the new state would apply a decision taken against a state that no
 * longer exists. So a replay first re-validates the CURRENT transaction status, and is
 * refused (and says why) if the job no longer applies.
 */
import { Injectable } from '@nestjs/common';
import type { Job } from 'bullmq';
import { newId } from '../../../common';
import {
  NotFoundError,
  type AuthenticatedAdmin,
} from '../../../common';
import {
  QUEUE,
  QUEUE_NAMES,
  PrismaService,
  QueueService,
  type QueueName,
} from '../../../infrastructure';
import {
  TX_STATUS,
  type DlqBulkReplayResult,
  type DlqDiscardResult,
  type DlqJobDetail,
  type DlqJobListItem,
  type DlqJobQuery,
  type DlqReplayResult,
  type Paginated,
  type QueueStateResult,
  type QueueStats,
  type TxStatus,
} from '@corridor/shared';
import { AuditService } from '../../audit/audit.service';

/**
 * For each queue, the transaction states in which its job is still meaningful. Anything
 * else means the transaction has moved on and a replay would be stale.
 *
 * Queues absent from the map (webhooks, notifications, maintenance, screening) are
 * idempotent by construction and carry no state precondition, so their replays are always
 * allowed.
 */
const REPLAYABLE_STATES: Partial<Record<QueueName, readonly TxStatus[]>> = {
  [QUEUE.PAYOUT_DISPATCH]: [TX_STATUS.PAYIN_RESERVED, TX_STATUS.PAYOUT_QUEUED, TX_STATUS.PAYOUT_UNKNOWN],
  [QUEUE.PAYOUT_POLL]: [TX_STATUS.PAYOUT_DISPATCHED, TX_STATUS.PAYOUT_UNKNOWN],
  [QUEUE.PAYIN_CAPTURE]: [TX_STATUS.PAYOUT_CONFIRMED, TX_STATUS.PAYIN_CAPTURING, TX_STATUS.CAPTURE_FAILED],
  [QUEUE.PAYIN_VOID]: [TX_STATUS.PAYOUT_REJECTED, TX_STATUS.PAYIN_VOIDING],
  [QUEUE.PAYIN_REFUND]: [TX_STATUS.REFUND_PENDING],
};

const WINDOW_MS = 5 * 60 * 1_000;

/** Jobs per minute over the window, floored to one decimal. A rate, not money. */
function perMinute(count: number): number {
  return Math.floor((count * 10) / (WINDOW_MS / 60_000)) / 10;
}

@Injectable()
export class OpsService {
  constructor(
    private readonly queues: QueueService,
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** Queue names are validated against the registry, never trusted from the URL. */
  assertQueue(name: string): QueueName {
    if (!(QUEUE_NAMES as readonly string[]).includes(name)) throw new NotFoundError('queue', name);
    return name as QueueName;
  }

  async stats(): Promise<readonly QueueStats[]> {
    const base = await this.queues.stats();
    const since = Date.now() - WINDOW_MS;

    return Promise.all(
      base.map(async (s) => {
        const q = this.queues.queue(s.name);
        const [oldest] = await q.getJobs(['waiting'], 0, 0, true);
        // Throughput over a short window, from the most recent finished jobs. Bounded, so
        // a deep history cannot make the ops screen slow.
        const [done, failed] = await Promise.all([
          q.getJobs(['completed'], 0, 199, false),
          q.getJobs(['failed'], 0, 199, false),
        ]);
        const recent = (jobs: Job[]): number =>
          jobs.filter((j) => (j.finishedOn ?? 0) >= since).length;

        return {
          queueName: s.name,
          waiting: s.waiting,
          active: s.active,
          delayed: s.delayed,
          failed: s.failed,
          completed: s.completed,
          paused: s.paused,
          completedPerMinute: perMinute(recent(done)),
          failedPerMinute: perMinute(recent(failed)),
          oldestWaitingAgeSeconds: oldest
            ? Math.max(0, Math.floor((Date.now() - oldest.timestamp) / 1_000))
            : null,
        };
      }),
    );
  }

  async failedJobs(queueName: string, query: DlqJobQuery): Promise<Paginated<DlqJobListItem>> {
    const name = this.assertQueue(queueName);
    const limit = Math.min(query.limit ?? 25, 100);
    // The cursor is a plain offset: failed jobs have no stable sortable key of their own.
    const start = query.cursor ? Number.parseInt(query.cursor, 10) || 0 : 0;

    const jobs = await this.queues.queue(name).getFailed(start, start + limit);
    const filtered = query.jobName ? jobs.filter((j) => j.name === query.jobName) : jobs;
    const hasMore = filtered.length > limit;
    const page = hasMore ? filtered.slice(0, limit) : filtered;

    return {
      items: page.map((j) => this.toListItem(name, j)),
      nextCursor: hasMore ? String(start + limit) : null,
      hasMore,
    };
  }

  async failedJob(queueName: string, jobId: string): Promise<DlqJobDetail> {
    const name = this.assertQueue(queueName);
    const job = await this.requireJob(name, jobId);
    const txId = OpsService.txIdOf(job);
    const tx = txId
      ? await this.prisma.client.transaction.findUnique({ where: { id: txId }, select: { status: true } })
      : null;
    const verdict = this.replayVerdict(name, tx?.status ?? null);

    return {
      jobId,
      queueName: name,
      jobName: job.name,
      txId,
      attemptsMade: job.attemptsMade,
      maxAttempts: job.opts.attempts ?? 1,
      failedReason: job.failedReason ?? '',
      stackTrace: (job.stacktrace ?? []).join('\n'),
      payload: job.data as unknown,
      enqueuedAt: new Date(job.timestamp).toISOString(),
      failedAt: new Date(job.finishedOn ?? job.timestamp).toISOString(),
      // The transaction's status NOW, not when the job failed. Surfacing this is the point.
      currentTxStatus: tx?.status ?? null,
      replaySafe: verdict.safe,
      replayBlockedReason: verdict.reason,
    };
  }

  async replay(queueName: string, jobId: string, admin: AuthenticatedAdmin): Promise<DlqReplayResult> {
    const name = this.assertQueue(queueName);
    const job = await this.requireJob(name, jobId);
    const txId = OpsService.txIdOf(job);
    const tx = txId
      ? await this.prisma.client.transaction.findUnique({ where: { id: txId }, select: { status: true } })
      : null;
    const verdict = this.replayVerdict(name, tx?.status ?? null);

    if (!verdict.safe) {
      const auditLogId = await this.audit.record({
        actorType: 'admin',
        actorId: admin.id,
        action: 'dlq.replay.refused',
        entityType: 'queue_job',
        entityId: `${name}:${jobId}`,
        payload: { txId, currentStatus: tx?.status ?? null, reason: verdict.reason },
      });
      return {
        jobId,
        queueName: name,
        outcome: 'REJECTED_BY_FSM',
        newJobId: null,
        txStatusAtReplay: tx?.status ?? null,
        message: verdict.reason ?? 'the transaction has moved on',
        auditLogId,
      };
    }

    // A FRESH id: BullMQ refuses to re-add an id it has seen, even a failed one.
    const newJobId = await this.queues.replay(name, job.name, job.data as object, jobId, newId());
    await job.remove();

    const auditLogId = await this.audit.record({
      actorType: 'admin',
      actorId: admin.id,
      action: 'dlq.replayed',
      entityType: 'queue_job',
      entityId: `${name}:${jobId}`,
      payload: { newJobId, txId, statusAtReplay: tx?.status ?? null },
    });
    return {
      jobId,
      queueName: name,
      outcome: 'REVALIDATED_AND_ENQUEUED',
      newJobId,
      txStatusAtReplay: tx?.status ?? null,
      message: 'the transaction state still allows this job; it was re-enqueued',
      auditLogId,
    };
  }

  async bulkReplay(
    queueName: string,
    jobIds: readonly string[],
    admin: AuthenticatedAdmin,
  ): Promise<DlqBulkReplayResult> {
    const name = this.assertQueue(queueName);
    const results: DlqReplayResult[] = [];
    // Sequential, not parallel: each replay re-reads the transaction, and two replays for
    // the same transaction racing each other is the situation re-validation exists to avoid.
    for (const id of jobIds) results.push(await this.replay(name, id, admin));
    return {
      queueName: name,
      results,
      enqueuedCount: results.filter((r) => r.outcome === 'REVALIDATED_AND_ENQUEUED').length,
      rejectedCount: results.filter((r) => r.outcome === 'REJECTED_BY_FSM').length,
    };
  }

  async discard(
    queueName: string,
    jobId: string,
    reason: string,
    admin: AuthenticatedAdmin,
  ): Promise<DlqDiscardResult> {
    const name = this.assertQueue(queueName);
    const job = await this.requireJob(name, jobId);
    const snapshot = { data: job.data as unknown, failedReason: job.failedReason };
    await job.remove();

    // The payload is copied into the audit row first: discarding deletes the only other
    // copy, and a discarded money-path job must remain reconstructable.
    const auditLogId = await this.audit.record({
      actorType: 'admin',
      actorId: admin.id,
      action: 'dlq.discarded',
      entityType: 'queue_job',
      entityId: `${name}:${jobId}`,
      payload: { reason, ...snapshot },
    });
    return { jobId, discarded: true, auditLogId };
  }

  async setPaused(queueName: string, paused: boolean, admin: AuthenticatedAdmin): Promise<QueueStateResult> {
    const name = this.assertQueue(queueName);
    if (paused) await this.queues.pause(name);
    else await this.queues.resume(name);

    const auditLogId = await this.audit.record({
      actorType: 'admin',
      actorId: admin.id,
      action: paused ? 'queue.paused' : 'queue.resumed',
      entityType: 'queue',
      entityId: name,
    });
    return { queueName: name, paused, auditLogId };
  }

  private replayVerdict(
    name: QueueName,
    status: TxStatus | null,
  ): { safe: boolean; reason: string | null } {
    const allowed = REPLAYABLE_STATES[name];
    if (allowed === undefined) return { safe: true, reason: null };
    if (status === null) {
      return { safe: false, reason: 'the job carries no transaction, so its state cannot be checked' };
    }
    if (allowed.includes(status)) return { safe: true, reason: null };
    return {
      safe: false,
      reason: `the transaction is now ${status}; this job only applies in ${allowed.join(', ')}`,
    };
  }

  private async requireJob(name: QueueName, jobId: string): Promise<Job> {
    const job = await this.queues.queue(name).getJob(jobId);
    if (!job) throw new NotFoundError('job', jobId);
    return job;
  }

  private static txIdOf(job: Job): string | null {
    const data = job.data as { txId?: unknown } | null;
    return typeof data?.txId === 'string' ? data.txId : null;
  }

  private toListItem(name: QueueName, job: Job): DlqJobListItem {
    return {
      jobId: job.id ?? '',
      queueName: name,
      jobName: job.name,
      txId: OpsService.txIdOf(job),
      attemptsMade: job.attemptsMade,
      failedReason: job.failedReason ?? '',
      failedAt: new Date(job.finishedOn ?? job.timestamp).toISOString(),
    };
  }
}
