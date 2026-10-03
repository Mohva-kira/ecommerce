/**
 * The only HTTP client provider adapters use.
 *
 * Four things it guarantees that `fetch` does not:
 *
 *  1. A HARD TIMEOUT per request. Without it, a hung payout call keeps a BullMQ job
 *     and a database connection alive indefinitely, and the transaction never
 *     reaches `PAYOUT_UNKNOWN` — which is the state the whole fail-safe design
 *     depends on.
 *  2. A RETRY BUDGET that only retries idempotent-safe failures (network error,
 *     timeout, 5xx, 429). A 4xx is never retried: it is deterministic, and retrying
 *     a 400 on a disbursement is how a duplicate gets created.
 *  3. A CIRCUIT BREAKER, so a dead provider fails fast instead of consuming the
 *     whole worker pool in timeouts.
 *  4. REDACTION of secrets and card data before anything is logged.
 *
 * It returns a discriminated result rather than throwing on a non-2xx, because an
 * adapter must be able to distinguish "the operator said no" from "we never heard
 * back" — and an exception collapses that distinction.
 */
import { Injectable, Logger } from '@nestjs/common';

export interface ProviderRequest {
  readonly method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  readonly url: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: unknown;
  /** Per-call override; defaults to AppConfig.providers.httpTimeoutMs. */
  readonly timeoutMs?: number;
  /** Per-call override of the retry budget. Dispatch calls pass 0. */
  readonly retries?: number;
  /** Used for the circuit breaker bucket and log context. */
  readonly provider: string;
}

export type ProviderResponse =
  | {
      readonly kind: 'RESPONSE';
      readonly status: number;
      readonly headers: Readonly<Record<string, string>>;
      readonly body: unknown;
      readonly rawBody: string;
      readonly latencyMs: number;
    }
  /** We never heard back. This is what becomes `PAYOUT_UNKNOWN`, not a failure. */
  | { readonly kind: 'TIMEOUT'; readonly latencyMs: number }
  | { readonly kind: 'NETWORK_ERROR'; readonly message: string; readonly latencyMs: number }
  /** The breaker is open: the request was not sent at all, so nothing can have happened. */
  | { readonly kind: 'CIRCUIT_OPEN'; readonly retryAfterMs: number };

export interface ProviderHttpOptions {
  readonly defaultTimeoutMs: number;
  readonly retryBudget: number;
  readonly circuitFailureThreshold: number;
  readonly circuitResetMs: number;
}

interface CircuitState {
  failures: number;
  openedAt: number | null;
}

/** Header names whose values are never logged. */
const SENSITIVE_HEADERS = new Set([
  'authorization',
  'cookie',
  'set-cookie',
  'x-api-key',
  'stripe-signature',
  'x-signature',
  'x-hub-signature',
  'x-webhook-signature',
]);

/** Body keys whose values are never logged. */
const SENSITIVE_KEYS = new Set([
  'password',
  'secret',
  'client_secret',
  'clientsecret',
  'token',
  'access_token',
  'refresh_token',
  'pin',
  'cvc',
  'cvv',
  'number',
  'cardnumber',
  'pan',
]);

/** Masks anything that looks like a PAN, wherever it appears in free text. */
const PAN_PATTERN = /\b(?:\d[ -]?){13,19}\b/g;

export function redactForLog(value: unknown, depth = 0): unknown {
  if (depth > 6) return '[DEPTH]';
  if (typeof value === 'string') return value.replace(PAN_PATTERN, '[PAN_REDACTED]');
  if (typeof value === 'bigint') return value.toString();
  if (Array.isArray(value)) return value.map((v) => redactForLog(v, depth + 1));
  if (typeof value === 'object' && value !== null) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = SENSITIVE_KEYS.has(k.toLowerCase()) ? '[REDACTED]' : redactForLog(v, depth + 1);
    }
    return out;
  }
  return value;
}

export function redactHeaders(
  headers: Readonly<Record<string, string>>,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers)) {
    out[k] = SENSITIVE_HEADERS.has(k.toLowerCase()) ? '[REDACTED]' : v;
  }
  return out;
}

@Injectable()
export class ProviderHttpClient {
  private readonly logger = new Logger(ProviderHttpClient.name);
  private readonly circuits = new Map<string, CircuitState>();

  constructor(private readonly options: ProviderHttpOptions) {}

