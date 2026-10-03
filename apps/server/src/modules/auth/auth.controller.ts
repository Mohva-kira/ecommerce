import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import {
  completeTier1RequestSchema,
  refreshTokenRequestSchema,
  requestOtpRequestSchema,
  setPinRequestSchema,
  verifyOtpRequestSchema,
  type AuthSession,
  type CompleteTier1Request,
  type RefreshTokenRequest,
  type RequestOtpRequest,
  type RequestOtpResponse,
  type SetPinRequest,
  type StepUpNonceResponse,
  type UserProfile,
  type VerifyOtpRequest,
} from '@corridor/shared';
import { CurrentUser, Public, zod, type AuthenticatedUser } from '../../common';
import { AuthService } from './auth.service';

/**
 * Controllers only translate HTTP to a service call and back (Controller -> Service ->
 * Repository). No business rule lives here.
 */
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public()
  @Post('otp/request')
  @HttpCode(200)
  requestOtp(@Body(zod(requestOtpRequestSchema)) body: RequestOtpRequest): Promise<RequestOtpResponse> {
    return this.auth.requestOtp(body);
  }

  @Public()
  @Post('otp/verify')
  @HttpCode(200)
  verifyOtp(@Body(zod(verifyOtpRequestSchema)) body: VerifyOtpRequest): Promise<AuthSession> {
    return this.auth.verifyOtp(body);
  }

  @Public()
  @Post('refresh')
  @HttpCode(200)
  refresh(
    @Body(zod(refreshTokenRequestSchema)) body: RefreshTokenRequest,
  ): Promise<AuthSession['tokens']> {
    return this.auth.refresh(body.refreshToken, body.deviceId);
  }

  @Public()
  @Post('logout')
  @HttpCode(204)
  async logout(@Body(zod(refreshTokenRequestSchema)) body: RefreshTokenRequest): Promise<void> {
    await this.auth.logout(body.refreshToken);
  }

  @Get('me')
  me(@CurrentUser() user: AuthenticatedUser): Promise<UserProfile> {
    return this.auth.profile(user.id);
  }

  @Post('tier1')
  @HttpCode(200)
  completeTier1(
    @CurrentUser() user: AuthenticatedUser,
    @Body(zod(completeTier1RequestSchema)) body: CompleteTier1Request,
  ): Promise<UserProfile> {
    return this.auth.completeTier1(user.id, body);
  }

  @Post('pin')
  @HttpCode(204)
  async setPin(
    @CurrentUser() user: AuthenticatedUser,
    @Body(zod(setPinRequestSchema)) body: SetPinRequest,
  ): Promise<void> {
    await this.auth.setPin(user.id, body.pin);
  }

  /** The client mints a nonce, does the local biometric check, then sends it back. */
  @Post('step-up/nonce')
  @HttpCode(200)
  stepUpNonce(@CurrentUser() user: AuthenticatedUser): Promise<StepUpNonceResponse> {
    return this.auth.issueStepUpNonce(user.id, user.deviceId, 'transfer:create');
  }
}
