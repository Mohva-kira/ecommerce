/**
 * Token issuance and rotation.
 *
 * Two independent EdDSA key pairs, one for users and one for admins, with distinct
 * `aud` claims. That is the structural part of the admin separation: a stolen user
 * token fails ADMIN verification at the signature, before any role check runs. A single
 * key with a role claim would make that separation depend on every admin route
 * remembering to check the role - and one forgotten decorator would be enough.
 *
 * Refresh tokens are stored as sha256 hashes, so a database dump does not yield usable
 * sessions, and are rotated on every use with the predecessor marked `rotatedTo`.
 * Presenting an already-rotated token is a theft signal, and the whole chain is revoked.
 */
import { Inject, Injectable, Logger } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { importPKCS8, importSPKI, jwtVerify, SignJWT, type JWTPayload } from 'jose';
import type { AdminRole } from '@prisma/client';
import { ERROR_CODE } from '@corridor/shared';
import { UnauthenticatedError, newId } from '../../common';
import { PrismaService } from '../../infrastructure';
import { APP_CONFIG, type AppConfig } from '../../config';

const ALG = 'EdDSA';
export const USER_AUDIENCE = 'corridor:user';
export const ADMIN_AUDIENCE = 'corridor:admin';
const ISSUER = 'corridor:auth';

export interface UserClaims extends JWTPayload {
  sub: string;
  deviceId: string;
  tier: string;
}

export interface AdminClaims extends JWTPayload {
  sub: string;
  roles: AdminRole[];
  sid: string;
}

export interface IssuedTokens {
  readonly accessToken: string;
  readonly refreshToken: string;
  readonly accessTokenExpiresAt: Date;
  readonly refreshTokenExpiresAt: Date;
}

