/**
 * S3-compatible object storage for KYC documents (MinIO locally).
 *
 * The document BYTES NEVER TRANSIT THE API and are never stored in Postgres
 * (architecture.md storage model): the client PUTs straight to storage with a
 * presigned URL, and the database keeps only `storageKey` + `sha256` + `mimeType` +
 * `sizeBytes`. A database dump must not be a bundle of identity documents.
 *
 * Download URLs are short-lived and every issuance is `AuditLog`'d by the admin
 * controller, which is what project-overview.md means by "chaque consultation etant
 * auditee".
 */
import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { APP_CONFIG, type AppConfig } from '../../config';

export interface PresignedUpload {
  readonly url: string;
  readonly method: 'PUT';
  readonly headers: Readonly<Record<string, string>>;
  readonly storageKey: string;
  readonly expiresAt: Date;
}

export interface ObjectMetadata {
  readonly sizeBytes: bigint;
  readonly contentType: string | undefined;
  readonly sha256: string | undefined;
}

@Injectable()
export class ObjectStorageService {
  private readonly logger = new Logger(ObjectStorageService.name);
  private readonly s3: S3Client;

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {
    this.s3 = new S3Client({
      region: config.storage.region,
      endpoint: config.storage.endpoint,
      // MinIO serves path-style; AWS accepts it too, so one setting covers both.
      forcePathStyle: true,
      credentials: {
        accessKeyId: config.storage.accessKey,
        secretAccessKey: config.storage.secretKey,
      },
    });
  }

  /**
   * Key layout: `kyc/{userId}/{documentId}`.
   *
   * The user id is in the path so an accidental cross-user read is visible in access
   * logs, and the document id (a UUIDv7) makes the key unguessable.
   */
  static kycKey(userId: string, documentId: string): string {
    return `kyc/${userId}/${documentId}`;
  }

  async presignUpload(input: {
    storageKey: string;
    mimeType: string;
    sizeBytes: number;
    /** Base64 of the client-computed sha256, enforced by S3 itself. */
    sha256Hex: string;
  }): Promise<PresignedUpload> {
    const ttl = this.config.storage.presignTtlSeconds;
    const checksumSha256 = Buffer.from(input.sha256Hex, 'hex').toString('base64');
    const command = new PutObjectCommand({
      Bucket: this.config.storage.bucket,
      Key: input.storageKey,
      ContentType: input.mimeType,
      ContentLength: input.sizeBytes,
      // Storage-side verification: a client that uploads different bytes than it
      // declared gets a 400 from S3, so the recorded sha256 cannot lie.
      ChecksumSHA256: checksumSha256,
    });
    const url = await getSignedUrl(this.s3, command, { expiresIn: ttl });
    return {
      url,
      method: 'PUT',
      headers: {
        'content-type': input.mimeType,
        'content-length': String(input.sizeBytes),
        'x-amz-checksum-sha256': checksumSha256,
      },
      storageKey: input.storageKey,
      expiresAt: new Date(Date.now() + ttl * 1_000),
    };
  }

  /** Short-lived read URL for an admin reviewer. Issuance is audited by the caller. */
  async presignDownload(storageKey: string, ttlSeconds?: number): Promise<{ url: string; expiresAt: Date }> {
    const ttl = ttlSeconds ?? this.config.storage.presignTtlSeconds;
    const url = await getSignedUrl(
      this.s3,
      new GetObjectCommand({ Bucket: this.config.storage.bucket, Key: storageKey }),
      { expiresIn: ttl },
    );
    return { url, expiresAt: new Date(Date.now() + ttl * 1_000) };
  }

  /** Confirms an upload landed and reports what actually arrived. */
  async head(storageKey: string): Promise<ObjectMetadata | null> {
    try {
      const res = await this.s3.send(
        new HeadObjectCommand({ Bucket: this.config.storage.bucket, Key: storageKey }),
      );
      return {
        sizeBytes: BigInt(res.ContentLength ?? 0),
        contentType: res.ContentType,
        sha256:
          res.ChecksumSHA256 === undefined
            ? undefined
            : Buffer.from(res.ChecksumSHA256, 'base64').toString('hex'),
      };
    } catch (error) {
      this.logger.warn(`head(${storageKey}) failed: ${String(error)}`);
      return null;
    }
  }

  /** RGPD erasure of the bytes. The metadata row is retained under legal hold. */
  async delete(storageKey: string): Promise<void> {
    await this.s3.send(
      new DeleteObjectCommand({ Bucket: this.config.storage.bucket, Key: storageKey }),
    );
  }

  async healthCheck(): Promise<boolean> {
    try {
      await this.s3.send(
        new HeadObjectCommand({ Bucket: this.config.storage.bucket, Key: '__healthz__' }),
      );
      return true;
    } catch (error) {
      // A 404 proves the bucket is reachable and we are authenticated, which is all
      // the readiness probe needs to know.
      const name = error instanceof Error ? error.name : '';
      return name === 'NotFound' || name === 'NoSuchKey';
    }
  }
}
