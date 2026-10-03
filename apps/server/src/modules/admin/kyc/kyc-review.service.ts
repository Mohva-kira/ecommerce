/**
 * The KYC review queue.
 *
 * A reviewer reads identity documents, so every access is audited and the audit row is
 * part of the act: `viewUrl` writes the audit entry BEFORE handing back the URL, and if
 * the audit write fails the URL is not issued. An audit trail that can silently miss a
 * document read is not an audit trail.
 */
import { Injectable } from '@nestjs/common';
import type { KycTier, Prisma } from '@prisma/client';
import {
  DEFAULT_TIER_CEILING_XOF,
  KYC_TIER,
  toMinorUnits,
  type KycApproveRequest,
  type KycDecisionResult,
  type KycDocumentViewUrl,
  type KycRejectRequest,
  type KycReviewDetail,
  type KycReviewListItem,
  type KycReviewQuery,
  type KycTierChangeRequest,
  type Paginated,
} from '@corridor/shared';
import {
  NotFoundError,
  ValidationError,
  type AuthenticatedAdmin,
} from '../../../common';
import { ObjectStorageService, PrismaService } from '../../../infrastructure';
import { CeilingService } from '../../compliance';
import { AuditService } from '../../audit/audit.service';

/** A short-lived link: long enough to open the document, short enough to be useless later. */
const VIEW_URL_TTL_SECONDS = 120;

