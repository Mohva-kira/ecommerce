import { Body, Controller, Get, HttpCode, Param, Post, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import type {
  KycApproveRequest,
  KycDecisionResult,
  KycDocumentViewUrl,
  KycRejectRequest,
  KycReviewDetail,
  KycReviewListItem,
  KycReviewQuery,
  KycTierChangeRequest,
  Paginated,
} from '@corridor/shared';
import { CurrentAdmin, Roles, zod, type AuthenticatedAdmin } from '../../../common';
import {
  kycApproveSchema,
  kycRejectSchema,
  kycReviewQuerySchema,
  kycTierChangeSchema,
} from '../admin.schemas';
import { KycReviewService } from './kyc-review.service';

@Controller('kyc')
export class KycReviewController {
  constructor(private readonly kyc: KycReviewService) {}

  @Get('reviews')
  @Roles('COMPLIANCE_ANALYST', 'COMPLIANCE_OFFICER', 'READ_ONLY_AUDITOR')
  list(@Query(zod(kycReviewQuerySchema)) query: KycReviewQuery): Promise<Paginated<KycReviewListItem>> {
    return this.kyc.list(query);
  }

  @Get('reviews/:userId')
  @Roles('COMPLIANCE_ANALYST', 'COMPLIANCE_OFFICER', 'READ_ONLY_AUDITOR')
  detail(@Param('userId') userId: string): Promise<KycReviewDetail> {
    return this.kyc.detail(userId);
  }

  /** POST, not GET: it has a side effect (an audit row), and must never be cached or prefetched. */
  @Post('documents/:documentId/view-url')
  @HttpCode(200)
  @Roles('COMPLIANCE_ANALYST', 'COMPLIANCE_OFFICER')
  viewUrl(
    @Param('documentId') documentId: string,
    @CurrentAdmin() admin: AuthenticatedAdmin,
    @Req() req: Request,
  ): Promise<KycDocumentViewUrl> {
    return this.kyc.viewUrl(documentId, admin, req.ip ?? null);
  }

  @Post('reviews/:userId/approve')
  @HttpCode(200)
  @Roles('COMPLIANCE_ANALYST', 'COMPLIANCE_OFFICER')
  approve(
    @Param('userId') userId: string,
    @Body(zod(kycApproveSchema)) body: KycApproveRequest,
    @CurrentAdmin() admin: AuthenticatedAdmin,
  ): Promise<KycDecisionResult> {
    return this.kyc.approve(userId, body, admin);
  }

  @Post('reviews/:userId/reject')
  @HttpCode(200)
  @Roles('COMPLIANCE_ANALYST', 'COMPLIANCE_OFFICER')
  reject(
    @Param('userId') userId: string,
    @Body(zod(kycRejectSchema)) body: KycRejectRequest,
    @CurrentAdmin() admin: AuthenticatedAdmin,
  ): Promise<KycDecisionResult> {
    return this.kyc.reject(userId, body, admin);
  }

  /** Officers only: it moves a regulatory ceiling without a document review. */
  @Post('reviews/:userId/tier')
  @HttpCode(200)
  @Roles('COMPLIANCE_OFFICER')
  changeTier(
    @Param('userId') userId: string,
    @Body(zod(kycTierChangeSchema)) body: KycTierChangeRequest,
    @CurrentAdmin() admin: AuthenticatedAdmin,
  ): Promise<KycDecisionResult> {
    return this.kyc.changeTier(userId, body, admin);
  }
}
