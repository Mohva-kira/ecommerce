/**
 * Development-only: completes a stub 3D Secure challenge.
 *
 * A real 3DS challenge happens in a bank-hosted page and finishes with a provider
 * webhook. The stub has no such page, so this endpoint plays the cardholder's
 * confirmation and then routes through the SAME queue path a real authorization takes.
 * That matters: the test exercises the genuine entry into the payout phase rather than a
 * shortcut that bypasses it.
 *
 * It exists only while the pay-in provider is STUB. Against a real provider it answers
 * 404, so it can never be used to mark a real payment as authorized.
 */
import { Body, Controller, HttpCode, Inject, Post } from '@nestjs/common';
import { z } from 'zod';
import { NotFoundError, CurrentUser, zod, type AuthenticatedUser } from '../../common';
import { APP_CONFIG, type AppConfig } from '../../config';
import { PrismaService, QueueService } from '../../infrastructure';
import { StubPayInAdapter } from '../payment-in';

const confirmSchema = z.object({ confirmToken: z.string().min(1) }).strict();

@Controller('dev/stub')
export class StubConfirmController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly queues: QueueService,
    private readonly payIn: StubPayInAdapter,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  @Post('confirm')
  @HttpCode(204)
  async confirm(
    @CurrentUser() user: AuthenticatedUser,
    @Body(zod(confirmSchema)) body: z.infer<typeof confirmSchema>,
  ): Promise<void> {
    // The same error as a missing route: do not reveal that a dev endpoint exists.
    if (this.config.providers.payIn !== 'STUB' || this.config.isProduction) {
      throw new NotFoundError('route');
    }

    // The intent must belong to a transaction of THIS user, otherwise one user could
    // authorize another's transfer.
    const transaction = await this.prisma.client.transaction.findFirst({
      where: { payInIntentRef: body.confirmToken, senderId: user.id },
      select: { id: true },
    });
    if (!transaction) throw new NotFoundError('transfer');

    if (!(await this.payIn.confirmAction(body.confirmToken))) {
      throw new NotFoundError('pending challenge');
    }
    await this.queues.enqueueSynchronousAuthorization(transaction.id, body.confirmToken);
  }
}
