/**
 * Append-only audit trail.
 *
 * `audit_logs` carries the same statement-level immutability trigger as the ledger
 * and the same revoked privileges on `app_runtime`: an attacker who reaches the
 * application credential can add entries but cannot erase the ones describing what
 * they did.
 *
 * Writing is best-effort by design at the call site (a failed audit write must not
 * roll back a successful transfer), EXCEPT where the audit entry is the regulatory
 * artefact itself — a KYC document read or a ledger export — where it is written
 * inside the same transaction as the action.
 */
import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService, type PrismaTx } from '../../infrastructure/prisma/prisma.service';
import { newId } from '../../common/ids/uuid';
import { serializeBigInt } from '../../common/serialization/bigint';
import { buildPage, normalizeLimit, prismaCursor, type CursorPage } from '../../common/pagination/cursor';

export type ActorType = 'user' | 'admin' | 'system';

export interface AuditEntry {
  readonly actorType: ActorType;
  readonly actorId?: string | null;
  /** Verb in past tense and dot-scoped: 'kyc.document.viewed', 'ledger.adjusted'. */
  readonly action: string;
  readonly entityType: string;
  readonly entityId?: string | null;
  readonly payload?: unknown;
  readonly ipAddress?: string | null;
  readonly userAgent?: string | null;
  readonly requestId?: string | null;
}

export interface AuditQuery {
  readonly actorType?: ActorType;
  readonly actorId?: string;
  readonly action?: string;
  readonly entityType?: string;
  readonly entityId?: string;
  readonly from?: Date;
  readonly to?: Date;
  readonly cursor?: string;
  readonly limit?: number;
}

@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);

  constructor(private readonly prisma: PrismaService) {}

  private toData(entry: AuditEntry): Prisma.AuditLogCreateInput {
    return {
      id: newId(),
      actorType: entry.actorType,
      actorId: entry.actorId ?? null,
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId ?? null,
      // Serialised through the BigInt converter so an amount never breaks the insert,
      // and never lands in the log as a lossy JSON number.
      // `DbNull` rather than `undefined`: a nullable Json column needs an explicit
      // SQL NULL, and `exactOptionalPropertyTypes` rightly refuses the ambiguity.
      payload:
        entry.payload === undefined
          ? Prisma.DbNull
          : (serializeBigInt(entry.payload) as Prisma.InputJsonValue),
      ipAddress: entry.ipAddress ?? null,
      userAgent: entry.userAgent ?? null,
      requestId: entry.requestId ?? null,
    };
  }

  /** Inside an existing transaction: use where the audit row is the artefact. */
  async recordIn(tx: PrismaTx, entry: AuditEntry): Promise<string> {
    const data = this.toData(entry);
    await tx.auditLog.create({ data });
    return data.id;
  }

  /** Returns the id of the row written, which admin responses expose as `auditLogId`. */
  async record(entry: AuditEntry): Promise<string> {
    const data = this.toData(entry);
    await this.prisma.client.auditLog.create({ data });
    return data.id;
  }

  /**
   * Never throws. Used by the interceptor, where losing an audit line is strictly
   * better than turning a completed transfer into a 500.
   */
  async recordSafe(entry: AuditEntry): Promise<string | null> {
    try {
      return await this.record(entry);
    } catch (error) {
      this.logger.error(`audit write failed for ${entry.action}: ${String(error)}`);
      return null;
    }
  }

  async query(q: AuditQuery): Promise<CursorPage<{ id: string }>> {
    const limit = normalizeLimit(q.limit);
    const where: Prisma.AuditLogWhereInput = {
      ...(q.actorType === undefined ? {} : { actorType: q.actorType }),
      ...(q.actorId === undefined ? {} : { actorId: q.actorId }),
      ...(q.action === undefined ? {} : { action: { contains: q.action } }),
      ...(q.entityType === undefined ? {} : { entityType: q.entityType }),
      ...(q.entityId === undefined ? {} : { entityId: q.entityId }),
      ...(q.from === undefined && q.to === undefined
        ? {}
        : {
            createdAt: {
              ...(q.from === undefined ? {} : { gte: q.from }),
              ...(q.to === undefined ? {} : { lte: q.to }),
            },
          }),
    };
    const rows = await this.prisma.client.auditLog.findMany({
      where,
      orderBy: { id: 'desc' },
      take: limit + 1,
      ...prismaCursor(q.cursor),
    });
    return buildPage(rows, limit);
  }

  /** The unified timeline needs every audit line for one entity, oldest first. */
  async forEntity(entityType: string, entityId: string) {
    return this.prisma.client.auditLog.findMany({
      where: { entityType, entityId },
      orderBy: { createdAt: 'asc' },
    });
  }
}
