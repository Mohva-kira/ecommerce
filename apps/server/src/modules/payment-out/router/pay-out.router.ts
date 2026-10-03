/**
 * Corridor routing.
 *
 * `progress-tracker.md` Open Question 18 is still open: direct Orange Money API, or a
 * local aggregator (Hub2, Bizao)? Rather than block, every candidate is registered
 * behind the same port and selected per corridor by a configurable preference order.
 * Changing the launch decision is then a config change, not a rewrite - which is the
 * only responsible way to code against an unresolved integration question.
 */
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { PayoutCountry, PayoutOperator, PayOutProviderKind } from '@prisma/client';
import { CorridorNotSupportedError, ProviderUnavailableError } from '../../../common';
import { APP_CONFIG, type AppConfig } from '../../../config';
import { PAY_OUT_PROVIDERS, type PayOutProvider } from '../ports/pay-out.port';

interface HealthState {
  healthy: boolean;
  checkedAt: number;
  consecutiveFailures: number;
}

/** How long a health verdict is trusted before it is re-checked. */
const HEALTH_TTL_MS = 30_000;
/** Failures before a provider is skipped in favour of the next candidate. */
const FAILOVER_THRESHOLD = 3;

@Injectable()
export class PayOutRouter {
  private readonly logger = new Logger(PayOutRouter.name);
  private readonly health = new Map<PayOutProviderKind, HealthState>();

  constructor(
    @Inject(PAY_OUT_PROVIDERS) private readonly providers: readonly PayOutProvider[],
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /**
   * Picks a provider for a corridor.
   *
   * Candidates are ordered by the configured preference, then filtered by declared
   * support, then by health. If every candidate is unhealthy the LAST one is still
   * returned rather than failing: a stale health verdict must not take the corridor
   * down on its own, and a real dispatch failure produces a far more accurate signal
   * than a cached probe.
   */
  select(country: PayoutCountry, operator: PayoutOperator): PayOutProvider {
    const corridor = `${country}:${operator}` as const;
    const capable = this.providers.filter((p) => p.supports.has(corridor));

    if (capable.length === 0) {
      throw new CorridorNotSupportedError(country, operator);
    }

    const ordered = [...capable].sort(
      (a, b) => this.preferenceIndex(a.kind) - this.preferenceIndex(b.kind),
    );

    for (const provider of ordered) {
      if (this.isUsable(provider.kind)) return provider;
      this.logger.warn(`skipping ${provider.kind} for ${corridor}: marked unhealthy`);
    }

    const fallback = ordered[ordered.length - 1];
    if (!fallback) throw new CorridorNotSupportedError(country, operator);
    this.logger.error(
      `every provider for ${corridor} is unhealthy; attempting ${fallback.kind} anyway`,
    );
    return fallback;
  }

  /** Looks up the adapter that produced a reference, for status polls and webhooks. */
  byKind(kind: PayOutProviderKind): PayOutProvider {
    const provider = this.providers.find((p) => p.kind === kind);
    if (!provider) {
      throw new ProviderUnavailableError(`pay-out provider ${kind} is not registered`);
    }
    return provider;
  }

  /** Position in the configured preference order; unlisted providers go last. */
  private preferenceIndex(kind: PayOutProviderKind): number {
    const index = this.config.providers.payOutPreferenceOrder.indexOf(kind);
    return index === -1 ? Number.MAX_SAFE_INTEGER : index;
  }

  private isUsable(kind: PayOutProviderKind): boolean {
    const state = this.health.get(kind);
    if (!state) return true; // never probed: optimistic, the dispatch will tell us
    if (Date.now() - state.checkedAt > HEALTH_TTL_MS) return true; // verdict expired
    return state.consecutiveFailures < FAILOVER_THRESHOLD;
  }

  /**
   * Records the outcome of a real dispatch.
   *
   * Only TIMEOUT and UPSTREAM_5XX count as provider failures. A deterministic
   * rejection means the provider is working perfectly and told us something true, and
   * counting it would take a healthy corridor offline because of bad recipient numbers.
   */
  recordOutcome(kind: PayOutProviderKind, outcome: 'OK' | 'TRANSPORT_FAILURE'): void {
    const state = this.health.get(kind) ?? {
      healthy: true,
      checkedAt: Date.now(),
      consecutiveFailures: 0,
    };
    if (outcome === 'OK') {
      state.consecutiveFailures = 0;
      state.healthy = true;
    } else {
      state.consecutiveFailures += 1;
      state.healthy = state.consecutiveFailures < FAILOVER_THRESHOLD;
    }
    state.checkedAt = Date.now();
    this.health.set(kind, state);
  }

  /** Probes every registered provider, for `/readyz` and the admin ops screen. */
  async probeAll(): Promise<
    readonly { kind: PayOutProviderKind; healthy: boolean; latencyMs: number }[]
  > {
    return Promise.all(
      this.providers.map(async (provider) => {
        try {
          const result = await provider.healthCheck();
          this.recordOutcome(provider.kind, result.healthy ? 'OK' : 'TRANSPORT_FAILURE');
          return { kind: provider.kind, ...result };
        } catch {
          this.recordOutcome(provider.kind, 'TRANSPORT_FAILURE');
          return { kind: provider.kind, healthy: false, latencyMs: -1 };
        }
      }),
    );
  }
}
