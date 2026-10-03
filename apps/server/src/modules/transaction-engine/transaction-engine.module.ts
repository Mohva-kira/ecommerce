import { Module } from '@nestjs/common';
import { PrismaModule } from '../../infrastructure';
import { AuthModule } from '../auth';
import { ComplianceModule } from '../compliance';
import { LedgerModule } from '../ledger';
import { PaymentInModule } from '../payment-in';
import { QuotesModule } from '../quotes';
import { TransitionService } from './fsm/transition.service';
import { PayoutResolutionService } from './payout-resolution.service';
import { TransfersController } from './transfers.controller';
import { TransfersService } from './transfers.service';

/**
 * The transaction engine's HTTP-facing half: initiation, the state machine, history.
 *
 * Queue processors are NOT here. They live in `WorkersModule` and are loaded only by the
 * worker process, so importing this module into the API does not start any consumers.
 */
@Module({
  imports: [
    PrismaModule,
    AuthModule,
    ComplianceModule,
    LedgerModule,
    PaymentInModule,
    QuotesModule,
  ],
  controllers: [TransfersController],
  providers: [TransitionService, PayoutResolutionService, TransfersService],
  exports: [TransitionService, PayoutResolutionService, TransfersService],
})
export class TransactionEngineModule {}
