import { Module } from '@nestjs/common';
import { CommonModule } from './common';
import { ConfigModule } from './config';
import { PrismaModule, ProviderHttpModule, QueueModule, RedisModule, StorageModule } from './infrastructure';
import { AuditModule } from './modules/audit/audit.module';
import { AuthModule } from './modules/auth';
import { WorkersModule } from './modules/workers/workers.module';

/**
 * The worker process's root: the same infrastructure as the API, plus every queue
 * consumer, and no HTTP listener.
 *
 * Separate from `AppModule` so that scaling payout throughput does not mean scaling the
 * API, and a crashing processor cannot take request handling down with it.
 */
@Module({
  imports: [
    ConfigModule,
    PrismaModule,
    RedisModule,
    QueueModule,
    StorageModule,
    ProviderHttpModule,
    CommonModule,
    AuditModule,
    AuthModule,
    WorkersModule,
  ],
})
export class WorkerModule {}
