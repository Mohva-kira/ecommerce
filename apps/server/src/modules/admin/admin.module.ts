import { Module } from '@nestjs/common';
import { PrismaModule, StorageModule } from '../../infrastructure';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth';
import { ComplianceModule } from '../compliance';
import { LedgerModule } from '../ledger';
import { PaymentOutModule } from '../payment-out';
import { TransactionEngineModule } from '../transaction-engine/transaction-engine.module';
import { AdminsController } from './admins/admins.controller';
import { AmlController } from './aml/aml.controller';
import { AmlService } from './aml/aml.service';
import { ApprovalsController } from './approvals/approvals.controller';
import { ApprovalsService } from './approvals/approvals.service';
import { AuditAdminController } from './audit/audit-admin.controller';
import { AdminAuthController } from './auth/admin-auth.controller';
import { AdminAuthService } from './auth/admin-auth.service';
import { KycReviewController } from './kyc/kyc-review.controller';
import { KycReviewService } from './kyc/kyc-review.service';
import { LedgerAdminController } from './ledger/ledger-admin.controller';
import { LedgerAdminService } from './ledger/ledger-admin.service';
import { OpsController } from './ops/ops.controller';
import { OpsService } from './ops/ops.service';
import { TransactionsAdminController } from './transactions/transactions-admin.controller';
import { TransactionsAdminService } from './transactions/transactions-admin.service';
import { TreasuryController } from './treasury/treasury.controller';
import { TreasuryService } from './treasury/treasury.service';

/**
 * The back-office API, mounted at `/admin/v1` by `RouterModule` in `AppModule`.
 *
 * A separate auth stack from the user API: its own signing key, its own audience, and a
 * role guard that DENIES by default. None of it is reachable with a user token, because
 * verification fails at the signature rather than at a role check someone could forget.
 */
@Module({
  imports: [
    PrismaModule,
    StorageModule,
    AuditModule,
    AuthModule,
    ComplianceModule,
    LedgerModule,
    PaymentOutModule,
    TransactionEngineModule,
  ],
  controllers: [
    AdminAuthController,
    KycReviewController,
    AmlController,
    TransactionsAdminController,
    LedgerAdminController,
    OpsController,
    TreasuryController,
    AuditAdminController,
    ApprovalsController,
    AdminsController,
  ],
  providers: [
    AdminAuthService,
    ApprovalsService,
    KycReviewService,
    AmlService,
    TransactionsAdminService,
    LedgerAdminService,
    OpsService,
    TreasuryService,
  ],
})
export class AdminModule {}
