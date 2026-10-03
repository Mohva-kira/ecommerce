import { Body, Controller, Get, Headers, HttpCode, Post, Query } from '@nestjs/common';
import type {
  FloatHistoryPoint,
  FloatHistoryQuery,
  FloatStatus,
  FloatTopUpRequest,
  FloatTopUpResult,
  TreasuryAlert,
} from '@corridor/shared';
import { CurrentAdmin, Roles, ValidationError, zod, type AuthenticatedAdmin } from '../../../common';
import { floatHistoryQuerySchema, floatTopUpSchema } from '../admin.schemas';
import { TreasuryService } from './treasury.service';

const READERS = ['TREASURY_OPS', 'READ_ONLY_AUDITOR', 'COMPLIANCE_OFFICER'] as const;

@Controller('treasury')
export class TreasuryController {
  constructor(private readonly treasury: TreasuryService) {}

  @Get('float')
  @Roles(...READERS)
  float(): Promise<FloatStatus> {
    return this.treasury.floatStatus();
  }

  @Get('float/history')
  @Roles(...READERS)
  history(@Query(zod(floatHistoryQuerySchema)) query: FloatHistoryQuery): Promise<readonly FloatHistoryPoint[]> {
    return this.treasury.history(query);
  }

  @Post('float/topups')
  @HttpCode(201)
  @Roles('TREASURY_OPS')
  topUp(
    @Headers('idempotency-key') headerKey: string | undefined,
    @Body(zod(floatTopUpSchema)) body: FloatTopUpRequest,
    @CurrentAdmin() admin: AuthenticatedAdmin,
  ): Promise<FloatTopUpResult> {
    if (headerKey === undefined || headerKey !== body.idempotencyKey) {
      throw new ValidationError('the Idempotency-Key header must match the request body', {
        idempotencyKey: ['header and body disagree'],
      });
    }
    return this.treasury.recordTopUp(body, admin);
  }

  @Get('alerts')
  @Roles(...READERS)
  alerts(): Promise<readonly TreasuryAlert[]> {
    return this.treasury.alerts();
  }
}
