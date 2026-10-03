import { Module } from '@nestjs/common';
import { APP_CONFIG, ConfigModule, type AppConfig } from '../../config';
import { ProviderHttpModule } from '../../infrastructure';
import { StripePayInAdapter } from './adapters/stripe-pay-in.adapter';
import { StubPayInAdapter } from './adapters/stub-pay-in.adapter';
import { PAY_IN_PROVIDER, type PayInProvider } from './ports/pay-in.port';

/**
 * Pay-in. The concrete adapter is chosen by config at wiring time, so no service
 * downstream contains a branch on which provider is active - and an end-to-end test
 * runs the real engine against the stub with zero production code changed.
 */
@Module({
  imports: [ConfigModule, ProviderHttpModule],
  providers: [
    StubPayInAdapter,
    StripePayInAdapter,
    {
      provide: PAY_IN_PROVIDER,
      useFactory: (
        config: AppConfig,
        stub: StubPayInAdapter,
        stripe: StripePayInAdapter,
      ): PayInProvider => (config.providers.payIn === 'STUB' ? stub : stripe),
      inject: [APP_CONFIG, StubPayInAdapter, StripePayInAdapter],
    },
  ],
  exports: [PAY_IN_PROVIDER, StubPayInAdapter],
})
export class PaymentInModule {}
