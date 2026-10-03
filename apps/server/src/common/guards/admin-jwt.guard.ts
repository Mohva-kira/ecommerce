/**
 * Admin authentication.
 *
 * Verifies against the ADMIN key pair and audience only. A user token fails here at the
 * signature, which is the structural separation architecture.md requires: no role check
 * is involved, so none can be forgotten.
 *
 * The token is also bound to a server-side `AdminSession`. Access tokens are short
 * lived but not self-sufficient: revoking the session kills the admin immediately,
 * rather than after the remaining minutes of the JWT.
 */
import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { ERROR_CODE } from '@corridor/shared';
import { PrismaService } from '../../infrastructure';
import { UnauthenticatedError } from '../errors/domain-error';
import { TokenVerifier } from './token-verifier';
import { bearerToken, type AdminRequest } from './request-context';

/** The only admin routes reachable without a bearer token. */
// Logout is here too: it authenticates by the refresh COOKIE, and is most needed exactly
// when the short-lived access token has already expired.
export const ADMIN_PUBLIC_PATH = /\/admin\/v\d+\/auth\/(login|refresh|logout)$/;

@Injectable()
export class AdminJwtGuard implements CanActivate {
  constructor(
    private readonly tokens: TokenVerifier,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return true;
    const request = context.switchToHttp().getRequest<AdminRequest>();
    if (!request.path.includes('/admin/')) return true;

    // Matched on the exact suffix, not a prefix, so a future
    // `/admin/v1/auth/login-history` is not accidentally exempted.
    if (ADMIN_PUBLIC_PATH.test(request.path)) return true;

    const token = bearerToken(request);
    if (token === null) throw new UnauthenticatedError('an admin bearer token is required');

    const claims = await this.tokens.verifyAdminToken(token);

    const session = await this.prisma.client.adminSession.findUnique({
      where: { id: claims.sid },
      include: { adminUser: true },
    });

    const now = Date.now();
    // Idle timeout is enforced HERE, on the server. A client-side timer is a courtesy
    // to the user; only this check actually ends a session whose browser tab was left
    // open on a shared machine.
    const idleDeadline = session
      ? session.lastSeenAt.getTime() + session.idleTimeoutSeconds * 1_000
      : 0;

    if (
      !session ||
      session.revokedAt !== null ||
      session.expiresAt.getTime() <= now ||
      idleDeadline <= now ||
      session.adminUser.disabledAt !== null
    ) {
      throw new UnauthenticatedError('admin session is no longer valid', ERROR_CODE.TOKEN_REVOKED);
    }

    // Slides the idle window forward. Throttled to once a minute so a busy dashboard
    // does not turn every request into a write.
    if (now - session.lastSeenAt.getTime() > 60_000) {
      await this.prisma.client.adminSession.update({
        where: { id: session.id },
        data: { lastSeenAt: new Date(now) },
      });
    }

    request.admin = {
      id: session.adminUser.id,
      // Roles come from the database, not the token, so a demotion bites immediately.
      roles: session.adminUser.roles,
      sessionId: session.id,
    };
    return true;
  }
}
