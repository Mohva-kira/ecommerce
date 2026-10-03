/**
 * Step-up verification for financial mutations (architecture.md auth model).
 *
 * This is a SERVICE called from the handler, deliberately not a guard.
 *
 * Nest runs guards before interceptors. The idempotency interceptor is what recognises a
 * network replay and serves the stored response, so a step-up GUARD would run first and
 * reject the replay: the nonce was consumed by the original request, and the client
 * would get STEP_UP_INVALID instead of the transfer it already made. Verifying inside
 * the handler means it runs only when the interceptor has decided this is genuinely a
 * first execution.
 *
 * The biometric check happens on the device and the server cannot see it. What the
 * server can do is bind the assertion to a single-use nonce it issued for one purpose
 * and one device, so a captured assertion cannot be replayed, redirected to another
 * operation, or used from another handset. PIN is the fallback, checked against the
 * argon2id hash with lockout counters.
 */
import { Inject, Injectable } from '@nestjs/common';
import { verify } from '@node-rs/argon2';
import type { StepUpAssertion } from '@corridor/shared';
import {
  PinLockedError,
  StepUpInvalidError,
  StepUpRequiredError,
  type AuthenticatedUser,
} from '../../common';
import { PrismaService } from '../../infrastructure';
import { APP_CONFIG, type AppConfig } from '../../config';

@Injectable()
export class StepUpService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async verify(
    user: AuthenticatedUser,
    assertion: StepUpAssertion | undefined,
    purpose: string,
  ): Promise<void> {
    if (assertion === undefined) throw new StepUpRequiredError();

    // A device mismatch means the assertion was produced somewhere other than where the
    // session lives.
    if (assertion.deviceId !== user.deviceId) throw new StepUpInvalidError();

    if (assertion.method === 'PIN') await this.verifyPin(user.id, assertion.pin);

    await this.consumeNonce(user.id, assertion.nonce, assertion.deviceId, purpose);
  }

  /**
   * Single-use consumption as ONE conditional UPDATE. A read-then-write would let two
   * concurrent requests both observe the nonce as unspent and both succeed.
   */
  private async consumeNonce(
    userId: string,
    nonce: string,
    deviceId: string,
    purpose: string,
  ): Promise<void> {
    const result = await this.prisma.client.stepUpNonce.updateMany({
      where: {
        userId,
        nonce,
        deviceId,
        purpose,
        consumedAt: null,
        expiresAt: { gt: new Date() },
      },
      data: { consumedAt: new Date() },
    });
    if (result.count !== 1) throw new StepUpInvalidError();
  }

  private async verifyPin(userId: string, pin: string | undefined): Promise<void> {
    if (pin === undefined) throw new StepUpRequiredError();
    const user = await this.prisma.client.user.findUniqueOrThrow({
      where: { id: userId },
      select: { pinHash: true, pinFailedAttempts: true, pinLockedUntil: true },
    });

    if (user.pinLockedUntil && user.pinLockedUntil.getTime() > Date.now()) {
      throw new PinLockedError(user.pinLockedUntil);
    }
    if (!user.pinHash) throw new StepUpInvalidError('no PIN is set for this account');

    if (await verify(user.pinHash, pin)) {
      if (user.pinFailedAttempts > 0) {
        await this.prisma.client.user.update({
          where: { id: userId },
          data: { pinFailedAttempts: 0, pinLockedUntil: null },
        });
      }
      return;
    }

    const attempts = user.pinFailedAttempts + 1;
    const lock = attempts >= this.config.auth.pinMaxAttempts;
    await this.prisma.client.user.update({
      where: { id: userId },
      data: {
        pinFailedAttempts: lock ? 0 : attempts,
        pinLockedUntil: lock
          ? new Date(Date.now() + this.config.auth.pinLockoutSeconds * 1_000)
          : null,
      },
    });
    throw new StepUpInvalidError('incorrect PIN');
  }
}
