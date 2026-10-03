import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import type {
  DlqBulkReplayRequest,
  DlqBulkReplayResult,
  DlqDiscardRequest,
  DlqDiscardResult,
  DlqJobDetail,
  DlqJobListItem,
  DlqJobQuery,
  DlqReplayResult,
  Paginated,
  QueueStateResult,
  QueueStats,
} from '@corridor/shared';
import { CurrentAdmin, Roles, zod, type AuthenticatedAdmin } from '../../../common';
import { dlqBulkReplaySchema, dlqDiscardSchema, dlqQuerySchema } from '../admin.schemas';
import { OpsService } from './ops.service';

const OPS = ['TREASURY_OPS'] as const;

@Controller('ops/queues')
export class OpsController {
  constructor(private readonly ops: OpsService) {}

  @Get()
  @Roles(...OPS, 'READ_ONLY_AUDITOR', 'COMPLIANCE_OFFICER')
  queues(): Promise<readonly QueueStats[]> {
    return this.ops.stats();
  }

  @Get(':queueName/failed')
  @Roles(...OPS, 'READ_ONLY_AUDITOR', 'COMPLIANCE_OFFICER')
  failed(
    @Param('queueName') queueName: string,
    @Query(zod(dlqQuerySchema)) query: DlqJobQuery,
  ): Promise<Paginated<DlqJobListItem>> {
    return this.ops.failedJobs(queueName, query);
  }

  /** Declared BEFORE `:jobId` routes: `failed/replay` would otherwise match `:jobId`. */
  @Post(':queueName/failed/replay')
  @HttpCode(200)
  @Roles(...OPS)
  bulkReplay(
    @Param('queueName') queueName: string,
    @Body(zod(dlqBulkReplaySchema)) body: DlqBulkReplayRequest,
    @CurrentAdmin() admin: AuthenticatedAdmin,
  ): Promise<DlqBulkReplayResult> {
    return this.ops.bulkReplay(queueName, body.jobIds, admin);
  }

  @Get(':queueName/failed/:jobId')
  @Roles(...OPS, 'READ_ONLY_AUDITOR', 'COMPLIANCE_OFFICER')
  failedJob(
    @Param('queueName') queueName: string,
    @Param('jobId') jobId: string,
  ): Promise<DlqJobDetail> {
    return this.ops.failedJob(queueName, jobId);
  }

  @Post(':queueName/failed/:jobId/replay')
  @HttpCode(200)
  @Roles(...OPS)
  replay(
    @Param('queueName') queueName: string,
    @Param('jobId') jobId: string,
    @CurrentAdmin() admin: AuthenticatedAdmin,
  ): Promise<DlqReplayResult> {
    return this.ops.replay(queueName, jobId, admin);
  }

  @Post(':queueName/failed/:jobId/discard')
  @HttpCode(200)
  @Roles(...OPS)
  discard(
    @Param('queueName') queueName: string,
    @Param('jobId') jobId: string,
    @Body(zod(dlqDiscardSchema)) body: DlqDiscardRequest,
    @CurrentAdmin() admin: AuthenticatedAdmin,
  ): Promise<DlqDiscardResult> {
    return this.ops.discard(queueName, jobId, body.reason, admin);
  }

  @Post(':queueName/pause')
  @HttpCode(200)
  @Roles(...OPS)
  pause(
    @Param('queueName') queueName: string,
    @CurrentAdmin() admin: AuthenticatedAdmin,
  ): Promise<QueueStateResult> {
    return this.ops.setPaused(queueName, true, admin);
  }

  @Post(':queueName/resume')
  @HttpCode(200)
  @Roles(...OPS)
  resume(
    @Param('queueName') queueName: string,
    @CurrentAdmin() admin: AuthenticatedAdmin,
  ): Promise<QueueStateResult> {
    return this.ops.setPaused(queueName, false, admin);
  }
}
