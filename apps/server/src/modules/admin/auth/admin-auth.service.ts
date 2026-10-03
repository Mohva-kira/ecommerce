/**
 * Admin authentication: email + password + MANDATORY TOTP.
 *
 * The server never issues a session from email and password alone. A password for a
 * back-office that reads identity documents and moves money is exactly the credential
 * that gets phished, so the second factor is not optional and not skippable.
 *
 * Failure messages are uniform ("invalid credentials") whether the email is unknown, the
 * password is wrong or the account is locked, so the endpoint cannot be used to enumerate
 * administrators.
 */
import { Inject, Injectable, Logger } from '@nestjs/common';
import { hash, verify } from '@node-rs/argon2';
import { authenticator } from 'otplib';
import { createHash, randomBytes } from 'node:crypto';
import type { AdminRole, AdminUser } from '@prisma/client';
import {
  ERROR_CODE,
  type AdminLoginRequest,
  type AdminLoginResponse,
  type AdminProfile,
} from '@corridor/shared';
import {
  TotpError,
  UnauthenticatedError,
  decryptField,
  encryptField,
  newId,
} from '../../../common';
import { PrismaService, RedisService } from '../../../infrastructure';
import { APP_CONFIG, type AppConfig } from '../../../config';
import { AuditService } from '../../audit/audit.service';
import { TokenService } from '../../auth';

/** Failed logins before an account locks, and for how long. */
const MAX_FAILED_ATTEMPTS = 5;
const LOCK_MINUTES = 15;
/** Hard ceiling on a session regardless of activity. */
const SESSION_MAX_HOURS = 12;

export const REFRESH_COOKIE = 'corridor_admin_rt';

export interface LoginContext {
  readonly ipAddress: string | null;
  readonly userAgent: string | null;
}

export interface IssuedSession {
  readonly response: AdminLoginResponse;
  /** The raw refresh token, destined for an httpOnly cookie and nowhere else. */
  readonly refreshToken: string;
  readonly refreshExpiresAt: Date;
}

const INVALID_CREDENTIALS = 'invalid credentials';

