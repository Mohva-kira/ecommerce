/**
 * Typed enqueue façade.
 *
 * Every producer goes through here so the deterministic `jobId` convention cannot be
 * forgotten: a duplicate webhook or a retried HTTP request must not be able to create
 * a second dispatch job, and that guarantee lives in one file rather than at a dozen
 * call sites.
 */
import { Inject, Injectable, Logger } from '@nestjs/common';
import { getQueueToken } from '@nestjs/bullmq';
import { ModuleRef } from '@nestjs/core';
import type { JobsOptions, Queue } from 'bullmq';
import {
  PAYOUT_POLL_LADDER_MS,
  QUEUE,
  QUEUE_NAMES,
  QUEUE_OPTIONS,
  jobIds,
  type QueueName,
} from './queue.constants';

export interface PayoutDispatchJob {
  readonly txId: string;
}
export interface PayoutPollJob {
  readonly txId: string;
  readonly attempt: number;
}
export interface PayInCaptureJob {
  readonly txId: string;
}
export interface PayInVoidJob {
  readonly txId: string;
  readonly reason: string;
}
export interface PayInRefundJob {
  readonly txId: string;
  readonly reason: string;
  readonly adminUserId?: string;
}
export interface ScreeningJob {
  readonly txId: string;
}
export interface WebhookProcessJob {
  readonly webhookEventId: string;
}
export interface NotificationJob {
  readonly txId: string;
  readonly kind: 'TRANSFER_COMPLETED' | 'TRANSFER_FAILED' | 'TRANSFER_REVERSED' | 'KYC_DECISION';
  readonly channel: 'PUSH' | 'SMS' | 'EMAIL';
}
export interface DlqJob {
  readonly originQueue: string;
  readonly originJobId: string;
  readonly originJobName: string;
  readonly payload: unknown;
  readonly failedReason: string;
  readonly attemptsMade: number;
  readonly severity: 'P1' | 'P2' | 'P3';
  readonly txId: string | null;
}

@Injectable()
export class QueueService {
  private readonly logger = new Logger(QueueService.name);
  private readonly queues = new Map<QueueName, Queue>();

  constructor(@Inject(ModuleRef) private readonly moduleRef: ModuleRef) {}

  queue(name: QueueName): Queue {
    let q = this.queues.get(name);
    if (q === undefined) {
      q = this.moduleRef.get<Queue>(getQueueToken(name), { strict: false });
      this.queues.set(name, q);
    }
    return q;
  }

  private async add<T extends object>(
    name: QueueName,
    jobName: string,
    data: T,
    jobId: string,
    extra: JobsOptions = {},
  ): Promise<void> {
    await this.queue(name).add(jobName, data, {
      ...QUEUE_OPTIONS[name],
      ...extra,
      // Deterministic: BullMQ refuses a second job with the same id while the first
      // exists, which is the cheapest possible dedupe and needs no coordination.
      jobId,
    });
  }

  async enqueuePayoutDispatch(txId: string): Promise<void> {
    await this.add(QUEUE.PAYOUT_DISPATCH, 'dispatch', { txId }, jobIds.payoutDispatch(txId));
  }

  /**
   * Schedules the next poll on the ladder. Self-rescheduling rather than a loop inside
   * one job: each poll is independently visible, and a ladder that stops is obvious.
   */
  async enqueuePayoutPoll(txId: string, attempt: number, delayMsOverride?: number): Promise<void> {
    const delay =
      delayMsOverride ?? PAYOUT_POLL_LADDER_MS[attempt - 1] ?? PAYOUT_POLL_LADDER_MS.at(-1) ?? 30_000;
    await this.add(
      QUEUE.PAYOUT_POLL,
      'poll',
      { txId, attempt },
      jobIds.payoutPoll(txId, attempt),
      { delay },
    );
  }

  async enqueueCapture(txId: string): Promise<void> {
    await this.add(QUEUE.PAYIN_CAPTURE, 'capture', { txId }, jobIds.capture(txId));
  }

  async enqueueVoid(txId: string, reason: string): Promise<void> {
    await this.add(QUEUE.PAYIN_VOID, 'void', { txId, reason }, jobIds.void(txId));
  }

