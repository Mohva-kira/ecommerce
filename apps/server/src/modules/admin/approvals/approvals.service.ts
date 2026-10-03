/**
 * Dual control (four-eyes) for financial administrator actions.
 *
 * A refund or a manual ledger adjustment moves value, so one person's decision is not
 * enough. The mechanism is two-step by construction:
 *
 *   1. Requesting creates a PENDING approval and executes NOTHING.
 *   2. A DIFFERENT administrator with a sufficient role approves, and only that call
 *      executes the action.
 *
 * It is a workflow and not a boolean on the request, because a boolean can be sent twice
 * by the same person. The distinct-approver rule is enforced in the service AND by a
 * CHECK constraint on the table, so a bug or a hand-written SQL update cannot approve
 * one's own request.
 *
 * The payload is frozen at request time. The approver approves exactly what was asked,
 * never whatever the request might have become since.
 */
import { Injectable, Logger } from '@nestjs/common';
import type { AdminApproval, AdminRole, ApprovalKind, Prisma } from '@prisma/client';
import {
  ERROR_CODE,
  type ApprovalDecisionResult,
  type ApprovalListItem,
  type ApprovalQuery,
} from '@corridor/shared';
import {
  DomainError,
  DualControlRequiredError,
  ForbiddenError,
  NotFoundError,
  newId,
  type AuthenticatedAdmin,
} from '../../../common';
import { PrismaService } from '../../../infrastructure';
import { AuditService } from '../../audit/audit.service';

/** An approval nobody acts on must not stay executable forever. */
const APPROVAL_TTL_MS = 24 * 60 * 60 * 1_000;

export interface ApprovalExecutor {
  /** Roles allowed to approve this kind of action. ADMIN_SUPER always may. */
  readonly approverRoles: readonly AdminRole[];
  /** What will happen, in words, shown to the approver. */
  describe(payload: unknown): Promise<string> | string;
  /** Runs the action. Returns a reference (journal id, provider ref) for the record. */
  execute(payload: unknown, context: { approvalId: string; adminId: string }): Promise<string | null>;
}

class ApprovalStateError extends DomainError {
  readonly code = ERROR_CODE.INVALID_STATE_TRANSITION;
  readonly httpStatus = 409;
  constructor(message: string) {
    super(message);
  }
}

@Injectable()
export class ApprovalsService {
  private readonly logger = new Logger(ApprovalsService.name);
  private readonly executors = new Map<ApprovalKind, ApprovalExecutor>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Services register how their action executes. Registration rather than a direct
   * dependency, because the services that REQUEST approvals are the same ones that
   * EXECUTE them, and importing them here would make a cycle.
   */
  registerExecutor(kind: ApprovalKind, executor: ApprovalExecutor): void {
    this.executors.set(kind, executor);
  }

  /** Records intent. Moves no money and changes no state. */
  async request(
    kind: ApprovalKind,
    payload: Prisma.InputJsonValue,
    justification: string,
    requester: AuthenticatedAdmin,
  ): Promise<AdminApproval> {
    const approval = await this.prisma.client.adminApproval.create({
      data: {
        id: newId(),
        kind,
        payload,
        justification,
        requestedByAdminId: requester.id,
        expiresAt: new Date(Date.now() + APPROVAL_TTL_MS),
      },
    });
    await this.audit.recordSafe({
      actorType: 'admin',
      actorId: requester.id,
      action: `approval.requested.${kind.toLowerCase()}`,
      entityType: 'admin_approval',
      entityId: approval.id,
      payload: { justification },
    });
    return approval;
  }

  async list(
    query: ApprovalQuery,
    viewer: AuthenticatedAdmin,
  ): Promise<{ items: ApprovalListItem[]; nextCursor: string | null; hasMore: boolean }> {
    const limit = Math.min(query.limit ?? 25, 100);
    const rows = await this.prisma.client.adminApproval.findMany({
      where: query.status ? { status: query.status } : {},
      orderBy: { id: 'desc' },
      take: limit + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
    });
    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;

    const requesters = await this.prisma.client.adminUser.findMany({
      where: { id: { in: [...new Set(page.map((r) => r.requestedByAdminId))] } },
      select: { id: true, email: true },
    });
    const emailOf = new Map(requesters.map((a) => [a.id, a.email]));

    const items: ApprovalListItem[] = [];
    for (const row of page) {
      const executor = this.executors.get(row.kind);
      items.push({
        id: row.id,
        kind: row.kind,
        status: row.status,
        summary: executor ? await executor.describe(row.payload) : row.kind,
        justification: row.justification,
        requestedByEmail: emailOf.get(row.requestedByAdminId) ?? 'unknown',
        createdAt: row.createdAt.toISOString(),
        expiresAt: row.expiresAt.toISOString(),
        canDecide:
          row.status === 'PENDING' &&
          row.requestedByAdminId !== viewer.id &&
          this.mayApprove(row.kind, viewer.roles),
      });
    }
    return { items, nextCursor: hasMore ? (page[page.length - 1]?.id ?? null) : null, hasMore };
  }

