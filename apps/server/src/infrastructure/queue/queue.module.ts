/**
 * BullMQ wiring.
 *
 * The queue connection is the `REDIS_QUEUE_URL` database, separate from the cache one
 * (architecture.md storage model), so a queue backlog cannot evict an idempotency key.
 *
 * Workers live in a dedicated process (`src/main.worker.ts`) sharing this exact DI
 * container: identical services, no HTTP listener. That isolates API latency from job
 * throughput — a burst of payout polls cannot slow a user's initiation request — while
 * keeping one definition of every service.
 */
import { Global, Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { APP_CONFIG, type AppConfig } from '../../config';
import { QUEUE_NAMES } from './queue.constants';
import { QueueService } from './queue.service';

@Global()
@Module({
  imports: [
    BullModule.forRootAsync({
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig) => ({
        connection: parseRedisUrl(config.redis.queueUrl),
        defaultJobOptions: {
          // Jobs are small; keeping a bounded history is what makes the admin DLQ and
          // queue views usable without unbounded Redis growth.
          removeOnComplete: { age: 7 * 24 * 3_600, count: 10_000 },
          removeOnFail: false,
        },
      }),
    }),
    ...QUEUE_NAMES.map((name) => BullModule.registerQueue({ name })),
  ],
  providers: [QueueService],
  exports: [BullModule, QueueService],
})
export class QueueModule {}

/** BullMQ wants a connection object, not a URL, and needs the db index honoured. */
export function parseRedisUrl(url: string): {
  host: string;
  port: number;
  db: number;
  username?: string;
  password?: string;
  maxRetriesPerRequest: null;
} {
  const parsed = new URL(url);
  const db = Number.parseInt(parsed.pathname.replace('/', ''), 10);
  return {
    host: parsed.hostname,
    port: Number.parseInt(parsed.port === '' ? '6379' : parsed.port, 10),
    db: Number.isNaN(db) ? 0 : db,
    ...(parsed.username === '' ? {} : { username: parsed.username }),
    ...(parsed.password === '' ? {} : { password: parsed.password }),
    // BullMQ requires null here: it manages its own blocking-command retries.
    maxRetriesPerRequest: null,
  };
}
