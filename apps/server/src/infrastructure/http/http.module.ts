import { Global, Module } from '@nestjs/common';
import { APP_CONFIG, type AppConfig } from '../../config';
import { ProviderHttpClient } from './provider-http-client';

/**
 * One shared client instance, so the circuit breaker state is shared across every
 * adapter call. A per-adapter instance would reset the breaker on each injection and
 * never trip.
 */
@Global()
@Module({
  providers: [
    {
      provide: ProviderHttpClient,
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig) =>
        new ProviderHttpClient({
          defaultTimeoutMs: config.providers.httpTimeoutMs,
          retryBudget: config.providers.retryBudget,
          circuitFailureThreshold: config.providers.circuitFailureThreshold,
          circuitResetMs: config.providers.circuitResetMs,
        }),
    },
  ],
  exports: [ProviderHttpClient],
})
export class ProviderHttpModule {}
