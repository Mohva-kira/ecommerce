import { Body, Controller, Get, Headers, HttpCode, Param, Post, Query } from '@nestjs/common';
import type {
  FxBridgeView,
  LedgerAccountBalance,
  LedgerAdjustmentRequest,
  LedgerAdjustmentResult,
  LedgerEntryQuery,
  LedgerEntryRow,
  Paginated,
  TrialBalancePerCurrency,
} from '@corridor/shared';
import { LEDGER_ACCOUNT_CODE } from '@corridor/shared';
import { CurrentAdmin, Roles, ValidationError, zod, type AuthenticatedAdmin } from '../../../common';
import { ledgerAdjustmentSchema, ledgerEntryQuerySchema } from '../admin.schemas';
import { LedgerAdminService } from './ledger-admin.service';

const READERS = ['READ_ONLY_AUDITOR', 'TREASURY_OPS', 'COMPLIANCE_OFFICER'] as const;

@Controller('ledger')
export class LedgerAdminController {
  constructor(private readonly ledger: LedgerAdminService) {}

  @Get('accounts')
  @Roles(...READERS)
  accounts(): Promise<readonly LedgerAccountBalance[]> {
    return this.ledger.accounts();
  }

  @Get('accounts/:accountCode/entries')
  @Roles(...READERS)
  entries(
    @Param('accountCode') accountCode: string,
    @Query(zod(ledgerEntryQuerySchema)) query: LedgerEntryQuery,
  ): Promise<Paginated<LedgerEntryRow>> {
    // Validated against the chart of accounts rather than interpolated: the code reaches a
    // SQL parameter, and an unknown one should be a 422, not an empty page.
    if (!Object.values(LEDGER_ACCOUNT_CODE).includes(accountCode as never)) {
      throw new ValidationError('unknown account code', { accountCode: ['not in the chart of accounts'] });
    }
    return this.ledger.entries(accountCode as never, query);
  }

  @Get('trial-balance')
  @Roles(...READERS)
  trialBalance(): Promise<readonly TrialBalancePerCurrency[]> {
    return this.ledger.trialBalance();
  }

  @Get('fx-bridge')
  @Roles(...READERS)
  fxBridge(): Promise<FxBridgeView> {
    return this.ledger.fxBridge();
  }

  /** Requests an adjustment; a second administrator must approve before anything posts. */
  @Post('adjustments')
  @HttpCode(202)
  @Roles('TREASURY_OPS')
  adjust(
    @Headers('idempotency-key') headerKey: string | undefined,
    @Body(zod(ledgerAdjustmentSchema)) body: LedgerAdjustmentRequest,
    @CurrentAdmin() admin: AuthenticatedAdmin,
  ): Promise<LedgerAdjustmentResult> {
    if (headerKey === undefined || headerKey !== body.idempotencyKey) {
      throw new ValidationError('the Idempotency-Key header must match the request body', {
        idempotencyKey: ['header and body disagree'],
      });
    }
    return this.ledger.requestAdjustment(body, admin);
  }
}
