/**
 * Distributed lock over the cache Redis connection (NOT the BullMQ one).
 *
 * This is the single-instance Redlock variant: acquire with `SET NX PX`, release
 * only if the stored token still matches (via Lua, so check-and-delete is atomic —
 * a plain GET-then-DEL can delete a lock that expired and was re-acquired by
 * someone else in between). The lease is short and auto-extended while the critical
 * section runs, so a process that dies does not hold the lock for the whole
 * operation timeout.
 *
 * Importantly, no financial invariant depends on this lock. Correctness comes from
 * the Postgres unique indexes and the advisory lock in the ceiling check; Redlock
 * only stops two workers from doing redundant work at the same time.
 */
import { Injectable, Logger } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { RedisService } from './redis.service';

/** Release only if we still own it. */
const RELEASE_SCRIPT = `
if redis.call("GET", KEYS[1]) == ARGV[1] then
  return redis.call("DEL", KEYS[1])
else
  return 0
end`;

/** Extend only if we still own it. */
const EXTEND_SCRIPT = `
if redis.call("GET", KEYS[1]) == ARGV[1] then
  return redis.call("PEXPIRE", KEYS[1], ARGV[2])
else
  return 0
end`;

export interface Lock {
  readonly key: string;
  readonly token: string;
  release(): Promise<void>;
}

export interface LockOptions {
  /** Lease length. Default 10s, matching the idempotency claim semantics. */
  readonly ttlMs?: number;
  /** How long to keep retrying the acquisition before giving up. */
  readonly waitMs?: number;
  /** Delay between attempts. */
  readonly retryDelayMs?: number;
}

@Injectable()
export class RedlockService {
  private readonly logger = new Logger(RedlockService.name);
  private static readonly DEFAULT_TTL_MS = 10_000;

  constructor(private readonly redis: RedisService) {}

  async acquire(key: string, options: LockOptions = {}): Promise<Lock | null> {
    const ttlMs = options.ttlMs ?? RedlockService.DEFAULT_TTL_MS;
    const waitMs = options.waitMs ?? 0;
    const retryDelayMs = options.retryDelayMs ?? 50;
    const token = randomBytes(16).toString('hex');
    const namespaced = `lock:${key}`;
    const deadline = Date.now() + waitMs;

    for (;;) {
      if (await this.redis.claim(namespaced, token, ttlMs)) {
        return {
          key: namespaced,
          token,
          release: () => this.release(namespaced, token),
        };
      }
      if (Date.now() >= deadline) return null;
      await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
    }
  }

  private async release(key: string, token: string): Promise<void> {
    try {
      await this.redis.cache.eval(RELEASE_SCRIPT, 1, key, token);
    } catch (error) {
      // The lease expires on its own; a failed release costs at most ttlMs.
      this.logger.warn(`release(${key}) failed: ${String(error)}`);
    }
  }

  private async extend(key: string, token: string, ttlMs: number): Promise<boolean> {
    try {
      const res = await this.redis.cache.eval(EXTEND_SCRIPT, 1, key, token, String(ttlMs));
      return res === 1;
    } catch {
      return false;
    }
  }

  /**
   * Runs `fn` while holding the lock, auto-extending the lease at half the TTL.
   * Returns `null` when the lock could not be taken, so the caller decides whether
   * that is a 409 or a no-op — it is never silently treated as success.
   */
  async withLock<T>(
    key: string,
    fn: () => Promise<T>,
    options: LockOptions = {},
  ): Promise<{ acquired: true; value: T } | { acquired: false; value?: undefined }> {
    const ttlMs = options.ttlMs ?? RedlockService.DEFAULT_TTL_MS;
    const lock = await this.acquire(key, options);
    if (lock === null) return { acquired: false };

    const timer = setInterval(() => {
      void this.extend(lock.key, lock.token, ttlMs);
    }, Math.max(1_000, Math.floor(ttlMs / 2)));

    try {
      return { acquired: true, value: await fn() };
    } finally {
      clearInterval(timer);
      await lock.release();
    }
  }
}