@Injectable()
export class TokenService {
  private readonly logger = new Logger(TokenService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /** sha256 of a bearer secret. Deterministic, so a lookup by hash is an index hit. */
  static hash(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  private async userPrivateKey() {
    return (await importPKCS8(this.config.auth.userPrivateKeyPem, ALG));
  }

  private async userPublicKey() {
    return (await importSPKI(this.config.auth.userPublicKeyPem, ALG));
  }

  private async adminPrivateKey() {
    return (await importPKCS8(this.config.auth.adminPrivateKeyPem, ALG));
  }

  private async adminPublicKey() {
    return (await importSPKI(this.config.auth.adminPublicKeyPem, ALG));
  }

  /** Issues an access/refresh pair for a user and persists the refresh hash. */
  async issueForUser(userId: string, deviceId: string, tier: string): Promise<IssuedTokens> {
    const now = Date.now();
    const accessTokenExpiresAt = new Date(now + this.config.auth.accessTokenTtlSeconds * 1_000);
    const refreshTokenExpiresAt = new Date(now + this.config.auth.refreshTokenTtlSeconds * 1_000);

    const accessToken = await new SignJWT({ deviceId, tier })
      .setProtectedHeader({ alg: ALG })
      .setSubject(userId)
      .setIssuer(ISSUER)
      .setAudience(USER_AUDIENCE)
      .setIssuedAt()
      .setExpirationTime(Math.floor(accessTokenExpiresAt.getTime() / 1_000))
      .setJti(newId())
      .sign(await this.userPrivateKey());

    // Opaque and random, not a JWT: a refresh token must be revocable server-side, and
    // a self-contained token cannot be.
    const refreshToken = randomBytes(48).toString('base64url');
    await this.prisma.client.refreshToken.create({
      data: {
        id: newId(),
        userId,
        tokenHash: TokenService.hash(refreshToken),
        deviceId,
        expiresAt: refreshTokenExpiresAt,
      },
    });

    return { accessToken, refreshToken, accessTokenExpiresAt, refreshTokenExpiresAt };
  }

  /**
   * Rotates a refresh token.
   *
   * A token already marked `rotatedTo` is being replayed, which means it leaked. The
   * response is to revoke every token of that user rather than just refusing this one:
   * if an attacker has one token they may have others, and the only safe assumption is
   * that the session is compromised.
   */
  async rotateRefreshToken(
    presented: string,
    deviceId: string,
  ): Promise<{ tokens: IssuedTokens; userId: string }> {
    const tokenHash = TokenService.hash(presented);

    const existing = await this.prisma.client.refreshToken.findUnique({
      where: { tokenHash },
      include: { user: true },
    });
    if (!existing) throw new UnauthenticatedError('unknown refresh token');

    if (existing.rotatedTo !== null) {
      this.logger.error(
        `refresh token replay detected for user ${existing.userId}; revoking the whole chain`,
      );
      await this.revokeAllForUser(existing.userId);
      throw new UnauthenticatedError('refresh token replay detected', ERROR_CODE.TOKEN_REVOKED);
    }
    if (existing.revokedAt !== null) {
      throw new UnauthenticatedError('refresh token revoked', ERROR_CODE.TOKEN_REVOKED);
    }
    if (existing.expiresAt.getTime() <= Date.now()) {
      throw new UnauthenticatedError('refresh token expired', ERROR_CODE.TOKEN_EXPIRED);
    }
    if (existing.deviceId !== deviceId) {
      // A token presented from another device is a token that moved. Treated as theft.
      this.logger.error(`refresh token for user ${existing.userId} presented from a new device`);
      await this.revokeAllForUser(existing.userId);
      throw new UnauthenticatedError('device mismatch', ERROR_CODE.TOKEN_REVOKED);
    }

    const tokens = await this.issueForUser(existing.userId, deviceId, existing.user.kycTier);
    await this.prisma.client.refreshToken.update({
      where: { id: existing.id },
      data: {
        revokedAt: new Date(),
        rotatedTo: TokenService.hash(tokens.refreshToken),
      },
    });
    return { tokens, userId: existing.userId };
  }

  async revokeRefreshToken(presented: string): Promise<void> {
    await this.prisma.client.refreshToken.updateMany({
      where: { tokenHash: TokenService.hash(presented), revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  async revokeAllForUser(userId: string): Promise<void> {
    await this.prisma.client.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  /** Verifies a user access token. Rejects anything not minted for `corridor:user`. */
  async verifyUserToken(token: string): Promise<UserClaims> {
    try {
      const { payload } = await jwtVerify(token, await this.userPublicKey(), {
        issuer: ISSUER,
        audience: USER_AUDIENCE,
        algorithms: [ALG],
      });
      if (typeof payload.sub !== 'string') throw new Error('missing subject');
      return payload as UserClaims;
    } catch (error) {
      throw TokenService.asAuthError(error);
    }
  }

  /** Issues an admin access token, bound to a revocable server-side session. */
  async issueForAdmin(
    adminId: string,
    roles: AdminRole[],
    sessionId: string,
  ): Promise<{ accessToken: string; expiresAt: Date }> {
    const expiresAt = new Date(Date.now() + this.config.auth.accessTokenTtlSeconds * 1_000);
    const accessToken = await new SignJWT({ roles, sid: sessionId })
      .setProtectedHeader({ alg: ALG })
      .setSubject(adminId)
      .setIssuer(ISSUER)
      .setAudience(ADMIN_AUDIENCE)
      .setIssuedAt()
      .setExpirationTime(Math.floor(expiresAt.getTime() / 1_000))
      .setJti(newId())
      .sign(await this.adminPrivateKey());
    return { accessToken, expiresAt };
  }

  /**
   * Verifies an admin access token.
   *
   * A different public key AND a different audience. Either alone would be enough;
   * both are used because this is the boundary that protects the KYC documents and the
   * ledger, and defence in depth is cheap here.
   */
  async verifyAdminToken(token: string): Promise<AdminClaims> {
    try {
      const { payload } = await jwtVerify(token, await this.adminPublicKey(), {
        issuer: ISSUER,
        audience: ADMIN_AUDIENCE,
        algorithms: [ALG],
      });
      if (typeof payload.sub !== 'string') throw new Error('missing subject');
      return payload as AdminClaims;
    } catch (error) {
      throw TokenService.asAuthError(error);
    }
  }

  private static asAuthError(error: unknown): UnauthenticatedError {
    const message = error instanceof Error ? error.message : 'invalid token';
    if (/exp/i.test(message)) {
      return new UnauthenticatedError('access token expired', ERROR_CODE.TOKEN_EXPIRED);
    }
    return new UnauthenticatedError('invalid access token');
  }

  /** Housekeeping: drops refresh tokens long past their usefulness. */
  async purgeExpired(before: Date): Promise<number> {
    const { count } = await this.prisma.client.refreshToken.deleteMany({
      where: { expiresAt: { lt: before } },
    });
    return count;
  }
}
