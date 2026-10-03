/**
 * Shared state for the stub provider adapters.
 *
 * A real payment provider keeps its own state: Stripe remembers an intent whichever of
 * our processes asks about it. The stubs must behave the same way, and in-process maps do
 * not. The API process authorizes an intent, but capture and void run in the WORKER
 * process, which would answer "unknown intent" for something the API just created.
 *
 * Uses the raw Redis client rather than `RedisService`, because that wrapper swallows
 * errors on purpose (the idempotency cache is fail-open). A stub that silently lost its
 * state would make tests pass or fail for reasons unrelated to what they assert, so
 * errors here are allowed to surface.
 *
 * BigInt is not representable in JSON, so values are round-tripped with an explicit
 * reviver and replacer instead of being cast.
 */
import { Injectable } from '@nestjs/common';
import { RedisService } from './redis.service';

/** Long enough to outlive a test run or a dev session; short enough not to accumulate. */
const TTL_SECONDS = 24 * 60 * 60;

const BIGINT_TAG = '__bigint__';

function replacer(_key: string, value: unknown): unknown {
  return typeof value === 'bigint' ? { [BIGINT_TAG]: value.toString() } : value;
}

function reviver(_key: string, value: unknown): unknown {
  if (value !== null && typeof value === 'object' && BIGINT_TAG in value) {
    return BigInt((value as Record<string, string>)[BIGINT_TAG] ?? '0');
  }
  return value;
}

@Injectable()
export class StubStateStore {
  constructor(private readonly redis: RedisService) {}

  async get<T>(key: string): Promise<T | null> {
    const raw = await this.redis.cache.get(`stub:${key}`);
    return raw === null ? null : (JSON.parse(raw, reviver) as T);
  }

  async set<T>(key: string, value: T): Promise<void> {
    await this.redis.cache.set(`stub:${key}`, JSON.stringify(value, replacer), 'EX', TTL_SECONDS);
  }
}
