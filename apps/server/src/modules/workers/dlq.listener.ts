/**
 * Dead-letter handling.
 *
 * Listens for jobs that exhausted their attempts, across every queue, from one place.
 * Done with `QueueEvents` rather than a hook inside each processor so that no processor
 * can forget it: a queue whose exhaustion is not handled is a queue that can strand
 * money, and "remember to add it to the new processor" is not a control.
 *
 * On exhaustion it, in this order:
 *   1. writes a DLQ record (inspection and explicit replay only, 0 attempts)
 *   2. writes an audit row
 *   3. moves the transaction to the queue's designated SAFE state, if it has one
 *   4. logs at the queue's severity
 *
 * Step 3 is the reason this exists. When a payout dispatch exhausts its retries the
 * transaction must land in PAYOUT_UNKNOWN, not stay in PAYOUT_QUEUED where nothing will
 * ever look at it again.
 */
import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { QueueEvents } from 'bullmq';
import type { TxStatus } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import {
  DLQ_SAFE_STATE,
  DLQ_SEVERITY,
  QUEUE,
  QUEUE_NAMES,
  QueueService,
  parseRedisUrl,
  type QueueName,
} from '../../infrastructure';
import { APP_CONFIG, type AppConfig } from '../../config';
import { TransitionService } from '../transaction-engine/fsm/transition.service';

/**
 * Queues whose safe state is reached by a transition that must be ACCOMPANIED by a
 * journal. Forcing the status without the journal would leave the books disagreeing with
 * the transaction, so these are reported and left for a human to replay.
 *
 * Capture is the case: CAPTURE_FAILED is posted together with the J4F write-off, and a
 * bare status change would record a loss in one place and not the other.
 */
const NEVER_FORCE: ReadonlySet<QueueName> = new Set([QUEUE.PAYIN_CAPTURE]);

@Injectable()
export class DlqListener implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DlqListener.name);
  private readonly listeners: QueueEvents[] = [];

  constructor(
    private readonly queues: QueueService,
    private readonly transitions: TransitionService,
    private readonly audit: AuditService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  onModuleInit(): void {
    const connection = parseRedisUrl(this.config.redis.queueUrl);
    for (const name of QUEUE_NAMES) {
      // The DLQ itself is never listened to: a failure there must not feed back into it.
      if (name === QUEUE.DLQ) continue;

      const events = new QueueEvents(name, { connection });
      events.on('failed', ({ jobId, failedReason }) => {
        void this.handle(name, jobId, failedReason).catch((error: unknown) => {
          this.logger.error(`DLQ handling for ${name}/${jobId} failed: ${String(error)}`);
        });
      });
      this.listeners.push(events);
    }
  }

  async onModuleDestroy(): Promise<void> {
    await Promise.allSettled(this.listeners.map((l) => l.close()));
  }

  private async handle(name: QueueName, jobId: string, failedReason: string): Promise<void> {
    const job = await this.queues.queue(name).getJob(jobId);
    if (!job) return;

    // `failed` fires on final failure, but the attempt count is checked anyway: handling
    // a job that still has retries left would DLQ something that is about to succeed.
    const attempts = job.opts.attempts ?? 1;
    if (job.attemptsMade < attempts) return;

    const data = job.data as { txId?: string } | null;
    const txId = typeof data?.txId === 'string' ? data.txId : null;
    const severity = DLQ_SEVERITY[name] ?? 'P3';

    await this.queues.enqueueDlq({
      originQueue: name,
      originJobId: jobId,
      originJobName: job.name,
      payload: job.data,
      failedReason,
      attemptsMade: job.attemptsMade,
      severity,
      txId,
    });

    await this.audit.recordSafe({
      actorType: 'system',
      action: 'queue.job.exhausted',
      entityType: 'queue_job',
      entityId: `${name}:${jobId}`,
      payload: { queue: name, failedReason, attemptsMade: job.attemptsMade, txId, severity },
    });

    const safeState = DLQ_SAFE_STATE[name] ?? null;
    if (txId !== null && safeState !== null && !NEVER_FORCE.has(name)) {
      await this.transitions.forceSafeState(
        txId,
        safeState as TxStatus,
        `${name} exhausted its attempts: ${failedReason}`,
      );
    }

    const line = `${severity}: job ${name}/${jobId} exhausted ${job.attemptsMade} attempts for tx ${txId ?? 'n/a'}: ${failedReason}`;
    if (severity === 'P3') this.logger.warn(line);
    else this.logger.error(line);
  }
}
