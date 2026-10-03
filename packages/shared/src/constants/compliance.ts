/**
 * Regulatory limits.
 *
 * These are DEFAULTS mirrored from configuration, so the three apps can render a
 * sensible gauge offline. The server's config is authoritative; a client must
 * never make an authorization decision from these values.
 *
 * See context/progress-tracker.md Open Questions: the Tier 2 ceiling is not named
 * anywhere in the specs and must be sourced from the BCEAO instruction before
 * launch.
 */
export const DEFAULT_TIER_CEILING_XOF = {
  /** Unverified phone: no transfer possible at all. */
  TIER_0: 0n,
  /** BCEAO light onboarding threshold, per project-overview.md. */
  TIER_1: 200_000n,
  /** Placeholder — must be confirmed against the BCEAO instruction. */
  TIER_2: 5_000_000n,
} as const;

/** Default rolling window length when COMPLIANCE_CEILING_WINDOW=ROLLING_30D. */
export const CEILING_ROLLING_WINDOW_DAYS = 30;

/** How long a ceiling hold survives before the maintenance sweep releases it. */
export const COMPLIANCE_HOLD_TTL_SECONDS = 1_200;

/** A quote older than this must be refreshed before a transfer may reference it. */
export const QUOTE_TTL_SECONDS = 900;

/** Transfer bounds, mirrored from server config for client-side pre-validation. */
export const DEFAULT_MIN_TRANSFER_EUR_CENTS = 500n;
export const DEFAULT_MAX_TRANSFER_EUR_CENTS = 300_000n;

/** Quick-pick amounts for the conversational flow, in EUR cents. */
export const SUGGESTED_AMOUNTS_EUR_CENTS = [5_000n, 10_000n, 25_000n] as const;
