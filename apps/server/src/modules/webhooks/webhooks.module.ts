import { Module } from '@nestjs/common';
import { PrismaModule } from '../../infrastructure';
import { PaymentInModule } from '../payment-in';
import { PaymentOutModule } from '../payment-out';
import { WebhooksController } from './webhooks.controller';

@Module({
  imports: [PrismaModule, PaymentInModule, PaymentOutModule],
  controllers: [WebhooksController],
})
export class WebhooksModule {}
