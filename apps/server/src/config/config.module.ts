import { Global, Module } from '@nestjs/common';
import { APP_CONFIG, buildAppConfig, type AppConfig } from './app-config';

/**
 * Global so every module can inject `APP_CONFIG` without re-importing. Built
 * once, at bootstrap: the validation happens before a single route is mounted.
 */
@Global()
@Module({
  providers: [{ provide: APP_CONFIG, useFactory: (): AppConfig => buildAppConfig() }],
  exports: [APP_CONFIG],
})
export class ConfigModule {}
