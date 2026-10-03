/**
 * Administrator account management. ADMIN_SUPER only.
 *
 * The temporary password and the TOTP secret are returned ONCE, at creation. The server
 * keeps only an argon2id hash and an encrypted seed, so there is nothing to show later.
 */
import { Body, Controller, Get, HttpCode, Inject, Param, Patch, Post, Query } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { authenticator } from 'otplib';
import type { AdminUser } from '@prisma/client';
import type {
  AdminListItem,
  CreateAdminRequest,
  CreateAdminResult,
  Paginated,
  UpdateAdminRolesRequest,
} from '@corridor/shared';
import {
  CurrentAdmin,
  NotFoundError,
  Roles,
  ValidationError,
  newId,
  zod,
  type AuthenticatedAdmin,
} from '../../../common';
import { PrismaService } from '../../../infrastructure';
import { APP_CONFIG, type AppConfig } from '../../../config';
import { AuditService } from '../../audit/audit.service';
import { createAdminSchema, pagination, updateAdminRolesSchema } from '../admin.schemas';
import { AdminAuthService } from '../auth/admin-auth.service';
import { z } from 'zod';

const listQuery = z.object({ ...pagination }).strict();

@Controller('admins')
@Roles('ADMIN_SUPER')
export class AdminsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  @Get()
  async list(@Query(zod(listQuery)) query: z.infer<typeof listQuery>): Promise<Paginated<AdminListItem>> {
    const limit = Math.min(query.limit, 100);
    const rows = await this.prisma.client.adminUser.findMany({
      orderBy: { id: 'asc' },
      take: limit + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
    });
    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    return {
      items: page.map((a) => this.toItem(a)),
      nextCursor: hasMore ? (page[page.length - 1]?.id ?? null) : null,
      hasMore,
    };
  }

  @Post()
  @HttpCode(201)
  async create(
    @Body(zod(createAdminSchema)) body: CreateAdminRequest,
    @CurrentAdmin() actor: AuthenticatedAdmin,
  ): Promise<CreateAdminResult> {
    const email = body.email.trim().toLowerCase();
    if (await this.prisma.client.adminUser.findUnique({ where: { email } })) {
      throw new ValidationError('an administrator with that email already exists', { email: ['taken'] });
    }

    // CSPRNG, base64url: 18 random bytes is 144 bits, far beyond guessing, and the
    // administrator is expected to change it on first use.
    const temporaryPassword = randomBytes(18).toString('base64url');
    const totpSecret = AdminAuthService.newTotpSecret();

    const created = await this.prisma.client.adminUser.create({
      data: {
        id: newId(),
        email,
        fullName: body.displayName,
        roles: [...body.roles],
        passwordHash: await AdminAuthService.hashPassword(temporaryPassword),
        totpSecretEnc: AdminAuthService.encryptSecret(totpSecret, this.config.auth.fieldEncryptionKey),
      },
    });
    await this.audit.record({
      actorType: 'admin',
      actorId: actor.id,
      action: 'admin.created',
      entityType: 'admin_user',
      entityId: created.id,
      payload: { email, roles: body.roles },
    });

    return {
      admin: this.toItem(created),
      temporaryPassword,
      totpSecret,
      totpUri: authenticator.keyuri(email, 'Corridor Transfer Admin', totpSecret),
    };
  }

  @Patch(':id/roles')
  async updateRoles(
    @Param('id') id: string,
    @Body(zod(updateAdminRolesSchema)) body: UpdateAdminRolesRequest,
    @CurrentAdmin() actor: AuthenticatedAdmin,
  ): Promise<AdminListItem> {
    const existing = await this.requireAdmin(id);
    // The last ADMIN_SUPER cannot demote themselves: that would leave nobody able to
    // manage administrators at all.
    if (existing.roles.includes('ADMIN_SUPER') && !body.roles.includes('ADMIN_SUPER')) {
      await this.assertAnotherSuper(id);
    }
    const updated = await this.prisma.client.adminUser.update({
      where: { id },
      data: { roles: [...body.roles] },
    });
    await this.audit.record({
      actorType: 'admin',
      actorId: actor.id,
      action: 'admin.roles.changed',
      entityType: 'admin_user',
      entityId: id,
      payload: { from: existing.roles, to: body.roles },
    });
    return this.toItem(updated);
  }

  @Post(':id/disable')
  @HttpCode(200)
  async disable(@Param('id') id: string, @CurrentAdmin() actor: AuthenticatedAdmin): Promise<AdminListItem> {
    const existing = await this.requireAdmin(id);
    if (existing.roles.includes('ADMIN_SUPER')) await this.assertAnotherSuper(id);

    const [updated] = await this.prisma.client.$transaction([
      this.prisma.client.adminUser.update({ where: { id }, data: { disabledAt: new Date() } }),
      // Sessions die with the account, so a disabled administrator is out immediately and
      // not at the end of their access token's remaining minutes.
      this.prisma.client.adminSession.updateMany({
        where: { adminUserId: id, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
    ]);
    await this.audit.record({
      actorType: 'admin',
      actorId: actor.id,
      action: 'admin.disabled',
      entityType: 'admin_user',
      entityId: id,
    });
    return this.toItem(updated);
  }

  private async requireAdmin(id: string): Promise<AdminUser> {
    const admin = await this.prisma.client.adminUser.findUnique({ where: { id } });
    if (!admin) throw new NotFoundError('administrator', id);
    return admin;
  }

  private async assertAnotherSuper(excludingId: string): Promise<void> {
    const others = await this.prisma.client.adminUser.count({
      where: { id: { not: excludingId }, disabledAt: null, roles: { has: 'ADMIN_SUPER' } },
    });
    if (others === 0) {
      throw new ValidationError('this is the last active ADMIN_SUPER', {
        roles: ['at least one active super administrator must remain'],
      });
    }
  }

  private toItem(a: AdminUser): AdminListItem {
    return {
      id: a.id,
      email: a.email,
      displayName: a.fullName,
      roles: a.roles,
      totpEnrolled: a.totpEnrolledAt !== null,
      disabled: a.disabledAt !== null,
      lastLoginAt: a.lastLoginAt?.toISOString() ?? null,
      createdAt: a.createdAt.toISOString(),
    };
  }
}
