/**
 * Liveness and readiness.
 *
 * Two endpoints because they answer different questions to different callers:
 *  - `/healthz` says "the process is up". An orchestrator restarts the container when it
 *    fails, so it must NOT depend on Postgres or Redis: a database blip must not trigger
 *    a restart storm of otherwise healthy API pods.
 *  - `/readyz` says "this instance can serve traffic". A load balancer removes the
 *    instance while it fails, which is the right response to a lost dependency.
 */
import { Controller, Get, HttpCode, ServiceUnavailableException } from '@nestjs/common';
import { Public } from '../../common';
import { ObjectStorageService, PrismaService, QueueService, RedisService } from '../../infrastructure';
import { PayOutRouter } from '../payment-out';

interface Check {
  readonly name: string;
  readonly healthy: boolean;
  readonly detail?: string;
}

@Controller()
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly storage: ObjectStorageService,
    private readonly queues: QueueService,
    private readonly router: PayOutRouter,
  ) {}

  @Public()
  @Get('healthz')
  @HttpCode(200)
  liveness(): { status: 'ok' } {
    return { status: 'ok' };
  }

  @Public()
  @Get('readyz')
  async readiness(): Promise<{ status: 'ready'; checks: readonly Check[] }> {
    const checks = await Promise.all([
      this.check('postgres', () => this.prisma.healthCheck()),
      this.check('redis', () => this.redis.healthCheck()),
      this.check('object-storage', () => this.storage.healthCheck()),
      this.check('queues', async () => (await this.queues.stats()).length > 0),
    ]);

    // Providers are reported but do NOT fail readiness. A payment provider outage is
    // handled by failover and the circuit breaker; taking the whole API out of rotation
    // for it would also stop users reading their history.
    const providers = (await this.router.probeAll()).map<Check>((p) => ({
      name: `payout:${p.kind}`,
      healthy: p.healthy,
      detail: `${p.latencyMs}ms`,
    }));

    if (checks.some((c) => !c.healthy)) {
      throw new ServiceUnavailableException({ status: 'not-ready', checks });
    }
    return { status: 'ready', checks: [...checks, ...providers] };
  }

  private async check(name: string, probe: () => Promise<boolean>): Promise<Check> {
    try {
      return { name, healthy: await probe() };
    } catch (error) {
      return { name, healthy: false, detail: error instanceof Error ? error.message : 'failed' };
    }
  }
}
