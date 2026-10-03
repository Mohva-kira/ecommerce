import { Body, Controller, Get, Headers, HttpCode, Param, Post, Query } from '@nestjs/common';
import type {
  AdminTransactionDetail,
  AdminTransactionListItem,
  Paginated,
  ReconciliationResolveRequest,
  ReconciliationResolveResult,
  RefundRequest,
  RefundResult,
  TransactionSearchQuery,
  TransactionTimeline,
} from '@corridor/shared';
import { CurrentAdmin, Roles, ValidationError, zod, type AuthenticatedAdmin } from '../../../common';
import { refundSchema, resolveSchema, transactionSearchSchema } from '../admin.schemas';
import { TransactionsAdminService } from './transactions-admin.service';

@Controller('transactions')
export class TransactionsAdminController {
  constructor(private readonly transactions: TransactionsAdminService) {}

  @Get()
  @Roles('SUPPORT_AGENT', 'COMPLIANCE_ANALYST', 'COMPLIANCE_OFFICER', 'TREASURY_OPS', 'READ_ONLY_AUDITOR')
  search(
    @Query(zod(transactionSearchSchema)) query: TransactionSearchQuery,
  ): Promise<Paginated<AdminTransactionListItem>> {
    return this.transactions.search(query);
  }

  @Get(':txId')
  @Roles('SUPPORT_AGENT', 'COMPLIANCE_ANALYST', 'COMPLIANCE_OFFICER', 'TREASURY_OPS', 'READ_ONLY_AUDITOR')
  detail(@Param('txId') txId: string): Promise<AdminTransactionDetail> {
    return this.transactions.detail(txId);
  }

  @Get(':txId/timeline')
  @Roles('SUPPORT_AGENT', 'COMPLIANCE_ANALYST', 'COMPLIANCE_OFFICER', 'TREASURY_OPS', 'READ_ONLY_AUDITOR')
  timeline(@Param('txId') txId: string): Promise<TransactionTimeline> {
    return this.transactions.timeline(txId);
  }

  @Post(':txId/resolve')
  @HttpCode(200)
  @Roles('COMPLIANCE_OFFICER', 'TREASURY_OPS')
  resolve(
    @Param('txId') txId: string,
    @Body(zod(resolveSchema)) body: ReconciliationResolveRequest,
    @CurrentAdmin() admin: AuthenticatedAdmin,
  ): Promise<ReconciliationResolveResult> {
    return this.transactions.resolve(txId, body, admin);
  }

  /**
   * Requests a refund; a second administrator must approve it before anything moves.
   *
   * The Idempotency-Key header must agree with the one in the body, so a proxy or a
   * client bug that sends different values cannot make a replay look like a new request.
   */
  @Post(':txId/refund')
  @HttpCode(202)
  @Roles('COMPLIANCE_OFFICER', 'TREASURY_OPS')
  refund(
    @Param('txId') txId: string,
    @Headers('idempotency-key') headerKey: string | undefined,
    @Body(zod(refundSchema)) body: RefundRequest,
    @CurrentAdmin() admin: AuthenticatedAdmin,
  ): Promise<RefundResult> {
    if (headerKey === undefined || headerKey !== body.idempotencyKey) {
      throw new ValidationError('the Idempotency-Key header must match the request body', {
        idempotencyKey: ['header and body disagree'],
      });
    }
    return this.transactions.requestRefund(txId, body, admin);
  }
}