  async approve(
    id: string,
    approver: AuthenticatedAdmin,
    note: string,
  ): Promise<ApprovalDecisionResult> {
    const approval = await this.prisma.client.adminApproval.findUnique({ where: { id } });
    if (!approval) throw new NotFoundError('approval', id);

    // The distinct-approver rule, first and unconditionally. Not softened for super
    // admins: a four-eyes control that the most privileged account can skip is a control
    // that fails exactly when it matters.
    if (approval.requestedByAdminId === approver.id) throw new DualControlRequiredError();
    if (!this.mayApprove(approval.kind, approver.roles)) {
      throw new ForbiddenError(`not authorized to approve ${approval.kind}`);
    }

    // Claimed with ONE conditional update, so two approvers clicking at once cannot both
    // execute the same refund.
    const claimed = await this.prisma.client.adminApproval.updateMany({
      where: { id, status: 'PENDING', expiresAt: { gt: new Date() } },
      data: { status: 'APPROVED', decidedByAdminId: approver.id, decidedAt: new Date(), decisionNote: note },
    });
    if (claimed.count !== 1) {
      throw new ApprovalStateError('this approval is no longer pending (decided or expired)');
    }

    const executor = this.executors.get(approval.kind);
    if (!executor) {
      await this.fail(id, `no executor registered for ${approval.kind}`);
      throw new ApprovalStateError(`no executor is registered for ${approval.kind}`);
    }

    try {
      const resultRef = await executor.execute(approval.payload, {
        approvalId: id,
        adminId: approver.id,
      });
      await this.prisma.client.adminApproval.update({
        where: { id },
        data: { status: 'EXECUTED', executedAt: new Date(), resultRef },
      });
      const auditId = await this.auditDecision('approved', approval, approver, note, resultRef);
      return { approvalId: id, status: 'EXECUTED', resultRef, auditLogId: auditId };
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      this.logger.error(`approval ${id} (${approval.kind}) failed to execute: ${reason}`);
      await this.fail(id, reason);
      throw error;
    }
  }

  async reject(
    id: string,
    rejector: AuthenticatedAdmin,
    note: string,
  ): Promise<ApprovalDecisionResult> {
    const approval = await this.prisma.client.adminApproval.findUnique({ where: { id } });
    if (!approval) throw new NotFoundError('approval', id);
    if (!this.mayApprove(approval.kind, rejector.roles)) {
      throw new ForbiddenError(`not authorized to decide ${approval.kind}`);
    }
    // The requester may withdraw their own request, which is not an approval. Anyone else
    // eligible may refuse it.
    const claimed = await this.prisma.client.adminApproval.updateMany({
      where: { id, status: 'PENDING' },
      data: { status: 'REJECTED', decidedByAdminId: null, decidedAt: new Date(), decisionNote: note },
    });
    if (claimed.count !== 1) throw new ApprovalStateError('this approval is no longer pending');

    const auditId = await this.auditDecision('rejected', approval, rejector, note, null);
    return { approvalId: id, status: 'REJECTED', resultRef: null, auditLogId: auditId };
  }

  private mayApprove(kind: ApprovalKind, roles: readonly AdminRole[]): boolean {
    if (roles.includes('ADMIN_SUPER')) return true;
    const executor = this.executors.get(kind);
    return executor ? executor.approverRoles.some((r) => roles.includes(r)) : false;
  }

  private async fail(id: string, reason: string): Promise<void> {
    await this.prisma.client.adminApproval.update({
      where: { id },
      data: { status: 'FAILED', failureReason: reason.slice(0, 500) },
    });
  }

  private async auditDecision(
    verb: 'approved' | 'rejected',
    approval: AdminApproval,
    admin: AuthenticatedAdmin,
    note: string,
    resultRef: string | null,
  ): Promise<string> {
    return this.audit.record({
      actorType: 'admin',
      actorId: admin.id,
      action: `approval.${verb}.${approval.kind.toLowerCase()}`,
      entityType: 'admin_approval',
      entityId: approval.id,
      payload: { note, resultRef, requestedBy: approval.requestedByAdminId },
    });
  }
}
