/**
 * The AML alert queue.
 *
 * An alert is an `AmlScreening` row whose decision needs a human: a potential match, a
 * confirmed one, or an ERROR (a screening outage is treated as a potential match, so it
 * lands here too rather than being silently waved through).
 *
 * Deciding an alert does more than annotate it. It resolves the transaction the alert
 * held:
 *   - CLEAR (a false positive) closes the held case; the sender already received an
 *     "under review" answer and no payment intent exists, so the transfer cannot resume
 *     and must be re-submitted.
 *   - CONFIRMED_MATCH terminates the transfer and blocks the user.
 */
import { Injectable } from '@nestjs/common';
import type { Prisma, ScreeningDecision } from '@prisma/client';
import {
  TX_STATUS,
  type AmlAlertDetail,
  type AmlAlertListItem,
  type AmlAlertQuery,
  type AmlDecisionRequest,
  type AmlDecisionResult,
  type Paginated,
  type UserBlockRequest,
  type UserBlockResult,
} from '@corridor/shared';
import { NotFoundError, ValidationError, type AuthenticatedAdmin } from '../../../common';
import { PrismaService } from '../../../infrastructure';
import { AuditService } from '../../audit/audit.service';
import { TransitionService } from '../../transaction-engine/fsm/transition.service';

/** Decisions that put a case in front of a person. */
const ALERT_DECISIONS: readonly ScreeningDecision[] = ['POTENTIAL_MATCH', 'CONFIRMED_MATCH', 'ERROR'];

