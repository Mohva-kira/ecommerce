import { Body, Controller, Get, HttpCode, Inject, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { z } from 'zod';
import {
  ADMIN_ROLE_VALUES,
  type AdminLoginResponse,
  type AdminLogoutResponse,
  type AdminProfile,
  type AdminSessionResponse,
} from '@corridor/shared';
import { CurrentAdmin, Roles, zod, type AuthenticatedAdmin } from '../../../common';
import { APP_CONFIG, type AppConfig } from '../../../config';
import {
  AdminAuthService,
  REFRESH_COOKIE,
  type IssuedSession,
  type LoginContext,
} from './admin-auth.service';

const loginSchema = z
  .object({
    email: z.string().email().max(254),
    password: z.string().min(1).max(256),
    totpCode: z.string().regex(/^\d{6}$/),
  })
  .strict();

@Controller('auth')
export class AdminAuthController {
  constructor(
    private readonly auth: AdminAuthService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  @Post('login')
  @HttpCode(200)
  async login(
    @Body(zod(loginSchema)) body: z.infer<typeof loginSchema>,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AdminLoginResponse> {
    const session = await this.auth.login(body, this.context(req));
    this.setCookie(res, session);
    return session.response;
  }

  /** The refresh token arrives only as the httpOnly cookie; there is no body. */
  @Post('refresh')
  @HttpCode(200)
  async refresh(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AdminSessionResponse> {
    const session = await this.auth.refresh(this.cookie(req), this.context(req));
    this.setCookie(res, session);
    return session.response;
  }

  @Post('logout')
  @HttpCode(200)
  async logout(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AdminLogoutResponse> {
    await this.auth.logout(this.cookie(req));
    res.clearCookie(REFRESH_COOKIE, this.cookieOptions());
    return { revoked: true };
  }

  @Get('me')
  @Roles(...ADMIN_ROLE_VALUES)
  me(@CurrentAdmin() admin: AuthenticatedAdmin): Promise<AdminProfile> {
    return this.auth.profile(admin.id);
  }

  private context(req: Request): LoginContext {
    return { ipAddress: req.ip ?? null, userAgent: req.headers['user-agent'] ?? null };
  }

  private cookie(req: Request): string | undefined {
    // Express types `cookies` as `any`; narrowed explicitly so nothing untyped escapes.
    const jar = (req as { cookies?: unknown }).cookies as Record<string, string | undefined> | undefined;
    return jar?.[REFRESH_COOKIE];
  }

  /**
   * httpOnly, so script cannot read it; SameSite=Strict, so a cross-site request never
   * carries it (the CSRF defence for the one endpoint that authenticates by cookie);
   * Secure outside development; and scoped to the auth path so the refresh token is not
   * sent with every admin API call.
   */
  private cookieOptions(): {
    httpOnly: true;
    secure: boolean;
    sameSite: 'strict';
    path: string;
  } {
    return {
      httpOnly: true,
      secure: this.config.isProduction,
      sameSite: 'strict',
      path: `/${this.config.http.adminApiPrefix}/auth`,
    };
  }

  private setCookie(res: Response, session: IssuedSession): void {
    res.cookie(REFRESH_COOKIE, session.refreshToken, {
      ...this.cookieOptions(),
      expires: session.refreshExpiresAt,
    });
  }
}
