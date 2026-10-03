import { Controller, Get, Query } from '@nestjs/common';
import type { AuditLogRow, AuditQuery, Paginated } from '@corridor/shared';
import { Roles, zod } from '../../../common';
import { PrismaService } from '../../../infrastructure';
import { auditQuerySchema } from '../admin.schemas';

@Controller('audit')
export class AuditAdminController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  @Roles('READ_ONLY_AUDITOR', 'COMPLIANCE_OFFICER')
  async list(@Query(zod(auditQuerySchema)) query: AuditQuery): Promise<Paginated<AuditLogRow>> {
    const limit = Math.min(query.limit ?? 25, 100);
    const rows = await this.prisma.client.auditLog.findMany({
      where: {
        ...(query.entityType ? { entityType: query.entityType } : {}),
        ...(query.entityId ? { entityId: query.entityId } : {}),
        ...(query.actorId ? { actorId: query.actorId } : {}),
        ...(query.action ? { action: { contains: query.action } } : {}),
        ...(query.from || query.to
          ? {
              createdAt: {
                ...(query.from ? { gte: new Date(query.from) } : {}),
                ...(query.to ? { lte: new Date(query.to) } : {}),
              },
            }
          : {}),
      },
      orderBy: { id: 'desc' },
      take: limit + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
    });

    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;

    const adminIds = [...new Set(page.map((r) => r.actorId).filter((x): x is string => !!x))];
    const admins = await this.prisma.client.adminUser.findMany({
      where: { id: { in: adminIds } },
      select: { id: true, email: true, roles: true },
    });
    const byId = new Map(admins.map((a) => [a.id, a]));

    return {
      items: page.map((r) => {
        const admin = r.actorId ? byId.get(r.actorId) : undefined;
        return {
          id: r.id,
          actorId: r.actorId,
          actorEmail: admin?.email ?? null,
          // The roles the actor holds NOW; the audit row does not freeze them.
          actorRoles: admin?.roles ?? [],
          action: r.action,
          entityType: r.entityType,
          entityId: r.entityId ?? '',
          ipAddress: r.ipAddress,
          metadata: r.payload as unknown,
          occurredAt: r.createdAt.toISOString(),
        };
      }),
      nextCursor: hasMore ? (page[page.length - 1]?.id ?? null) : null,
      hasMore,
    };
  }
}
