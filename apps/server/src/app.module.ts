import { MiddlewareConsumer, Module, type NestModule } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR, RouterModule } from '@nestjs/core';
import {
  AdminJwtGuard,
  AllExceptionsFilter,
  AuditLogInterceptor,
  CommonModule,
  JwtAuthGuard,
  RequestIdMiddleware,
  ResponseEnvelopeInterceptor,
  RolesGuard,
} from './common';
import { ConfigModule } from './config';
import { PrismaModule, ProviderHttpModule, QueueModule, RedisModule, StorageModule } from './infrastructure';
import { AdminModule } from './modules/admin/admin.module';
import { AuditModule } from './modules/audit/audit.module';
import { AuthModule } from './modules/auth';
import { BeneficiariesModule } from './modules/beneficiaries/beneficiaries.module';
import { DevModule } from './modules/dev/dev.module';
import { HealthModule } from './modules/health/health.module';
import { KycModule } from './modules/kyc/kyc.module';
import { QuotesModule } from './modules/quotes';
import { TransactionEngineModule } from './modules/transaction-engine/transaction-engine.module';
import { WebhooksModule } from './modules/webhooks/webhooks.module';

/**
 * The HTTP application.
 *
 * Deliberately does NOT import `WorkersModule`: queue consumers run in their own process
 * (`main.worker.ts`) so API latency is isolated from job throughput.
 *
 * Routing is split by prefix with `RouterModule` rather than one global prefix, because
 * the user API (`/v1`) and the admin API (`/admin/v1`) are different products with
 * different auth stacks, and a shared prefix would blur that boundary.
 */
@Module({
  imports: [
    ConfigModule,
    PrismaModule,
    RedisModule,
    QueueModule,
    StorageModule,
    ProviderHttpModule,
    CommonModule,
    AuditModule,
    AuthModule,
    QuotesModule,
    BeneficiariesModule,
    KycModule,
    TransactionEngineModule,
    WebhooksModule,
    DevModule,
    HealthModule,
    AdminModule,
    RouterModule.register([
      {
        path: 'v1',
        children: [
          AuthModule,
          QuotesModule,
          BeneficiariesModule,
          KycModule,
          TransactionEngineModule,
          WebhooksModule,
          DevModule,
        ],
      },
      { path: 'admin/v1', module: AdminModule },
    ]),
  ],
  providers: [
    // Order is the order of enforcement: user auth, admin auth, then role check. Each
    // guard recognises its own path family and passes the other's through, so a request
    // is held to exactly one stack.
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: AdminJwtGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    { provide: APP_INTERCEPTOR, useClass: ResponseEnvelopeInterceptor },
    { provide: APP_INTERCEPTOR, useClass: AuditLogInterceptor },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(RequestIdMiddleware).forRoutes('*');
  }
}
