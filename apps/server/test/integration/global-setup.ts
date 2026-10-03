/**
 * Throwaway Postgres + Redis for the integration and e2e suites.
 *
 * The invariants worth testing live IN the database: the ledger triggers, the revoked
 * privileges, the deferred balance constraint, the 2PC ordering CHECK. A mock cannot
 * prove any of them, so these suites run against real Postgres, migrated with the exact
 * SQL that ships.
 *
 * Two roles matter and both are exercised:
 *   - `postgres` (superuser) runs the migrations, like `app_migrator` would in CI.
 *   - `app_runtime` is what the application connects as, and what the immutability tests
 *     must use: a superuser bypasses privilege checks, so asserting "UPDATE is refused"
 *     as a superuser would prove only the trigger and leave the revoked privileges
 *     untested.
 */
import { execSync } from 'node:child_process';
import path from 'node:path';
import { PostgreSqlContainer } from '@testcontainers/postgresql';
import { RedisContainer } from '@testcontainers/redis';

interface Containers {
  postgres: Awaited<ReturnType<PostgreSqlContainer['start']>>;
  redis: Awaited<ReturnType<RedisContainer['start']>>;
}

declare global {
  // eslint-disable-next-line no-var
  var __CORRIDOR_CONTAINERS__: Containers | undefined;
}

export default async function globalSetup(): Promise<void> {
  const postgres = await new PostgreSqlContainer('postgres:16-alpine')
    .withDatabase('corridor_test')
    .withUsername('postgres')
    .withPassword('postgres')
    .start();
  const redis = await new RedisContainer('redis:7-alpine').start();

  const host = postgres.getHost();
  const port = postgres.getPort();
  const superUrl = `postgresql://postgres:postgres@${host}:${port}/corridor_test?schema=public`;
  // The password is the one the migration creates the role with.
  const runtimeUrl = `postgresql://app_runtime:app_runtime_dev_secret@${host}:${port}/corridor_test?schema=public`;

  const serverRoot = path.resolve(__dirname, '..', '..');
  execSync('npx prisma migrate deploy', {
    cwd: serverRoot,
    env: { ...process.env, MIGRATION_DATABASE_URL: superUrl, DATABASE_URL: runtimeUrl },
    stdio: 'pipe',
  });

  const redisUrl = `redis://${redis.getHost()}:${redis.getMappedPort(6379)}`;
  process.env['TEST_SUPERUSER_DATABASE_URL'] = superUrl;
  process.env['DATABASE_URL'] = runtimeUrl;
  process.env['MIGRATION_DATABASE_URL'] = superUrl;
  process.env['REDIS_URL'] = `${redisUrl}/0`;
  process.env['REDIS_QUEUE_URL'] = `${redisUrl}/1`;
  process.env['NODE_ENV'] = 'test';
  process.env['PAY_IN_PROVIDER'] = 'STUB';
  process.env['PAY_OUT_PROVIDER'] = 'STUB';

  globalThis.__CORRIDOR_CONTAINERS__ = { postgres, redis };
}
