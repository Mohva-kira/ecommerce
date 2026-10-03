/**
 * Phone + OTP authentication, PIN management, and step-up nonces.
 *
 * Identity is the phone number validated by SMS code (architecture.md). There is no
 * password: a password for a remittance app is one more thing to phish and one more
 * reset flow to defend.
 *
 * OTP codes are stored as argon2id hashes. A 6-digit code has only a million values, so
 * a plain sha256 of it falls to a lookup table in seconds; the slow hash is what makes
 * a database leak not equal to a login.
 */
import { Inject, Injectable, Logger } from '@nestjs/common';
import { hash, verify } from '@node-rs/argon2';
import { randomBytes, randomInt } from 'node:crypto';
import {
  ERROR_CODE,
  KYC_TIER,
  toMinorUnits,
  type AuthSession,
  type CompleteTier1Request,
  type RequestOtpRequest,
  type RequestOtpResponse,
  type StepUpNonceResponse,
  type UserProfile,
  type VerifyOtpRequest,
} from '@corridor/shared';
import {
  NotFoundError,
  OtpError,
  RateLimitedError,
  newId,
} from '../../common';
import { PrismaService } from '../../infrastructure';
import { APP_CONFIG, type AppConfig } from '../../config';
import { CeilingService } from '../compliance';
import { OtpSender } from './otp-sender';
import { TokenService } from './token.service';
import type { User } from '@prisma/client';

