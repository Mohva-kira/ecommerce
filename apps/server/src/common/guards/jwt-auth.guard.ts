/**
 * User authentication.
 *
 * Runs BEFORE `IdempotencyGuard`, because an idempotency key is scoped by user: an
 * unauthenticated key could collide across accounts, and one sender could then replay
 * another's response.
 *
 * The guard also rejects a suspended or erased account. Checking that here rather than
 * per-service means a newly suspended user cannot keep acting for the remaining life of
 * their access token.
 */
import { CanActivate, ExecutionContext, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ERROR_CODE } from '@corridor/shared';
import { PrismaService } from '../../infrastructure';
import { UnauthenticatedError, UserSuspendedError } from '../errors/domain-error';
import { TokenVerifier } from './token-verifier';
import { bearerToken, type UserRequest } from './request-context';

export const PUBLIC_ROUTE = 'corridor:public';

/**
 * Marks a route as reachable without authentication.
 *
 * Opt-OUT rather than opt-in: the guard is applied globally, so forgetting the
 * decorator leaves a route protected. The reverse convention fails open, which is the
 * wrong default for an application that moves money.
 */
export const Public = (): MethodDecorator & ClassDecorator => SetMetadata(PUBLIC_ROUTE, true);

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly tokens: TokenVerifier,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return true;

    const isPublic = this.reflector.getAllAndOverride<boolean | undefined>(PUBLIC_ROUTE, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic === true) return true;

    const request = context.switchToHttp().getRequest<UserRequest>();

    // Admin routes carry an admin token, which this guard must not try to verify: the
    // keys differ, so it would fail at the signature and mask the real guard's result.
    if (request.path.includes('/admin/')) return true;

    const token = bearerToken(request);
    if (token === null) throw new UnauthenticatedError('a bearer token is required');

    const claims = await this.tokens.verifyUserToken(token);

    const user = await this.prisma.client.user.findUnique({
      where: { id: claims.sub },
      select: { id: true, status: true, kycTier: true, erasedAt: true },
    });
    if (!user || user.erasedAt !== null) {
      // An erased account's token is still cryptographically valid. Refused as revoked
      // rather than as "not found", which would leak that the account once existed.
      throw new UnauthenticatedError('session no longer valid', ERROR_CODE.TOKEN_REVOKED);
    }
    if (user.status !== 'ACTIVE') throw new UserSuspendedError();

    request.user = {
      id: user.id,
      deviceId: claims.deviceId,
      // Taken from the database, not from the token: a tier upgrade must take effect
      // immediately rather than on the next token refresh.
      kycTier: user.kycTier,
    };
    return true;
  }
}
