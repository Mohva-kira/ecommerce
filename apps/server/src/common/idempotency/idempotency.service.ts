/**
 * Idempotency — architecture.md invariant #1.
 *
 * SEMANTICS, in one sentence: Redis is an optimization, the Postgres unique index
 * on `(scope, key)` is the truth. If Redis is unavailable we lose latency, not
 * correctness. The inverse design — trusting Redis — would mean a key eviction
 * causes a double card debit, which is the single worst failure this system can
 * have.
 *
 * Outcomes:
 *   - fresh key                -> CLAIMED, the handler runs
 *   - completed key, same body -> REPLAY, the stored status + body byte-for-byte
 *   - in-flight key            -> IN_PROGRESS -> 409 + Retry-After. We do NOT block
 *                                 and wait: holding an HTTP request open through a
 *                                 3DS flow invites thundering-herd timeouts, so the
 *                                 client polls the transaction instead.
 *   - same key, different body -> MISMATCH -> 422
 *
 * A 5xx is NEVER cached: the record is deleted so the client may retry. Caching a
 * failure would permanently poison the key for a transfer that never happened.
 */
import { Inject, Injectable, Logger } from '@nestjs/common';
import { IDEM_STATUS } from '@corridor/shared';
import { Prisma } from '@prisma/client';
import { APP_CONFIG, type AppConfig } from '../../config';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { RedisService } from '../../infrastructure/redis/redis.service';
import { RedlockService } from '../../infrastructure/redis/redlock.service';
import { newId } from '../ids/uuid';

/** TTLs. The in-flight Postgres TTL is long on purpose: it self-heals a worker
 *  that crashed mid-request, because the sweep can then reclaim the row. */
export const IDEMPOTENCY_TTL = {
  IN_FLIGHT_REDIS_MS: 60_000,
  IN_FLIGHT_POSTGRES_SECONDS: 24 * 3_600,
  COMPLETED_REDIS_SECONDS: 24 * 3_600,
  COMPLETED_POSTGRES_SECONDS: 7 * 24 * 3_600,
  REDLOCK_LEASE_MS: 10_000,
} as const;

export interface StoredResponse {
  readonly status: number;
  readonly body: unknown;
  readonly resourceId: string | null;
}

export type ClaimResult =
  | { readonly kind: 'CLAIMED'; readonly recordId: string }
  | { readonly kind: 'REPLAY'; readonly response: StoredResponse }
  | { readonly kind: 'IN_PROGRESS'; readonly retryAfterSeconds: number }
  | { readonly kind: 'MISMATCH' };