@Injectable()
export class AmlService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly transitions: TransitionService,
  ) {}

  async list(query: AmlAlertQuery): Promise<Paginated<AmlAlertListItem>> {
    const limit = Math.min(query.limit ?? 25, 100);
    const where: Prisma.AmlScreeningWhereInput = {
      decision: query.decision ? query.decision : { in: [...ALERT_DECISIONS] },
      // Open cases only: a reviewed alert is history, reachable from the audit log.
      reviewedAt: null,
      isGating: true,
      ...(query.screeningType ? { type: query.screeningType } : {}),
      ...(query.minScore !== undefined ? { scoreBps: { gte: query.minScore * 100 } } : {}),
    };

    const rows = await this.prisma.client.amlScreening.findMany({
      where,
      include: { transaction: { select: { senderId: true } } },
      // Oldest first: the longest-waiting case is the most urgent.
      orderBy: { id: 'asc' },
      take: limit + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
    });

    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    return {
      items: page.map((row) => ({
        alertId: row.id,
        // A BENEFICIARY screening carries no user of its own; the sender is the user the
        // case is about, found through the transaction.
        userId: row.userId ?? row.transaction?.senderId ?? '',
        txId: row.txId,
        screeningType: row.type,
        decision: row.decision,
        score: Math.floor((row.scoreBps + 50) / 100),
        subjectName: row.subjectName,
        listsHit: row.listsHit,
        screenedAt: row.createdAt.toISOString(),
      })),
      nextCursor: hasMore ? (page[page.length - 1]?.id ?? null) : null,
      hasMore,
    };
  }

  async detail(alertId: string): Promise<AmlAlertDetail> {
    const row = await this.prisma.client.amlScreening.findUnique({
      where: { id: alertId },
      include: { transaction: { include: { sender: true } }, user: true },
    });
    if (!row) throw new NotFoundError('alert', alertId);

    const entries =
      row.matchedEntryIds.length === 0
        ? []
        : await this.prisma.client.sanctionsListEntry.findMany({
            where: { id: { in: row.matchedEntryIds } },
          });

    const sender = row.user ?? row.transaction?.sender ?? null;
    const history = await this.prisma.client.auditLog.findMany({
      where: { entityType: 'aml_screening', entityId: alertId },
      orderBy: { id: 'asc' },
    });
    const actorIds = [...new Set(history.map((h) => h.actorId).filter((x): x is string => !!x))];
    const actors = await this.prisma.client.adminUser.findMany({
      where: { id: { in: actorIds } },
      select: { id: true, email: true },
    });
    const emailOf = new Map(actors.map((a) => [a.id, a.email]));

    // Per-match similarity is not stored (only the best score is), so each match carries
    // the screening's score rather than an invented figure.
    const score = Math.floor((row.scoreBps + 50) / 100);

    return {
      alertId: row.id,
      userId: sender?.id ?? '',
      txId: row.txId,
      screeningType: row.type,
      decision: row.decision,
      score,
      subjectName: row.subjectName,
      // Only a SENDER's birth date and country are known; a beneficiary is a name and a
      // number, and showing blanks is more honest than guessing.
      subjectDateOfBirth:
        row.type === 'SENDER' && sender?.dateOfBirth
          ? sender.dateOfBirth.toISOString().slice(0, 10)
          : null,
      subjectCountry: row.type === 'SENDER' ? (sender?.countryOfResidence ?? null) : null,
      matches: entries.map((e) => ({
        list: e.list,
        matchedName: e.fullName,
        score,
        programme: e.program,
        externalRef: e.externalId,
      })),
      // Required for audit replay: the lists move, so without the version a past decision
      // cannot be re-derived.
      listVersion: row.listVersion ?? 'unknown',
      listVersionPublishedAt: (entries[0]?.fetchedAt ?? row.createdAt).toISOString(),
      screenedAt: row.createdAt.toISOString(),
      notes: history.map((h) => {
        const payload = (h.payload ?? {}) as { decision?: ScreeningDecision; note?: string };
        return {
          id: h.id,
          actorEmail: (h.actorId && emailOf.get(h.actorId)) || 'unknown',
          decision: payload.decision ?? row.decision,
          note: payload.note ?? '',
          createdAt: h.createdAt.toISOString(),
        };
      }),
    };
  }

  async decide(
    alertId: string,
    body: AmlDecisionRequest,
    admin: AuthenticatedAdmin,
  ): Promise<AmlDecisionResult> {
    return this.prisma.serializable(async (tx) => {
      const alert = await tx.amlScreening.findUnique({
        where: { id: alertId },
        include: { transaction: true },
      });
      if (!alert) throw new NotFoundError('alert', alertId);
      if (alert.reviewedAt !== null) {
        throw new ValidationError('this alert has already been decided', { alertId: ['decided'] });
      }

      await tx.amlScreening.update({
        where: { id: alertId },
        data: {
          reviewedByAdminId: admin.id,
          reviewedAt: new Date(),
          reviewDecision: body.decision,
          reviewNote: body.note,
        },
      });

      const senderId = alert.userId ?? alert.transaction?.senderId ?? null;
      let userStatus = senderId
        ? (await tx.user.findUniqueOrThrow({ where: { id: senderId } })).status
        : 'ACTIVE';

      const held = alert.transaction;
      if (held && held.status === TX_STATUS.COMPLIANCE_PENDING) {
        if (body.decision === 'CONFIRMED_MATCH') {
          await this.transitions.apply(
            {
              txId: held.id,
              from: TX_STATUS.COMPLIANCE_PENDING,
              to: TX_STATUS.COMPLIANCE_REJECTED,
              fsmVersion: held.fsmVersion,
              driver: 'ADMIN',
              reason: `alert ${alertId} confirmed by an analyst`,
              patch: {
                failureCode: 'COMPLIANCE_REJECTED',
                failureMessage: 'rejected by compliance',
                completedAt: new Date(),
              },
            },
            tx,
          );
          await tx.transaction.update({
            where: { id: held.id },
            data: { complianceStatus: 'REJECTED' },
          });
        } else {
          // False positive. The sender was told "under review" and holds no payment
          // intent, so the transfer cannot be resumed; it is closed and must be re-sent.
          await this.transitions.apply(
            {
              txId: held.id,
              from: TX_STATUS.COMPLIANCE_PENDING,
              to: TX_STATUS.PAYIN_FAILED,
              fsmVersion: held.fsmVersion,
              driver: 'ADMIN',
              reason: `alert ${alertId} cleared as a false positive; transfer must be re-submitted`,
              patch: {
                failureCode: 'REVIEW_CLEARED_RESUBMIT',
                failureMessage: 'review completed; please send again',
                completedAt: new Date(),
              },
            },
            tx,
          );
          await tx.transaction.update({
            where: { id: held.id },
            data: { complianceStatus: 'CLEAR' },
          });
        }
      }

      if (body.decision === 'CONFIRMED_MATCH' && senderId) {
        // The account itself is blocked, not just the transfer: a confirmed match on the
        // sender is a reason to stop all activity pending the compliance officer.
        const blocked = await tx.user.update({
          where: { id: senderId },
          data: {
            status: 'SUSPENDED',
            isBlocked: true,
            blockedReason: `confirmed sanctions match (alert ${alertId})`,
          },
        });
        userStatus = blocked.status;
      }

      const auditLogId = await this.audit.recordIn(tx, {
        actorType: 'admin',
        actorId: admin.id,
        action: 'aml.alert.decided',
        entityType: 'aml_screening',
        entityId: alertId,
        payload: { decision: body.decision, note: body.note, txId: alert.txId },
      });

      return { alertId, decision: body.decision, userStatus, auditLogId };
    });
  }

  /** Suspends or closes an account outside any alert, e.g. on a support escalation. */
  async blockUser(
    userId: string,
    body: UserBlockRequest,
    admin: AuthenticatedAdmin,
  ): Promise<UserBlockResult> {
    return this.prisma.serializable(async (tx) => {
      const existing = await tx.user.findUnique({ where: { id: userId } });
      if (!existing) throw new NotFoundError('user', userId);

      const updated = await tx.user.update({
        where: { id: userId },
        data: { status: body.status, isBlocked: true, blockedReason: body.reason },
      });
      // Their refresh tokens go with the account: a blocked user must not be able to
      // mint new access tokens for the remaining life of a session.
      await tx.refreshToken.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      const auditLogId = await this.audit.recordIn(tx, {
        actorType: 'admin',
        actorId: admin.id,
        action: 'user.blocked',
        entityType: 'user',
        entityId: userId,
        payload: { status: body.status, reason: body.reason, previous: existing.status },
      });
      return { userId, status: updated.status, auditLogId };
    });
  }
}
