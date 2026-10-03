import { formatMoney, type Currency } from '@corridor/shared';

/**
 * Display helpers. Money formatting itself lives in @corridor/shared
 * (`formatMoney`) so the back-office and the mobile app render the same amount
 * identically; this module only adds the admin-specific presentations.
 */

/**
 * Formats a signed amount. `formatMoney` already handles a negative BigInt, but a
 * net ledger position reads better with an explicit `+`: an analyst scanning a
 * column needs the sign to be unmissable, not inferred from its absence.
 */
export function formatSignedMoney(amount: bigint, currency: Currency): string {
  const formatted = formatMoney(amount, currency);
  return amount > 0n ? `+${formatted}` : formatted;
}

/** Bare digits with grouping, for an amount column whose currency is in the header. */
export function formatAmountDigits(amount: bigint, currency: Currency): string {
  // Reuses the shared formatter, then strips the trailing currency marker: the
  // column header carries the currency (ui-context.md, "Montants").
  const formatted = formatMoney(amount, currency);
  return formatted.replace(/\s*(?:€|FCFA)$/u, '').trim();
}

const DATE_TIME_FORMAT = new Intl.DateTimeFormat('fr-FR', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  timeZone: 'UTC',
});

/**
 * Timestamps are rendered in UTC, always, and labelled as such. A compliance
 * timeline read in a local timezone is unusable across a team spread over
 * Europe and West Africa, and an audit export must be comparable to the
 * server's own logs.
 */
export function formatDateTimeUtc(iso: string | null): string {
  if (iso === null) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return `${DATE_TIME_FORMAT.format(date)} UTC`;
}

export function formatDate(iso: string | null): string {
  if (iso === null) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC' }).format(date);
}

/** A coarse age, for "waiting since" columns in a review queue. */
export function formatDuration(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds) || totalSeconds < 0) return '—';
  const seconds = Math.trunc(totalSeconds);
  const days = Math.trunc(seconds / 86_400);
  const hours = Math.trunc((seconds % 86_400) / 3_600);
  const minutes = Math.trunc((seconds % 3_600) / 60);
  if (days > 0) return `${String(days)} j ${String(hours)} h`;
  if (hours > 0) return `${String(hours)} h ${String(minutes)} min`;
  return `${String(minutes)} min`;
}

/** Shortens a UUID for a dense table while keeping it recognisable. */
export function shortId(id: string): string {
  return id.length <= 13 ? id : `${id.slice(0, 8)}…${id.slice(-4)}`;
}

/** Pretty-prints an opaque job payload. `unknown` in, string out — never `any`. */
export function formatJson(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2) ?? 'null';
  } catch {
    return '[payload non serialisable]';
  }
}

/** Days of cover, or an explicit "unknown" when the burn rate is zero. */
export function formatDaysOfCover(days: number | null): string {
  if (days === null) return 'n/d';
  return `${new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 }).format(days)} j`;
}

export function formatRate(value: number): string {
  return new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 }).format(value);
}