@Injectable()
export class AdminAuthService {
  private readonly logger = new Logger(AdminAuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly tokens: TokenService,
    private readonly audit: AuditService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  static hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  async login(body: AdminLoginRequest, ctx: LoginContext): Promise<IssuedSession> {
    const admin = await this.prisma.client.adminUser.findUnique({
      where: { email: body.email.trim().toLowerCase() },
    });

    // A dummy hash is verified when the account does not exist, so response time does
    // not reveal whether the email is registered.
    if (!admin) {
      await verify(DUMMY_HASH, body.password).catch(() => false);
      throw new UnauthenticatedError(INVALID_CREDENTIALS);
    }
    if (admin.disabledAt !== null) throw new UnauthenticatedError(INVALID_CREDENTIALS);
    if (admin.lockedUntil && admin.lockedUntil.getTime() > Date.now()) {
      throw new UnauthenticatedError(INVALID_CREDENTIALS);
    }

    const passwordOk = await verify(admin.passwordHash, body.password);
    if (!passwordOk) {
      await this.recordFailure(admin);
      throw new UnauthenticatedError(INVALID_CREDENTIALS);
    }

    await this.verifyTotp(admin, body.totpCode);

    await this.prisma.client.adminUser.update({
      where: { id: admin.id },
      data: {
        failedAttempts: 0,
        lockedUntil: null,
        lastLoginAt: new Date(),
        // The first successful TOTP login is what proves the authenticator was set up.
        ...(admin.totpEnrolledAt === null ? { totpEnrolledAt: new Date() } : {}),
      },
    });

    const session = await this.createSession(admin, ctx);
    await this.audit.recordSafe({
      actorType: 'admin',
      actorId: admin.id,
      action: 'admin.login',
      entityType: 'admin_session',
      entityId: session.sessionId,
      ipAddress: ctx.ipAddress,
      userAgent: ctx.userAgent,
    });
    return session.issued;
  }

  /** Rotates the refresh token. A replayed (already rotated) token matches nothing. */
  async refresh(refreshToken: string | undefined, ctx: LoginContext): Promise<IssuedSession> {
    if (!refreshToken) throw new UnauthenticatedError('no refresh token');

    const session = await this.prisma.client.adminSession.findUnique({
      where: { refreshTokenHash: AdminAuthService.hashToken(refreshToken) },
      include: { adminUser: true },
    });
    const now = Date.now();
    if (
      !session ||
      session.revokedAt !== null ||
      session.expiresAt.getTime() <= now ||
      session.lastSeenAt.getTime() + session.idleTimeoutSeconds * 1_000 <= now ||
      session.adminUser.disabledAt !== null
    ) {
      // A token that matches no live session is either stale or stolen-and-already-
      // rotated. Either way the answer is the same, and gives nothing away.
      throw new UnauthenticatedError('session no longer valid', ERROR_CODE.TOKEN_REVOKED);
    }

    const nextRefresh = randomBytes(48).toString('base64url');
    await this.prisma.client.adminSession.update({
      where: { id: session.id },
      data: {
        refreshTokenHash: AdminAuthService.hashToken(nextRefresh),
        lastSeenAt: new Date(now),
        ipAddress: ctx.ipAddress,
        userAgent: ctx.userAgent,
      },
    });

    const access = await this.tokens.issueForAdmin(
      session.adminUser.id,
      session.adminUser.roles,
      session.id,
    );
    return {
      response: {
        accessToken: access.accessToken,
        accessTokenExpiresAt: access.expiresAt.toISOString(),
        admin: AdminAuthService.profileOf(session.adminUser),
      },
      refreshToken: nextRefresh,
      refreshExpiresAt: session.expiresAt,
    };
  }

  async logout(refreshToken: string | undefined): Promise<void> {
    if (!refreshToken) return;
    await this.prisma.client.adminSession.updateMany({
      where: { refreshTokenHash: AdminAuthService.hashToken(refreshToken), revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  async profile(adminId: string): Promise<AdminProfile> {
    const admin = await this.prisma.client.adminUser.findUniqueOrThrow({ where: { id: adminId } });
    return AdminAuthService.profileOf(admin);
  }

  static profileOf(admin: AdminUser): AdminProfile {
    return {
      id: admin.id,
      email: admin.email,
      displayName: admin.fullName,
      roles: admin.roles,
      lastLoginAt: admin.lastLoginAt?.toISOString() ?? null,
      createdAt: admin.createdAt.toISOString(),
    };
  }

  private async createSession(
    admin: AdminUser,
    ctx: LoginContext,
  ): Promise<{ issued: IssuedSession; sessionId: string }> {
    const sessionId = newId();
    const refreshToken = randomBytes(48).toString('base64url');
    const expiresAt = new Date(Date.now() + SESSION_MAX_HOURS * 60 * 60 * 1_000);

    await this.prisma.client.adminSession.create({
      data: {
        id: sessionId,
        adminUserId: admin.id,
        refreshTokenHash: AdminAuthService.hashToken(refreshToken),
        idleTimeoutSeconds: this.config.auth.adminSessionIdleTimeoutSeconds,
        expiresAt,
        ipAddress: ctx.ipAddress,
        userAgent: ctx.userAgent,
      },
    });

    const access = await this.tokens.issueForAdmin(admin.id, admin.roles as AdminRole[], sessionId);
    return {
      sessionId,
      issued: {
        response: {
          accessToken: access.accessToken,
          accessTokenExpiresAt: access.expiresAt.toISOString(),
          admin: AdminAuthService.profileOf(admin),
        },
        refreshToken,
        refreshExpiresAt: expiresAt,
      },
    };
  }

  /**
   * Verifies the TOTP code and refuses a code that was already used.
   *
   * A TOTP code is valid for its whole 30-second window, so without a used-code check an
   * attacker who shoulder-surfed or intercepted one could replay it inside that window.
   * Claimed in Redis with `NX`; if Redis is unavailable the claim fails and the login is
   * refused - fail-closed on the second factor.
   */
  private async verifyTotp(admin: AdminUser, code: string): Promise<void> {
    if (admin.totpSecretEnc === null) {
      throw new TotpError(ERROR_CODE.TOTP_REQUIRED, 'two-factor authentication is not set up');
    }
    const secret = decryptField(admin.totpSecretEnc, this.config.auth.fieldEncryptionKey);

    authenticator.options = { window: 1 };
    if (!/^\d{6}$/.test(code) || !authenticator.check(code, secret)) {
      await this.recordFailure(admin);
      throw new TotpError(ERROR_CODE.TOTP_INVALID, INVALID_CREDENTIALS);
    }

    const fresh = await this.redis.claim(`admin:totp:${admin.id}:${code}`, '1', 90_000);
    if (!fresh) throw new TotpError(ERROR_CODE.TOTP_INVALID, INVALID_CREDENTIALS);
  }

  private async recordFailure(admin: AdminUser): Promise<void> {
    const attempts = admin.failedAttempts + 1;
    const lock = attempts >= MAX_FAILED_ATTEMPTS;
    await this.prisma.client.adminUser.update({
      where: { id: admin.id },
      data: {
        failedAttempts: lock ? 0 : attempts,
        lockedUntil: lock ? new Date(Date.now() + LOCK_MINUTES * 60 * 1_000) : null,
      },
    });
    if (lock) this.logger.warn(`admin ${admin.id} locked after ${MAX_FAILED_ATTEMPTS} failures`);
  }

  /** Used by admin management when creating an account. */
  static async hashPassword(password: string): Promise<string> {
    return hash(password);
  }

  static newTotpSecret(): string {
    return authenticator.generateSecret();
  }

  static encryptSecret(secret: string, key: Buffer): string {
    return encryptField(secret, key);
  }
}

/**
 * A valid argon2id hash of a throwaway string, verified against when the email is
 * unknown so the unknown-user path costs the same as the wrong-password path.
 */
const DUMMY_HASH =
  '$argon2id$v=19$m=19456,t=2,p=1$c29tZXNhbHRzb21lc2FsdA$Yp0bC4kYb3z0mXj5q2n1gWQfR8mH3vTt0Jw1y9uZ7xI';
