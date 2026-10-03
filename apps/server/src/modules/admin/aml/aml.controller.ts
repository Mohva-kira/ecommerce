import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import type {
  AmlAlertDetail,
  AmlAlertListItem,
  AmlAlertQuery,
  AmlDecisionRequest,
  AmlDecisionResult,
  Paginated,
  UserBlockRequest,
  UserBlockResult,
} from '@corridor/shared';
import { CurrentAdmin, Roles, zod, type AuthenticatedAdmin } from '../../../common';
import { amlDecisionSchema, amlQuerySchema, userBlockSchema } from '../admin.schemas';
import { AmlService } from './aml.service';

@Controller()
export class AmlController {
  constructor(private readonly aml: AmlService) {}

  @Get('aml/alerts')
  @Roles('COMPLIANCE_ANALYST', 'COMPLIANCE_OFFICER', 'READ_ONLY_AUDITOR')
  list(@Query(zod(amlQuerySchema)) query: AmlAlertQuery): Promise<Paginated<AmlAlertListItem>> {
    return this.aml.list(query);
  }

  @Get('aml/alerts/:alertId')
  @Roles('COMPLIANCE_ANALYST', 'COMPLIANCE_OFFICER', 'READ_ONLY_AUDITOR')
  detail(@Param('alertId') alertId: string): Promise<AmlAlertDetail> {
    return this.aml.detail(alertId);
  }

  @Post('aml/alerts/:alertId/decision')
  @HttpCode(200)
  @Roles('COMPLIANCE_ANALYST', 'COMPLIANCE_OFFICER')
  decide(
    @Param('alertId') alertId: string,
    @Body(zod(amlDecisionSchema)) body: AmlDecisionRequest,
    @CurrentAdmin() admin: AuthenticatedAdmin,
  ): Promise<AmlDecisionResult> {
    return this.aml.decide(alertId, body, admin);
  }

  @Post('users/:userId/block')
  @HttpCode(200)
  @Roles('COMPLIANCE_ANALYST', 'COMPLIANCE_OFFICER')
  block(
    @Param('userId') userId: string,
    @Body(zod(userBlockSchema)) body: UserBlockRequest,
    @CurrentAdmin() admin: AuthenticatedAdmin,
  ): Promise<UserBlockResult> {
    return this.aml.blockUser(userId, body, admin);
  }
}
