import 'reflect-metadata';
// Loads apps/server/.env into the environment BEFORE the config module validates it. The
// application never reads process.env itself; this only populates it from the file.
import 'dotenv/config';
import { NestFactory } from '@nestjs/core';
import { buildAppConfig } from './config';
import { AppLogger, QUEUE, QueueService, REPEATABLE } from './infrastructure';
import { WorkerModule } from './worker.module';

async function bootstrap(): Promise<void> {
  const config = buildAppConfig();

  const app = await NestFactory.createApplicationContext(WorkerModule, { bufferLogs: true });
  app.useLogger(new AppLogger(config.logLevel, !config.isProduction));
  app.enableShutdownHooks();

  // Idempotent: BullMQ keys a repeatable by name + cron, so every worker instance can run
  // this at boot without duplicating the schedule.
  await app.get(QueueService).registerRepeatable([
    { queue: QUEUE.RECONCILIATION, ...REPEATABLE.PAYOUT_UNKNOWN_SWEEP },
    { queue: QUEUE.RECONCILIATION, ...REPEATABLE.FULL_RECONCILIATION },
    { queue: QUEUE.MAINTENANCE, ...REPEATABLE.AUTH_EXPIRY },
    { queue: QUEUE.MAINTENANCE, ...REPEATABLE.AUTH_TIMEOUT },
    { queue: QUEUE.MAINTENANCE, ...REPEATABLE.IDEM_SWEEP },
    { queue: QUEUE.MAINTENANCE, ...REPEATABLE.HOLD_SWEEP },
    { queue: QUEUE.MAINTENANCE, ...REPEATABLE.FLOAT_SNAPSHOT },
    { queue: QUEUE.MAINTENANCE, ...REPEATABLE.FX_ROUNDING_SWEEP },
    { queue: QUEUE.MAINTENANCE, ...REPEATABLE.SANCTIONS_LIST_REFRESH },
  ]);
}

void bootstrap();
