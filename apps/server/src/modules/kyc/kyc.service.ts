/**
 * User-facing KYC: document upload and the Tier 2 request.
 *
 * Document bytes never transit this API and are never stored in Postgres
 * (architecture.md storage model). The flow is a handshake: the client asks for a
 * presigned URL, PUTs the bytes straight to object storage, then confirms. The database
 * holds only a storage key and a checksum, so a dump of it is not a bundle of identity
 * documents.
 */
import { Injectable, Logger } from '@nestjs/common';
import type { KycDocType } from '@prisma/client';
import {
  KYC_DOC_TYPE,
  type KycStatusResponse,
  type RequestTier2Request,
  type RequestUploadUrlRequest,
  type RequestUploadUrlResponse,
} from '@corridor/shared';
import { DomainError, NotFoundError, ValidationError, newId } from '../../common';
import { ERROR_CODE } from '@corridor/shared';
import { ObjectStorageService, PrismaService } from '../../infrastructure';

/** Any one of these satisfies the identity-document requirement. */
const IDENTITY_DOCS: readonly KycDocType[] = [
  KYC_DOC_TYPE.CNI,
  KYC_DOC_TYPE.PASSPORT,
  KYC_DOC_TYPE.RESIDENCE_PERMIT,
];

/** Tier 2 = an identity document + a liveness selfie (project-overview.md). */
const LIVENESS_DOC: KycDocType = KYC_DOC_TYPE.SELFIE_LIVENESS;

class KycPendingReviewError extends DomainError {
  readonly code = ERROR_CODE.KYC_PENDING_REVIEW;
  readonly httpStatus = 409;
  constructor() {
    super('a Tier 2 review is already in progress');
  }
}

@Injectable()
export class KycService {
  private readonly logger = new Logger(KycService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: ObjectStorageService,
  ) {}

  async requestUploadUrl(
    userId: string,
    body: RequestUploadUrlRequest,
  ): Promise<RequestUploadUrlResponse> {
    const documentId = newId();
    const storageKey = ObjectStorageService.kycKey(userId, documentId);

    await this.prisma.client.kycDocument.create({
      data: {
        id: documentId,
        userId,
        type: body.type,
        storageKey,
        sha256: body.sha256,
        mimeType: body.mimeType,
        sizeBytes: BigInt(body.sizeBytes),
        reviewStatus: 'UPLOADED',
      },
    });

    const presigned = await this.storage.presignUpload({
      storageKey,
      mimeType: body.mimeType,
      sizeBytes: body.sizeBytes,
      sha256Hex: body.sha256,
    });

    return {
      documentId,
      uploadUrl: presigned.url,
      method: 'PUT',
      headers: presigned.headers,
      expiresAt: presigned.expiresAt.toISOString(),
    };
  }

  /**
   * Confirms the bytes actually arrived, and that they are the bytes the client declared.
   *
   * A row existing proves nothing: the client may have asked for a URL and never used it,
   * or uploaded something else. `head` reports what is genuinely in storage, so the
   * recorded checksum is verified rather than trusted.
   */
  async confirmUpload(userId: string, documentId: string): Promise<void> {
    const doc = await this.prisma.client.kycDocument.findUnique({ where: { id: documentId } });
    if (!doc || doc.userId !== userId) throw new NotFoundError('document', documentId);

    const metadata = await this.storage.head(doc.storageKey);
    if (metadata === null) {
      throw new ValidationError('the file was not uploaded', { documentId: ['upload missing'] });
    }
    if (metadata.sizeBytes !== doc.sizeBytes) {
      await this.discard(doc.id, doc.storageKey);
      throw new ValidationError('the uploaded file does not match what was declared', {
        sizeBytes: ['size mismatch'],
      });
    }
    if (metadata.sha256 !== undefined && metadata.sha256 !== doc.sha256) {
      await this.discard(doc.id, doc.storageKey);
      throw new ValidationError('the uploaded file does not match what was declared', {
        sha256: ['checksum mismatch'],
      });
    }

    await this.prisma.client.kycDocument.update({
      where: { id: doc.id },
      data: { reviewStatus: 'UPLOADED', uploadedAt: new Date() },
    });
  }

  private async discard(id: string, storageKey: string): Promise<void> {
    this.logger.warn(`discarding mismatched KYC upload ${id}`);
    await this.storage.delete(storageKey);
    await this.prisma.client.kycDocument.delete({ where: { id } });
  }

  async status(userId: string): Promise<KycStatusResponse> {
    const user = await this.prisma.client.user.findUniqueOrThrow({
      where: { id: userId },
      select: { kycTier: true, kycStatus: true },
    });
    const documents = await this.prisma.client.kycDocument.findMany({
      where: { userId },
      orderBy: { id: 'desc' },
    });

    const usable = documents.filter(
      (d) => d.uploadedAt !== null && d.reviewStatus !== 'REJECTED',
    );
    const hasIdentity = usable.some((d) => IDENTITY_DOCS.includes(d.type));
    const hasLiveness = usable.some((d) => d.type === LIVENESS_DOC);

    const missing: KycDocType[] = [];
    // Offered as a choice in the UI: the first identity type stands for "any of them".
    if (!hasIdentity) missing.push(KYC_DOC_TYPE.CNI);
    if (!hasLiveness) missing.push(LIVENESS_DOC);

    return {
      tier: user.kycTier,
      status: user.kycStatus,
      documents: documents.map((d) => ({
        id: d.id,
        type: d.type,
        reviewStatus: d.reviewStatus,
        rejectionReason: d.rejectionReason,
        reviewedAt: d.reviewedAt?.toISOString() ?? null,
        createdAt: d.createdAt.toISOString(),
      })),
      missingDocumentTypes: missing,
      canRequestTier2:
        user.kycTier === 'TIER_1' && user.kycStatus !== 'PENDING' && hasIdentity && hasLiveness,
    };
  }

  /** Submits the uploaded documents for human review. */
  async requestTier2(userId: string, body: RequestTier2Request): Promise<KycStatusResponse> {
    const user = await this.prisma.client.user.findUniqueOrThrow({
      where: { id: userId },
      select: { kycTier: true, kycStatus: true },
    });
    if (user.kycStatus === 'PENDING') throw new KycPendingReviewError();

    const documents = await this.prisma.client.kycDocument.findMany({
      where: { userId, id: { in: body.documentIds }, uploadedAt: { not: null } },
    });
    // Ownership is part of the WHERE: documentIds naming another user's documents match
    // nothing, and the count check below rejects the submission.
    if (documents.length !== body.documentIds.length) {
      throw new ValidationError('some documents were not found or not fully uploaded', {
        documentIds: ['unknown or incomplete'],
      });
    }

    const hasIdentity = documents.some((d) => IDENTITY_DOCS.includes(d.type));
    const hasLiveness = documents.some((d) => d.type === LIVENESS_DOC);
    if (!hasIdentity || !hasLiveness) {
      throw new ValidationError('an identity document and a liveness selfie are required', {
        documentIds: ['identity document and selfie required'],
      });
    }

    await this.prisma.client.$transaction([
      this.prisma.client.kycDocument.updateMany({
        where: { id: { in: body.documentIds } },
        data: { reviewStatus: 'PENDING_REVIEW' },
      }),
      // The user stays at TIER_1 with their existing ceiling until a human approves.
      this.prisma.client.user.update({
        where: { id: userId },
        data: { kycStatus: 'PENDING' },
      }),
    ]);

    return this.status(userId);
  }
}
