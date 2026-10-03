export default async function globalTeardown(): Promise<void> {
  const containers = globalThis.__CORRIDOR_CONTAINERS__;
  if (!containers) return;
  await Promise.allSettled([containers.postgres.stop(), containers.redis.stop()]);
  globalThis.__CORRIDOR_CONTAINERS__ = undefined;
}
