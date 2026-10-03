/**
 * Redis connections.
 *
 * TWO separate connections, deliberately (architecture.md storage model):
 *   - `cache` (db 0): idempotency claims, Redlock, rate limiting, float cache.
 *   - `queue` (db 1): BullMQ only.
 *
 * Sharing one would mean a queue backlog could evict idempotency keys under memory
 * pressure. That would not be a correctness failure — the Postgres unique index on
 * `(scope, key)` is the truth — but it would turn every retry into a database round
 * trip at exactly the moment the system is already struggling.
 */
import { Inject, Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import Redis, { type RedisOptions } from 'ioredis';
import { APP_CONFIG, type AppConfig } from '../../config';

const BASE_OPTIONS: RedisOptions = {
  // BullMQ requires this, and for the cache connection it means a command issued
  // during a reconnect fails fast instead of queueing behind an outage.
  maxRetriesPerRequest: null,
  enableReadyCheck: true,
  lazyConnect: false,
};

@Injectable()
export class RedisService implements OnModuleDestroy {
  private readonly logger = new Logger(RedisService.name);
  readonly cache: Redis;
  readonly queue: Redis;

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    this.cache = new Redis(config.redis.url, { ...BASE_OPTIONS, connectionName: 'corridor-cache' });
    this.queue = new Redis(config.redis.queueUrl, {
      ...BASE_OPTIONS,
      connectionName: 'corridor-queue',
    });
    for (const [name, client] of [
      ['cache', this.cache],
      ['queue', this.queue],
    ] as const) {
      client.on('error', (err: Error) => {
        // Logged, never rethrown: Redis is an optimization. Losing it costs latency,
        // not correctness (see IdempotencyService).
        this.logger.warn(`redis[${name}] error: ${err.message}`);
      });
    }
  }

  async onModuleDestroy(): Promise<void> {
    await Promise.allSettled([this.cache.quit(), this.queue.quit()]);
  }

  async healthCheck(): Promise<boolean> {
    try {
      return (await this.cache.ping()) === 'PONG';
    } catch {
      return false;
    }
  }

  /**
   * `SET key value NX PX ttl`, returning whether we won the claim.
   * Returns `false` on a Redis failure, which makes the caller fall through to the
   * Postgres index — fail-open on the optimization, fail-closed on the truth.
   */
  async claim(key: string, value: string, ttlMs: number): Promise<boolean> {
    try {
      const res = await this.cache.set(key, value, 'PX', ttlMs, 'NX');
      return res === 'OK';
    } catch (error) {
      this.logger.warn(`claim(${key}) failed, deferring to Postgres: ${String(error)}`);
      return false;
    }
  }

  async get(key: string): Promise<string | null> {
    try {
      return await this.cache.get(key);
    } catch {
      return null;
    }
  }

  async set(key: string, value: string, ttlSeconds?: number): Promise<void> {
    try {
      if (ttlSeconds === undefined) await this.cache.set(key, value);
      else await this.cache.set(key, value, 'EX', ttlSeconds);
    } catch (error) {
      this.logger.warn(`set(${key}) failed: ${String(error)}`);
    }
  }

  async del(...keys: string[]): Promise<void> {
    if (keys.length === 0) return;
    try {
      await this.cache.del(...keys);
    } catch (error) {
      this.logger.warn(`del failed: ${String(error)}`);
    }
  }

  /** Fixed-window counter, used for OTP and velocity rate limits. */
  async incrementWindow(key: string, windowSeconds: number): Promise<number> {
    try {
      const pipeline = this.cache.multi();
      pipeline.incr(key);
      pipeline.expire(key, windowSeconds, 'NX');
      const result = await pipeline.exec();
      const first = result?.[0]?.[1];
      return typeof first === 'number' ? first : 0;
    } catch {
      // A rate limiter that cannot read its counter must not become a gate that
      // blocks every request; the authoritative velocity check is SQL-based.
      return 0;
    }
  }
}
