/**
 * Notifications: push, SMS, email.
 *
 * Never on the money path. A failed notification must not fail, retry or delay a
 * transfer, which is why it has its own queue with its own small retry budget rather
 * than being a step inside the capture processor.
 *
 * No push or SMS provider is chosen in the specs, so delivery is logged. The shape of
 * the job (transaction id, kind, channel) is the part that matters: swapping in Expo
 * Push or an SMS gateway changes only `deliver`.
 */
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';
import { PrismaService, QUEUE, type NotificationJob } from '../../infrastructure';

@Processor(QUEUE.NOTIFICATIONS, { concurrency: 30 })
export class NotificationsProcessor extends WorkerHost {
  private readonly logger = new Logger(NotificationsProcessor.name);

  constructor(private readonly prisma: PrismaService) {
    super();
  }

  async process(job: Job<NotificationJob>): Promise<void> {
    const { txId, kind, channel } = job.data;

    const transaction = await this.prisma.client.transaction.findUnique({
      where: { id: txId },
      select: { reference: true, senderId: true, status: true },
    });
    if (!transaction) return;

    await this.deliver(channel, transaction.senderId, `${kind} ${transaction.reference}`);
  }

  private deliver(channel: NotificationJob['channel'], userId: string, message: string): Promise<void> {
    this.logger.log(`[${channel}] user ${userId}: ${message}`);
    return Promise.resolve();
  }
}
