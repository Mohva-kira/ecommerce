import { Module } from '@nestjs/common';
import { PrismaModule } from '../../infrastructure';
import { PaymentInModule } from '../payment-in';
import { StubConfirmController } from './stub-confirm.controller';

@Module({
  imports: [PrismaModule, PaymentInModule],
  controllers: [StubConfirmController],
})
export class DevModule {}
