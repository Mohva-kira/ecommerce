import { Global, Module } from '@nestjs/common';
import { PrismaModule } from '../../infrastructure';
import { TokenVerifier } from '../../common';
import { ComplianceModule } from '../compliance';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { LogOtpSender, OtpSender } from './otp-sender';
import { StepUpService } from './step-up.service';
import { TokenService } from './token.service';

/**
 * Global because the guards in `common` resolve `TokenVerifier` and cannot import this
 * module without a cycle. Binding the abstract token to `TokenService` here is what lets
 * `common` stay ignorant of the feature layer.
 */
@Global()
@Module({
  imports: [PrismaModule, ComplianceModule],
  controllers: [AuthController],
  providers: [
    AuthService,
    StepUpService,
    TokenService,
    LogOtpSender,
    { provide: OtpSender, useExisting: LogOtpSender },
    { provide: TokenVerifier, useExisting: TokenService },
  ],
  exports: [AuthService, StepUpService, TokenService, TokenVerifier, OtpSender, LogOtpSender],
})
export class AuthModule {}