  async request(req: ProviderRequest): Promise<ProviderResponse> {
    const breaker = this.checkCircuit(req.provider);
    if (breaker !== null) return breaker;

    const maxAttempts = (req.retries ?? this.options.retryBudget) + 1;
    let last: ProviderResponse | null = null;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      const result = await this.attempt(req);
      last = result;

      if (result.kind === 'RESPONSE') {
        if (result.status < 500 && result.status !== 429) {
          this.recordSuccess(req.provider);
          return result;
        }
        this.recordFailure(req.provider);
      } else {
        this.recordFailure(req.provider);
      }

      // A 4xx (other than 429) never reaches here: it is deterministic, and retrying a
      // rejected disbursement is how a duplicate payout gets created.
      if (attempt < maxAttempts) {
        await sleep(backoffMs(attempt));
        continue;
      }
    }
    return last ?? { kind: 'NETWORK_ERROR', message: 'no attempt made', latencyMs: 0 };
  }

  private async attempt(req: ProviderRequest): Promise<ProviderResponse> {
    const timeoutMs = req.timeoutMs ?? this.options.defaultTimeoutMs;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const startedAt = Date.now();

    try {
      const headers: Record<string, string> = {
        accept: 'application/json',
        ...(req.body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(req.headers ?? {}),
      };
      const response = await fetch(req.url, {
        method: req.method,
        headers,
        ...(req.body === undefined ? {} : { body: JSON.stringify(req.body) }),
        signal: controller.signal,
      });
      const rawBody = await response.text();
      const latencyMs = Date.now() - startedAt;

      const responseHeaders: Record<string, string> = {};
      response.headers.forEach((v, k) => {
        responseHeaders[k.toLowerCase()] = v;
      });

      this.logger.debug(
        `${req.provider} ${req.method} ${safeUrl(req.url)} -> ${response.status} (${latencyMs}ms)`,
      );

      return {
        kind: 'RESPONSE',
        status: response.status,
        headers: responseHeaders,
        body: parseJsonSafe(rawBody),
        rawBody,
        latencyMs,
      };
    } catch (error) {
      const latencyMs = Date.now() - startedAt;
      // An AbortError is a timeout: the request may well have been processed upstream.
      // Reporting it as TIMEOUT rather than an error is what lets the payout adapter
      // return `UNKNOWN` instead of wrongly voiding the authorization.
      if (error instanceof Error && error.name === 'AbortError') {
        this.logger.warn(`${req.provider} ${req.method} ${safeUrl(req.url)} timed out after ${latencyMs}ms`);
        return { kind: 'TIMEOUT', latencyMs };
      }
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`${req.provider} ${req.method} ${safeUrl(req.url)} network error: ${message}`);
      return { kind: 'NETWORK_ERROR', message, latencyMs };
    } finally {
      clearTimeout(timer);
    }
  }

  // --- Circuit breaker ------------------------------------------------------

  private circuit(provider: string): CircuitState {
    let state = this.circuits.get(provider);
    if (state === undefined) {
      state = { failures: 0, openedAt: null };
      this.circuits.set(provider, state);
    }
    return state;
  }

  private checkCircuit(provider: string): ProviderResponse | null {
    const state = this.circuit(provider);
    if (state.openedAt === null) return null;
    const elapsed = Date.now() - state.openedAt;
    if (elapsed >= this.options.circuitResetMs) {
      // Half-open: let one request through to probe recovery.
      state.openedAt = null;
      state.failures = this.options.circuitFailureThreshold - 1;
      return null;
    }
    return { kind: 'CIRCUIT_OPEN', retryAfterMs: this.options.circuitResetMs - elapsed };
  }

  private recordFailure(provider: string): void {
    const state = this.circuit(provider);
    state.failures += 1;
    if (state.failures >= this.options.circuitFailureThreshold && state.openedAt === null) {
      state.openedAt = Date.now();
      this.logger.error(
        `circuit opened for ${provider} after ${state.failures} consecutive failures`,
      );
    }
  }

  private recordSuccess(provider: string): void {
    const state = this.circuit(provider);
    state.failures = 0;
    state.openedAt = null;
  }

  /** Exposed for /readyz and the admin ops view. */
  circuitStatus(): Readonly<Record<string, { failures: number; open: boolean }>> {
    const out: Record<string, { failures: number; open: boolean }> = {};
    for (const [provider, state] of this.circuits.entries()) {
      out[provider] = { failures: state.failures, open: state.openedAt !== null };
    }
    return out;
  }
}

/** Exponential with jitter. Jitter matters: synchronised retries are a thundering herd. */
function backoffMs(attempt: number): number {
  const base = Math.min(2_000, 100 * 2 ** (attempt - 1));
  return base + Math.floor(Math.random() * 100);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseJsonSafe(raw: string): unknown {
  if (raw === '') return null;
  try {
    return JSON.parse(raw);
  } catch {
    // A provider returning HTML on an error page is normal; keeping the text means the
    // adapter can still classify it instead of crashing on a parse error.
    return { _raw: raw.slice(0, 2_000) };
  }
}

/** Strips query strings from logged URLs: tokens hide there. */
function safeUrl(url: string): string {
  const index = url.indexOf('?');
  return index === -1 ? url : `${url.slice(0, index)}?[REDACTED]`;
}
