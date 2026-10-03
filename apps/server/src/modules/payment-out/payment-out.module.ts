import { Module } from '@nestjs/common';
import { ConfigModule } from '../../config';
import { ProviderHttpModule } from '../../infrastructure';
import { OrangeMoneyAdapter } from './adapters/orange-money.adapter';
import { StubPayOutAdapter } from './adapters/stub-pay-out.adapter';
import { PAY_OUT_PROVIDERS, type PayOutProvider } from './ports/pay-out.port';
import { PayOutRouter } from './router/pay-out.router';

/**
 * Pay-out. Every adapter is registered; the router picks one per corridor. Registering
 * all of them rather than one keeps the "direct vs aggregator" question (open in
 * progress-tracker.md) a configuration decision.
 */
@Module({
  imports: [ConfigModule, ProviderHttpModule],
  providers: [
    StubPayOutAdapter,
    OrangeMoneyAdapter,
    {
      provide: PAY_OUT_PROVIDERS,
      useFactory: (
        stub: StubPayOutAdapter,
        orange: OrangeMoneyAdapter,
      ): readonly PayOutProvider[] => [stub, orange],
      inject: [StubPayOutAdapter, OrangeMoneyAdapter],
    },
    PayOutRouter,
  ],
  exports: [PayOutRouter, PAY_OUT_PROVIDERS, StubPayOutAdapter],
})
export class PaymentOutModule {}
