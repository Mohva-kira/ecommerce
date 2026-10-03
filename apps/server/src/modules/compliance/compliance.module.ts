import { Module } from '@nestjs/common';
import { PrismaModule } from '../../infrastructure';
import { CeilingService } from './ceiling.service';
import { CeilingWindowService } from './ceiling-window.strategy';
import { ComplianceService } from './compliance.service';
import { ScreeningService } from './screening.service';

/**
 * The compliance gate. Imports no payment provider and no ledger: it decides whether
 * money may move, and must not be able to move it.
 */
@Module({
  imports: [PrismaModule],
  providers: [CeilingWindowService, CeilingService, ScreeningService, ComplianceService],
  exports: [ComplianceService, CeilingService, ScreeningService, CeilingWindowService],
})
export class ComplianceModule {}