@Injectable()
export class KycReviewService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: ObjectStorageService,
    private readonly audit: AuditService,
    private readonly ceiling: CeilingService,
  ) {}

  async list(query: KycReviewQuery): Promise<Paginated<KycReviewListItem>> {
    const limit = Math.min(query.limit ?? 25, 100);
    const reviewStatus = query.reviewStatus ?? 'PENDING_REVIEW';

    // Users, not documents: one row per person awaiting review, however many documents
    // they uploaded. Paginating documents and grouping afterwards would duplicate people
    // across pages.
    const users = await this.prisma.client.user.findMany({
      where: {
        kycDocuments: { some: { reviewStatus } },
        ...(query.tier ? { kycTier: query.tier } : {}),
      },
      include: { kycDocuments: { where: { reviewStatus }, orderBy: { id: 'asc' } } },
      // Oldest first: UUIDv7 ids sort by creation time, so ascending is "longest waiting".
      orderBy: { id: 'asc' },
      take: limit + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
    });

    const hasMore = users.length > limit;
    const page = hasMore ? users.slice(0, limit) : users;
    const now = Date.now();

    return {
      items: page.map((user) => {
        const submitted = user.kycDocuments[0]?.createdAt ?? user.createdAt;
        return {
          userId: user.id,
          phoneE164: user.phoneE164,
          fullName: KycReviewService.fullName(user.firstName, user.lastName),
          currentTier: user.kycTier,
          requestedTier: KYC_TIER.TIER_2,
          kycStatus: user.kycStatus,
          reviewStatus,
          documentCount: user.kycDocuments.length,
          submittedAt: submitted.toISOString(),
          waitingSeconds: Math.max(0, Math.floor((now - submitted.getTime()) / 1_000)),
        };
      }),
      nextCursor: hasMore ? (page[page.length - 1]?.id ?? null) : null,
      hasMore,
    };
  }

  async detail(userId: string): Promise<KycReviewDetail> {
    const user = await this.prisma.client.user.findUnique({
      where: { id: userId },
      include: { kycDocuments: { orderBy: { id: 'asc' } } },
    });
    if (!user) throw new NotFoundError('user', userId);

    const state = await this.ceiling.state(user.id, user.kycTier);
    const pending = user.kycDocuments.filter((d) => d.reviewStatus === 'PENDING_REVIEW');
    const submitted = (pending[0] ?? user.kycDocuments[0])?.createdAt ?? user.createdAt;

    const history = await this.prisma.client.auditLog.findMany({
      where: { entityType: 'user', entityId: userId, action: { startsWith: 'kyc.' } },
      orderBy: { id: 'desc' },
      take: 20,
    });
    const actorIds = [...new Set(history.map((h) => h.actorId).filter((x): x is string => !!x))];
    const actors = await this.prisma.client.adminUser.findMany({
      where: { id: { in: actorIds } },
      select: { id: true, email: true },
    });
    const emailOf = new Map(actors.map((a) => [a.id, a.email]));

    return {
      userId: user.id,
      phoneE164: user.phoneE164,
      email: user.email,
      firstName: user.firstName,
      lastName: user.lastName,
      dateOfBirth: user.dateOfBirth ? user.dateOfBirth.toISOString().slice(0, 10) : null,
      countryOfResidence: user.countryOfResidence,
      status: user.status,
      currentTier: user.kycTier,
      requestedTier: KYC_TIER.TIER_2,
      kycStatus: user.kycStatus,
      reviewStatus: pending.length > 0 ? 'PENDING_REVIEW' : (user.kycDocuments.at(-1)?.reviewStatus ?? 'UPLOADED'),
      submittedAt: submitted.toISOString(),
      documents: user.kycDocuments.map((d) => ({
        documentId: d.id,
        docType: d.type,
        reviewStatus: d.reviewStatus,
        mimeType: d.mimeType,
        sizeBytes: Number(d.sizeBytes),
        uploadedAt: (d.uploadedAt ?? d.createdAt).toISOString(),
      })),
      ceilingLimitXofUnits: toMinorUnits(state.limitXofUnits),
      ceilingUsedXofUnits: toMinorUnits(state.usedXofUnits),
      previousDecisions: history.map((h) => {
        const payload = (h.payload ?? {}) as { reason?: string; note?: string; justification?: string };
        return {
          id: h.id,
          decision: h.action.endsWith('approved')
            ? ('APPROVED' as const)
            : h.action.endsWith('rejected')
              ? ('REJECTED' as const)
              : ('TIER_CHANGED' as const),
          reason: payload.reason ?? payload.note ?? payload.justification ?? '',
          actorEmail: (h.actorId && emailOf.get(h.actorId)) || 'unknown',
          decidedAt: h.createdAt.toISOString(),
        };
      }),
    };
  }

  /**
   * Issues a presigned read URL for ONE document view.
   *
   * Audited first and unconditionally, with the reviewer's identity. The audit row id is
   * returned so the UI can show that this exact view was recorded.
   */
  async viewUrl(documentId: string, admin: AuthenticatedAdmin, ip: string | null): Promise<KycDocumentViewUrl> {
    const doc = await this.prisma.client.kycDocument.findUnique({ where: { id: documentId } });
    if (!doc || doc.uploadedAt === null) throw new NotFoundError('document', documentId);

    const auditLogId = await this.audit.record({
      actorType: 'admin',
      actorId: admin.id,
      action: 'kyc.document.viewed',
      entityType: 'user',
      entityId: doc.userId,
      ipAddress: ip,
      payload: { documentId, docType: doc.type },
    });

    const { url, expiresAt } = await this.storage.presignDownload(doc.storageKey, VIEW_URL_TTL_SECONDS);
    return { documentId, url, expiresAt: expiresAt.toISOString(), mimeType: doc.mimeType, auditLogId };
  }

  async approve(userId: string, body: KycApproveRequest, admin: AuthenticatedAdmin): Promise<KycDecisionResult> {
    return this.prisma.serializable(async (tx) => {
      const user = await this.requirePending(userId, tx);
      if (body.grantedTier === KYC_TIER.TIER_0) {
        throw new ValidationError('a review cannot grant TIER_0', { grantedTier: ['invalid'] });
      }

      await tx.kycDocument.updateMany({
        where: { userId, reviewStatus: 'PENDING_REVIEW' },
        data: { reviewStatus: 'APPROVED', reviewedByAdminId: admin.id, reviewedAt: new Date(), rejectionReason: null },
      });
      const updated = await tx.user.update({
        where: { id: userId },
        data: { kycTier: body.grantedTier, kycStatus: 'APPROVED' },
      });
      const auditLogId = await this.audit.recordIn(tx, {
        actorType: 'admin',
        actorId: admin.id,
        action: 'kyc.review.approved',
        entityType: 'user',
        entityId: userId,
        payload: { grantedTier: body.grantedTier, previousTier: user.kycTier, note: body.note },
      });
      return { userId, kycStatus: updated.kycStatus, tier: updated.kycTier, auditLogId };
    });
  }

  async reject(userId: string, body: KycRejectRequest, admin: AuthenticatedAdmin): Promise<KycDecisionResult> {
    return this.prisma.serializable(async (tx) => {
      const user = await this.requirePending(userId, tx);

      // An empty list means "reject the whole submission"; naming documents rejects only
      // those, which lets a reviewer send back one blurry photo without discarding the
      // rest of the file.
      await tx.kycDocument.updateMany({
        where: {
          userId,
          reviewStatus: 'PENDING_REVIEW',
          ...(body.rejectedDocumentIds.length > 0 ? { id: { in: [...body.rejectedDocumentIds] } } : {}),
        },
        data: {
          reviewStatus: 'REJECTED',
          reviewedByAdminId: admin.id,
          reviewedAt: new Date(),
          rejectionReason: body.reason,
        },
      });
      // The tier is NOT lowered: a rejected Tier 2 application leaves the user at the
      // Tier 1 they already had.
      const updated = await tx.user.update({ where: { id: userId }, data: { kycStatus: 'REJECTED' } });
      const auditLogId = await this.audit.recordIn(tx, {
        actorType: 'admin',
        actorId: admin.id,
        action: 'kyc.review.rejected',
        entityType: 'user',
        entityId: userId,
        payload: { reason: body.reason, documentIds: body.rejectedDocumentIds, tier: user.kycTier },
      });
      return { userId, kycStatus: updated.kycStatus, tier: updated.kycTier, auditLogId };
    });
  }

  /** Moves a regulatory ceiling by hand, so a written justification is mandatory. */
  async changeTier(userId: string, body: KycTierChangeRequest, admin: AuthenticatedAdmin): Promise<KycDecisionResult> {
    return this.prisma.serializable(async (tx) => {
      const user = await tx.user.findUnique({ where: { id: userId } });
      if (!user) throw new NotFoundError('user', userId);
      if (user.kycTier === body.targetTier) {
        throw new ValidationError('the user is already at that tier', { targetTier: ['unchanged'] });
      }
      const updated = await tx.user.update({
        where: { id: userId },
        data: { kycTier: body.targetTier },
      });
      const auditLogId = await this.audit.recordIn(tx, {
        actorType: 'admin',
        actorId: admin.id,
        action: 'kyc.tier.changed',
        entityType: 'user',
        entityId: userId,
        payload: {
          from: user.kycTier,
          to: body.targetTier,
          justification: body.justification,
          // Recorded so a later audit can see what limit change this actually was.
          newCeilingXof: DEFAULT_TIER_CEILING_XOF[body.targetTier].toString(),
        },
      });
      return { userId, kycStatus: updated.kycStatus, tier: updated.kycTier, auditLogId };
    });
  }

  private async requirePending(userId: string, tx: Prisma.TransactionClient) {
    const user = await tx.user.findUnique({ where: { id: userId } });
    if (!user) throw new NotFoundError('user', userId);
    const pending = await tx.kycDocument.count({
      where: { userId, reviewStatus: 'PENDING_REVIEW' },
    });
    if (pending === 0) {
      throw new ValidationError('there is no submission awaiting review for this user', {
        userId: ['nothing pending'],
      });
    }
    return user;
  }

  private static fullName(first: string | null, last: string | null): string | null {
    const name = [first, last].filter(Boolean).join(' ').trim();
    return name === '' ? null : name;
  }

  /** Exposed for the admin tier selector. */
  static tiers(): readonly KycTier[] {
    return Object.values(KYC_TIER);
  }
}
