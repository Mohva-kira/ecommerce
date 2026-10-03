import { Module } from '@nestjs/common';
import { PrismaModule, StorageModule } from '../../infrastructure';
import { PaymentOutModule } from '../payment-out';
import { HealthController } from './health.controller';

@Module({
  imports: [PrismaModule, StorageModule, PaymentOutModule],
  controllers: [HealthController],
})
export class HealthModule {}