const OTP_LENGTH = 6;
/** Per-phone cap on challenges, so SMS cannot be used to spam a victim or drain budget. */
const MAX_CHALLENGES_PER_HOUR = 5;
const RESEND_AFTER_SECONDS = 30;

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tokens: TokenService,
    private readonly sender: OtpSender,
    private readonly ceiling: CeilingService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async requestOtp(body: RequestOtpRequest): Promise<RequestOtpResponse> {
    const since = new Date(Date.now() - 60 * 60 * 1_000);
    const recent = await this.prisma.client.otpChallenge.count({
      where: { phoneE164: body.phoneE164, createdAt: { gte: since } },
    });
    if (recent >= MAX_CHALLENGES_PER_HOUR) {
      throw new RateLimitedError('too many verification codes requested', 15 * 60);
    }

    // Uniform random via the CSPRNG. Math.random is predictable and has no place in an
    // authentication code.
    const code = randomInt(0, 10 ** OTP_LENGTH).toString().padStart(OTP_LENGTH, '0');
    const expiresAt = new Date(Date.now() + this.config.auth.otpTtlSeconds * 1_000);

    const existing = await this.prisma.client.user.findUnique({
      where: { phoneE164: body.phoneE164 },
      select: { id: true },
    });

    const challenge = await this.prisma.client.otpChallenge.create({
      data: {
        id: newId(),
        userId: existing?.id ?? null,
        phoneE164: body.phoneE164,
        codeHash: await hash(code),
        deviceId: body.deviceId,
        maxAttempts: this.config.auth.otpMaxAttempts,
        expiresAt,
      },
    });

    await this.sender.send(body.phoneE164, code);

    return {
      challengeId: challenge.id,
      expiresAt: expiresAt.toISOString(),
      resendAfterSeconds: RESEND_AFTER_SECONDS,
      codeLength: OTP_LENGTH,
    };
  }

  async verifyOtp(body: VerifyOtpRequest): Promise<AuthSession> {
    const challenge = await this.prisma.client.otpChallenge.findUnique({
      where: { id: body.challengeId },
    });
    // The same error for "no such challenge" and "wrong device", so the endpoint cannot
    // be used to probe which challenge ids exist.
    if (!challenge || challenge.deviceId !== body.deviceId) {
      throw new OtpError(ERROR_CODE.OTP_INVALID, 'invalid verification code');
    }
    if (challenge.consumedAt !== null || challenge.expiresAt.getTime() <= Date.now()) {
      throw new OtpError(ERROR_CODE.OTP_EXPIRED, 'verification code expired');
    }
    if (challenge.attempts >= challenge.maxAttempts) {
      throw new OtpError(ERROR_CODE.OTP_MAX_ATTEMPTS, 'too many incorrect attempts');
    }

    const valid = await verify(challenge.codeHash, body.code);
    if (!valid) {
      await this.prisma.client.otpChallenge.update({
        where: { id: challenge.id },
        data: { attempts: { increment: 1 } },
      });
      throw new OtpError(ERROR_CODE.OTP_INVALID, 'invalid verification code');
    }

    // Single use, claimed with a conditional update so two concurrent verifications of
    // the same code cannot both mint a session.
    const claimed = await this.prisma.client.otpChallenge.updateMany({
      where: { id: challenge.id, consumedAt: null },
      data: { consumedAt: new Date() },
    });
    if (claimed.count !== 1) {
      throw new OtpError(ERROR_CODE.OTP_EXPIRED, 'verification code already used');
    }

    const existing = await this.prisma.client.user.findUnique({
      where: { phoneE164: challenge.phoneE164 },
    });
    const isNewUser = existing === null;
    const user =
      existing ??
      (await this.prisma.client.user.create({
        data: {
          id: newId(),
          phoneE164: challenge.phoneE164,
          // A verified phone is Tier 1's entry condition, but Tier 1 also needs the
          // identity fields collected by `completeTier1`. Until then the user stays at
          // TIER_0, whose ceiling is zero.
          kycTier: KYC_TIER.TIER_0,
        },
      }));

    await this.upsertDevice(user.id, body.deviceId);
    const issued = await this.tokens.issueForUser(user.id, body.deviceId, user.kycTier);

    return {
      tokens: {
        accessToken: issued.accessToken,
        refreshToken: issued.refreshToken,
        accessTokenExpiresAt: issued.accessTokenExpiresAt.toISOString(),
        refreshTokenExpiresAt: issued.refreshTokenExpiresAt.toISOString(),
        tokenType: 'Bearer',
      },
      user: await this.profileOf(user),
      isNewUser,
    };
  }

  async refresh(refreshToken: string, deviceId: string): Promise<AuthSession['tokens']> {
    const { tokens } = await this.tokens.rotateRefreshToken(refreshToken, deviceId);
    return {
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      accessTokenExpiresAt: tokens.accessTokenExpiresAt.toISOString(),
      refreshTokenExpiresAt: tokens.refreshTokenExpiresAt.toISOString(),
      tokenType: 'Bearer',
    };
  }

  async logout(refreshToken: string): Promise<void> {
    await this.tokens.revokeRefreshToken(refreshToken);
  }

  /**
   * Completes Tier 1: name, birth date, residence. This is what raises the ceiling from
   * zero to the BCEAO light-onboarding threshold, so it is the real gate to transacting.
   */
  async completeTier1(userId: string, body: CompleteTier1Request): Promise<UserProfile> {
    const user = await this.prisma.client.user.update({
      where: { id: userId },
      data: {
        firstName: body.firstName,
        lastName: body.lastName,
        dateOfBirth: new Date(`${body.dateOfBirth}T00:00:00.000Z`),
        countryOfResidence: body.countryOfResidence.toUpperCase(),
        ...(body.email ? { email: body.email } : {}),
        kycTier: KYC_TIER.TIER_1,
        kycStatus: 'APPROVED',
      },
    });
    return this.profileOf(user);
  }

  async setPin(userId: string, pin: string): Promise<void> {
    await this.prisma.client.user.update({
      where: { id: userId },
      data: { pinHash: await hash(pin), pinFailedAttempts: 0, pinLockedUntil: null },
    });
  }

  /**
   * Mints a single-use step-up nonce for one purpose and one device.
   *
   * The client fetches it, performs the local biometric check, and sends it back inside
   * the assertion. The server never sees the biometric: it sees proof that the holder of
   * this session asked for this specific operation moments ago.
   */
  async issueStepUpNonce(
    userId: string,
    deviceId: string,
    purpose: string,
  ): Promise<StepUpNonceResponse> {
    const nonce = randomBytes(24).toString('base64url');
    const expiresAt = new Date(Date.now() + this.config.auth.stepUpNonceTtlSeconds * 1_000);
    await this.prisma.client.stepUpNonce.create({
      data: { id: newId(), userId, nonce, deviceId, purpose, expiresAt },
    });
    return { nonce, expiresAt: expiresAt.toISOString() };
  }

  async profile(userId: string): Promise<UserProfile> {
    const user = await this.prisma.client.user.findUnique({ where: { id: userId } });
    if (!user) throw new NotFoundError('user', userId);
    return this.profileOf(user);
  }

  /** Builds the profile DTO, including the allowance gauge. */
  async profileOf(user: User): Promise<UserProfile> {
    const state = await this.ceiling.state(user.id, user.kycTier);
    return {
      id: user.id,
      phoneE164: user.phoneE164,
      email: user.email,
      firstName: user.firstName,
      lastName: user.lastName,
      dateOfBirth: user.dateOfBirth ? user.dateOfBirth.toISOString().slice(0, 10) : null,
      countryOfResidence: user.countryOfResidence,
      kycTier: user.kycTier,
      kycStatus: user.kycStatus,
      status: user.status,
      hasPinSet: user.pinHash !== null,
      ceilingLimitXofUnits: toMinorUnits(state.limitXofUnits),
      ceilingUsedXofUnits: toMinorUnits(state.usedXofUnits),
      ceilingRemainingXofUnits: toMinorUnits(state.remainingXofUnits),
      ceilingWindowStart: state.window.start.toISOString(),
      ceilingWindowEnd: state.window.end.toISOString(),
      createdAt: user.createdAt.toISOString(),
    };
  }

  private async upsertDevice(userId: string, deviceId: string): Promise<void> {
    await this.prisma.client.userDevice.upsert({
      where: { userId_deviceId: { userId, deviceId } },
      create: { id: newId(), userId, deviceId },
      update: { lastSeenAt: new Date(), revokedAt: null },
    });
  }
}
