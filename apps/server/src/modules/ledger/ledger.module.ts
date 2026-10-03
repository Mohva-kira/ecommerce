import { Module } from '@nestjs/common';
import { PrismaModule } from '../../infrastructure';
import { BalanceService } from './balance.service';
import { LedgerAccountsService } from './ledger-accounts.service';
import { PostingService } from './posting.service';
import { RoundingSweepService } from './rounding-sweep.service';

/**
 * The accounting boundary.
 *
 * Exports the posting and read services but not the Prisma ledger delegates, so the
 * only way another module can affect the books is through `PostingService.post`.
 */
@Module({
  imports: [PrismaModule],
  providers: [LedgerAccountsService, PostingService, BalanceService, RoundingSweepService],
  exports: [PostingService, BalanceService, LedgerAccountsService, RoundingSweepService],
})
export class LedgerModule {}