  async enqueueRefund(txId: string, reason: string, adminUserId?: string): Promise<void> {
    await this.add(
      QUEUE.PAYIN_REFUND,
      'refund',
      { txId, reason, ...(adminUserId === undefined ? {} : { adminUserId }) },
      jobIds.refund(txId),
    );
  }

  async enqueueScreeningEnrichment(txId: string): Promise<void> {
    await this.add(QUEUE.COMPLIANCE_SCREENING, 'enrich', { txId }, jobIds.screening(txId));
  }

  /**
   * A provider that authorized synchronously, routed through the webhook queue anyway.
   *
   * There is exactly ONE code path that opens the payout phase, and it is driven by an
   * event rather than by the HTTP request. Two entry points into phase 2 would be two
   * places to get the 2PC ordering of invariant #2 wrong.
   */
  async enqueueSynchronousAuthorization(txId: string, intentRef: string): Promise<void> {
    await this.add(
      QUEUE.WEBHOOK_PROCESS,
      'payin.authorized.synchronous',
      { txId, intentRef },
      `payin-auth-sync:${txId}`,
    );
  }

  async enqueueWebhookProcessing(webhookEventId: string): Promise<void> {
    await this.add(
      QUEUE.WEBHOOK_PROCESS,
      'process',
      { webhookEventId },
      jobIds.webhook(webhookEventId),
    );
  }

  async enqueueNotification(job: NotificationJob): Promise<void> {
    await this.add(
      QUEUE.NOTIFICATIONS,
      job.kind,
      job,
      `${jobIds.notification(job.txId, job.kind)}:${job.channel}`,
    );
  }

  async enqueueDlq(job: DlqJob): Promise<void> {
    await this.add(
      QUEUE.DLQ,
      job.originQueue,
      job,
      `dlq:${job.originQueue}:${job.originJobId}`,
    );
  }

  /**
   * Re-enqueues a DLQ'd job with a FRESH jobId suffix.
   *
   * Never `job.retry()`: the transaction's state may have moved on since the failure,
   * so the replay must re-validate the current FSM state against the transition table
   * first (done by the DLQ service) and then run as a new job. A blind retry would
   * re-apply a decision taken against a state that no longer exists.
   */
  async replay(
    originQueue: QueueName,
    originJobName: string,
    payload: object,
    originJobId: string,
    nonce: string,
  ): Promise<string> {
    const jobId = jobIds.replay(originJobId, nonce);
    await this.add(originQueue, originJobName, payload, jobId);
    return jobId;
  }

  /** Installs the repeatable schedules. Idempotent: BullMQ keys them by name + cron. */
  async registerRepeatable(
    entries: ReadonlyArray<{ queue: QueueName; name: string; cron: string }>,
  ): Promise<void> {
    for (const entry of entries) {
      await this.queue(entry.queue).add(
        entry.name,
        { scheduled: true },
        {
          repeat: { pattern: entry.cron },
          jobId: `repeat:${entry.name}`,
          removeOnComplete: { count: 100 },
          removeOnFail: { count: 100 },
        },
      );
      this.logger.log(`registered repeatable ${entry.queue}/${entry.name} (${entry.cron})`);
    }
  }

  /** Depth snapshot for the admin ops view and /readyz. */
  async stats(): Promise<
    ReadonlyArray<{
      name: QueueName;
      waiting: number;
      active: number;
      delayed: number;
      failed: number;
      completed: number;
      paused: boolean;
    }>
  > {
    const out = [];
    for (const name of QUEUE_NAMES) {
      const q = this.queue(name);
      const counts = await q.getJobCounts('waiting', 'active', 'delayed', 'failed', 'completed');
      out.push({
        name,
        waiting: counts.waiting ?? 0,
        active: counts.active ?? 0,
        delayed: counts.delayed ?? 0,
        failed: counts.failed ?? 0,
        completed: counts.completed ?? 0,
        paused: await q.isPaused(),
      });
    }
    return out;
  }

  async pause(name: QueueName): Promise<void> {
    await this.queue(name).pause();
  }

  async resume(name: QueueName): Promise<void> {
    await this.queue(name).resume();
  }
}
