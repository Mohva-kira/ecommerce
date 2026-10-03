import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import type {
  ApprovalDecisionRequest,
  ApprovalDecisionResult,
  ApprovalListItem,
  ApprovalQuery,
  Paginated,
} from '@corridor/shared';
import { CurrentAdmin, Roles, zod, type AuthenticatedAdmin } from '../../../common';
import { approvalDecisionSchema, approvalQuerySchema } from '../admin.schemas';
import { ApprovalsService } from './approvals.service';

@Controller('approvals')
export class ApprovalsController {
  constructor(private readonly approvals: ApprovalsService) {}

  @Get()
  @Roles('COMPLIANCE_OFFICER', 'TREASURY_OPS', 'READ_ONLY_AUDITOR')
  list(
    @Query(zod(approvalQuerySchema)) query: ApprovalQuery,
    @CurrentAdmin() admin: AuthenticatedAdmin,
  ): Promise<Paginated<ApprovalListItem>> {
    return this.approvals.list(query, admin);
  }

  /** Approving EXECUTES the action. The service refuses the requester and any role that lacks authority. */
  @Post(':id/approve')
  @HttpCode(200)
  @Roles('COMPLIANCE_OFFICER', 'TREASURY_OPS')
  approve(
    @Param('id') id: string,
    @Body(zod(approvalDecisionSchema)) body: ApprovalDecisionRequest,
    @CurrentAdmin() admin: AuthenticatedAdmin,
  ): Promise<ApprovalDecisionResult> {
    return this.approvals.approve(id, admin, body.note);
  }

  @Post(':id/reject')
  @HttpCode(200)
  @Roles('COMPLIANCE_OFFICER', 'TREASURY_OPS')
  reject(
    @Param('id') id: string,
    @Body(zod(approvalDecisionSchema)) body: ApprovalDecisionRequest,
    @CurrentAdmin() admin: AuthenticatedAdmin,
  ): Promise<ApprovalDecisionResult> {
    return this.approvals.reject(id, admin, body.note);
  }
}
