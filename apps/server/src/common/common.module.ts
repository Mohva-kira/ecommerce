import { Global, Module } from '@nestjs/common';
import { AuditModule } from '../modules/audit/audit.module';
import { IdempotencyGuard } from './idempotency/idempotency.guard';
import { IdempotencyInterceptor } from './idempotency/idempotency.interceptor';
import { IdempotencyService } from './idempotency/idempotency.service';
import { AuditLogInterceptor } from './interceptors/audit-log.interceptor';
import { ResponseEnvelopeInterceptor } from './interceptors/response-envelope.interceptor';
import { ParityService } from './money/parity.service';

/**
 * The cross-cutting layer. Global so a feature module never has to re-import the
 * idempotency or money primitives — and so the idempotency plumbing cannot be
 * accidentally omitted from a financial module.
 */
@Global()
@Module({
  imports: [AuditModule],
  providers: [
    ParityService,
    IdempotencyService,
    IdempotencyGuard,
    IdempotencyInterceptor,
    ResponseEnvelopeInterceptor,
    AuditLogInterceptor,
  ],
  exports: [
    ParityService,
    IdempotencyService,
    IdempotencyGuard,
    IdempotencyInterceptor,
    ResponseEnvelopeInterceptor,
    AuditLogInterceptor,
  ],
})
export class CommonModule {}
