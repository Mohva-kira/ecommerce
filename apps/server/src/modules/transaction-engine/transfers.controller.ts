import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  Post,
  Query,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import {
  createTransferRequestSchema,
  listTransfersQuerySchema,
  type CreateTransferRequest,
  type CreateTransferResponse,
  type ListTransfersQuery,
  type Transfer,
  type TransferReceipt,
} from '@corridor/shared';
import {
  CurrentUser,
  Idempotent,
  IdempotencyGuard,
  IdempotencyInterceptor,
  zod,
  type AuthenticatedUser,
} from '../../common';
import { StepUpService } from '../auth';
import { TransfersService } from './transfers.service';

@Controller('transfers')
export class TransfersController {
  constructor(
    private readonly transfers: TransfersService,
    private readonly stepUp: StepUpService,
  ) {}

  /**
   * Initiates a transfer.
   *
   * Order of enforcement, and why it is not the obvious one:
   *   1. JwtAuthGuard (global)       - who is asking
   *   2. IdempotencyGuard            - header present, UUIDv7, request hash
   *   3. IdempotencyInterceptor      - replay? serve the stored response and stop
   *   4. step-up, HERE in the handler - only a genuine first execution gets this far
   *
   * Step-up sits after the interceptor on purpose. A guard would run before it, so a
   * network replay (whose nonce the original request already consumed) would be refused
   * as STEP_UP_INVALID instead of receiving the transfer it already made.
   */
  @Post()
  @HttpCode(201)
  @Idempotent({ scope: 'transfer:create' })
  @UseGuards(IdempotencyGuard)
  @UseInterceptors(IdempotencyInterceptor)
  async create(
    @CurrentUser() user: AuthenticatedUser,
    @Headers('idempotency-key') idempotencyKey: string,
    @Body(zod(createTransferRequestSchema)) body: CreateTransferRequest,
  ): Promise<CreateTransferResponse> {
    await this.stepUp.verify(user, body.stepUp, 'transfer:create');
    return this.transfers.create(user.id, body, idempotencyKey);
  }

  @Get()
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query(zod(listTransfersQuerySchema)) query: ListTransfersQuery,
  ): Promise<{ items: Transfer[]; nextCursor: string | null; hasMore: boolean }> {
    return this.transfers.list(user.id, {
      ...(query.cursor ? { cursor: query.cursor } : {}),
      limit: query.limit,
      ...(query.status ? { status: query.status } : {}),
    });
  }

  /**
   * Polled by the client while a transfer is in flight. This is also how a concurrent
   * duplicate request recovers: it gets IDEMPOTENT_REQUEST_IN_PROGRESS and polls here
   * rather than being held open through a 3DS flow.
   */
  @Get(':id')
  findOne(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string): Promise<Transfer> {
    return this.transfers.findOne(user.id, id);
  }

  @Get(':id/receipt')
  receipt(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
  ): Promise<TransferReceipt> {
    return this.transfers.receipt(user.id, id);
  }
}
