import { Module } from '@nestjs/common';
import { PrismaModule } from '../../infrastructure';
import { FeeService } from './fee.service';
import { QuotesController } from './quotes.controller';
import { QuotesService } from './quotes.service';

/**
 * Pricing. Imports no ledger and no provider: a quote is a read-path computation,
 * and keeping the dependency absent means a pricing bug cannot post an entry or
 * reach an operator.
 */
@Module({
  imports: [PrismaModule],
  controllers: [QuotesController],
  providers: [FeeService, QuotesService],
  exports: [QuotesService, FeeService],
})
export class QuotesModule {}
