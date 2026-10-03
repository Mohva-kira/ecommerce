import { Module } from '@nestjs/common';
import { PrismaModule } from '../../infrastructure';
import { AuditModule } from '../audit/audit.module';
import { ComplianceModule } from '../compliance';
import { LedgerModule } from '../ledger';
import { PaymentInModule } from '../payment-in';
import { PaymentOutModule } from '../payment-out';
import { TransactionEngineModule } from '../transaction-engine/transaction-engine.module';
import { PayoutDispatchProcessor } from '../transaction-engine/processors/payout-dispatch.processor';
import { PayoutPollProcessor } from '../transaction-engine/processors/payout-poll.processor';
import {
  PayInCaptureProcessor,
  PayInRefundProcessor,
  PayInVoidProcessor,
} from '../transaction-engine/processors/payin-settlement.processor';
import { WebhookProcessor } from '../transaction-engine/processors/webhook.processor';
import { DlqListener } from './dlq.listener';
import { MaintenanceProcessor } from './maintenance.processor';
import { NotificationsProcessor } from './notifications.processor';
import { ReconciliationProcessor } from './reconciliation.processor';
import { ScreeningProcessor } from './screening.processor';

/**
 * Everything that consumes a queue.
 *
 * Imported only by the worker entry point (`main.worker.ts`), never by the HTTP app. The
 * two run as separate processes sharing one DI graph, so a burst of payout polls cannot
 * slow a user's initiation request - and a processor crashing cannot take the API down.
 */
@Module({
  imports: [
    PrismaModule,
    AuditModule,
    ComplianceModule,
    LedgerModule,
    PaymentInModule,
    PaymentOutModule,
    TransactionEngineModule,
  ],
  providers: [
    PayoutDispatchProcessor,
    PayoutPollProcessor,
    PayInCaptureProcessor,
    PayInVoidProcessor,
    PayInRefundProcessor,
    WebhookProcessor,
    MaintenanceProcessor,
    ReconciliationProcessor,
    NotificationsProcessor,
    ScreeningProcessor,
    DlqListener,
  ],
})
export class WorkersModule {}