@Injectable()
export class IdempotencyService {
  private readonly logger = new Logger(IdempotencyService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly redlock: RedlockService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  private redisKey(scope: string, key: string): string {
    return `idem:${scope}:${key}`;
  }

  /**
   * Attempts to claim the key. The Redis `SET NX` is a fast path that absorbs the
   * common burst (double-tap, retry on a flaky connection) without touching
   * Postgres; the Postgres insert is what actually decides, because its unique
   * index is the only thing that survives a Redis restart.
   */
  async claim(input: {
    scope: string;
    key: string;
    requestHash: string;
  }): Promise<ClaimResult> {
    const { scope, key, requestHash } = input;
    const rKey = this.redisKey(scope, key);

    // Fast path: a completed response cached in Redis needs no database round trip.
    const cached = await this.redis.get(`${rKey}:done`);
    if (cached !== null) {
      const parsed = this.parseCached(cached);
      if (parsed !== null) {
        if (parsed.requestHash !== requestHash) return { kind: 'MISMATCH' };
        return { kind: 'REPLAY', response: parsed.response };
      }
    }

    // The Redlock serialises concurrent claimers of the same key so they do not all
    // stampede the unique index. Losing the lock is not an error: we fall through to
    // the insert, whose unique violation handles the race correctly anyway.
    const lock = await this.redlock.acquire(`idem:${scope}:${key}`, {
      ttlMs: IDEMPOTENCY_TTL.REDLOCK_LEASE_MS,
      waitMs: 0,
    });

    try {
      const now = new Date();
      const recordId = newId();
      try {
        await this.prisma.client.idempotencyRecord.create({
          data: {
            id: recordId,
            scope,
            key,
            status: IDEM_STATUS.IN_FLIGHT,
            requestHash,
            expiresAt: new Date(
              now.getTime() + IDEMPOTENCY_TTL.IN_FLIGHT_POSTGRES_SECONDS * 1_000,
            ),
          },
        });
        await this.redis.claim(`${rKey}:lock`, recordId, IDEMPOTENCY_TTL.IN_FLIGHT_REDIS_MS);
        return { kind: 'CLAIMED', recordId };
      } catch (error) {
        if (!PrismaService.isUniqueViolation(error)) throw error;
        // Someone else owns the key. Read what they did with it.
        return this.inspectExisting(scope, key, requestHash);
      }
    } finally {
      if (lock !== null) await lock.release();
    }
  }

  private async inspectExisting(
    scope: string,
    key: string,
    requestHash: string,
  ): Promise<ClaimResult> {
    const existing = await this.prisma.client.idempotencyRecord.findUnique({
      where: { scope_key: { scope, key } },
    });
    if (existing === null) {
      // The row vanished between the failed insert and this read (a concurrent 5xx
      // cleanup). Treating that as in-progress makes the client retry, which is the
      // safe reading.
      return { kind: 'IN_PROGRESS', retryAfterSeconds: 1 };
    }
    if (existing.requestHash !== requestHash) return { kind: 'MISMATCH' };

    if (existing.status === IDEM_STATUS.COMPLETED && existing.responseStatus !== null) {
      return {
        kind: 'REPLAY',
        response: {
          status: existing.responseStatus,
          body: existing.responseBody,
          resourceId: existing.resourceId,
        },
      };
    }

    // IN_FLIGHT. If the claim is older than the Postgres TTL it belongs to a crashed
    // worker; the maintenance sweep reclaims it rather than this request, so that
    // reclaiming is a single auditable code path.
    return { kind: 'IN_PROGRESS', retryAfterSeconds: 2 };
  }

  /** Persists a successful (2xx/3xx/4xx) response for byte-for-byte replay. */
  async complete(input: {
    scope: string;
    key: string;
    status: number;
    body: unknown;
    resourceId?: string | null;
  }): Promise<void> {
    const { scope, key, status, body } = input;
    const completedAt = new Date();
    const expiresAt = new Date(
      completedAt.getTime() + IDEMPOTENCY_TTL.COMPLETED_POSTGRES_SECONDS * 1_000,
    );
    const record = await this.prisma.client.idempotencyRecord.update({
      where: { scope_key: { scope, key } },
      data: {
        status: IDEM_STATUS.COMPLETED,
        responseStatus: status,
        responseBody: (body ?? null) as Prisma.InputJsonValue,
        resourceId: input.resourceId ?? null,
        completedAt,
        expiresAt,
      },
    });
    await this.redis.set(
      `${this.redisKey(scope, key)}:done`,
      JSON.stringify({
        requestHash: record.requestHash,
        response: { status, body: body ?? null, resourceId: input.resourceId ?? null },
      }),
      IDEMPOTENCY_TTL.COMPLETED_REDIS_SECONDS,
    );
    await this.redis.del(`${this.redisKey(scope, key)}:lock`);
  }

  /**
   * Releases the claim after a server error.
   *
   * The record is DELETED rather than marked FAILED: a 5xx means we do not know
   * whether the operation took effect, and the client must be free to retry with the
   * same key so the unique index can dedupe properly. Keeping a FAILED row would
   * poison the key forever for a transfer that may never have happened.
   */
  async release(scope: string, key: string): Promise<void> {
    try {
      await this.prisma.client.idempotencyRecord.deleteMany({ where: { scope, key } });
    } catch (error) {
      this.logger.error(`failed to release idempotency claim ${scope}:${key}: ${String(error)}`);
    }
    await this.redis.del(
      `${this.redisKey(scope, key)}:lock`,
      `${this.redisKey(scope, key)}:done`,
    );
  }

  /** Attaches the created resource id, so a replay can be correlated in the admin UI. */
  async attachResource(scope: string, key: string, resourceId: string): Promise<void> {
    await this.prisma.client.idempotencyRecord.updateMany({
      where: { scope, key },
      data: { resourceId },
    });
  }

  /**
   * Maintenance sweep: drops expired records. An IN_FLIGHT row past its TTL belonged
   * to a crashed worker — removing it lets the client retry instead of being told
   * "in progress" forever.
   */
  async sweepExpired(now = new Date()): Promise<number> {
    const { count } = await this.prisma.client.idempotencyRecord.deleteMany({
      where: { expiresAt: { lt: now } },
    });
    if (count > 0) this.logger.log(`swept ${count} expired idempotency records`);
    return count;
  }

  private parseCached(
    raw: string,
  ): { requestHash: string; response: StoredResponse } | null {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (
        typeof parsed !== 'object' ||
        parsed === null ||
        !('requestHash' in parsed) ||
        !('response' in parsed)
      ) {
        return null;
      }
      const { requestHash, response } = parsed as {
        requestHash: unknown;
        response: unknown;
      };
      if (typeof requestHash !== 'string' || typeof response !== 'object' || response === null) {
        return null;
      }
      const r = response as { status?: unknown; body?: unknown; resourceId?: unknown };
      if (typeof r.status !== 'number') return null;
      return {
        requestHash,
        response: {
          status: r.status,
          body: r.body ?? null,
          resourceId: typeof r.resourceId === 'string' ? r.resourceId : null,
        },
      };
    } catch {
      return null;
    }
  }

  /** Exposed for the health endpoint and tests. */
  get holdTtlSeconds(): number {
    return this.config.compliance.holdTtlSeconds;
  }
}
