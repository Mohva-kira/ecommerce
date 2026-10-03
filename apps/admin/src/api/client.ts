import {
  ERROR_CODE,
  isSuccess,
  type ApiEnvelope,
  type ApiError,
  type ApiMeta,
  type ErrorCode,
} from '@corridor/shared';

/**
 * The typed admin API client.
 *
 * Properties this file is responsible for, each of them load-bearing:
 *
 *  - every response is the unified `{ success, data, error, meta }` envelope from
 *    @corridor/shared, narrowed with `isSuccess` rather than cast;
 *  - `credentials: 'include'`, so the httpOnly refresh cookie travels and the
 *    client never has to read or store a refresh token;
 *  - a SINGLE-FLIGHT refresh on 401: a dashboard mounts a dozen queries at once,
 *    and a refresh per failing query would rotate the session repeatedly and
 *    invalidate itself. One in-flight refresh promise is shared by all of them;
 *  - amounts are never touched here. They arrive as decimal strings and are
 *    parsed to BigInt by `src/api/parse.ts` at the point of use, so no JSON
 *    number ever carries money through this layer.
 */

/** Base path of the admin surface. The user API lives elsewhere and is not ours. */
export const ADMIN_API_BASE_PATH = '/admin/v1';

function readApiUrl(): string {
  const configured = import.meta.env.VITE_API_URL;
  if (typeof configured === 'string' && configured.length > 0) {
    return configured.replace(/\/+$/, '');
  }
  // Same-origin fallback: a reverse proxy in front of the BFF is a valid
  // deployment, and failing hard here would make the bundle unloadable.
  return '';
}

/** A failed request, carrying the server's typed error code rather than a string. */
export class ApiClientError extends Error {
  public readonly code: ErrorCode;
  public readonly status: number;
  public readonly fields: Readonly<Record<string, readonly string[]>> | undefined;
  public readonly details: unknown;
  public readonly meta: ApiMeta | null;

  public constructor(args: {
    code: ErrorCode;
    message: string;
    status: number;
    fields?: Record<string, string[]> | undefined;
    details?: unknown;
    meta?: ApiMeta | null;
  }) {
    super(args.message);
    this.name = 'ApiClientError';
    this.code = args.code;
    this.status = args.status;
    this.fields = args.fields;
    this.details = args.details;
    this.meta = args.meta ?? null;
  }

  /** True when re-authentication is the only way forward. */
  public get isAuthFailure(): boolean {
    return (
      this.code === ERROR_CODE.UNAUTHENTICATED ||
      this.code === ERROR_CODE.TOKEN_EXPIRED ||
      this.code === ERROR_CODE.TOKEN_REVOKED
    );
  }
}

export type HttpMethod = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';

export interface RequestOptions {
  readonly method?: HttpMethod;
  /** Serialized as JSON. Amounts inside must already be decimal strings. */
  readonly body?: unknown;
  readonly query?: Readonly<Record<string, string | number | boolean | undefined>>;
  /** UUIDv7, mandatory on every financial mutation (invariant #1). */
  readonly idempotencyKey?: string;
  readonly signal?: AbortSignal;
  /** Internal: prevents a refresh loop when the failing call *is* the refresh. */
  readonly skipRefresh?: boolean;
}

/** What the client needs from the session, injected so it stays testable. */
export interface SessionBridge {
  getAccessToken(): string | null;
  setSession(token: string, expiresAt: string): void;
  onAuthLost(): void;
}

const noopSession: SessionBridge = {
  getAccessToken: () => null,
  setSession: () => undefined,
  onAuthLost: () => undefined,
};

function buildUrl(path: string, query: RequestOptions['query']): string {
  const base = `${readApiUrl()}${ADMIN_API_BASE_PATH}${path}`;
  if (!query) return base;
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === '') continue;
    params.append(key, String(value));
  }
  const serialized = params.toString();
  return serialized.length > 0 ? `${base}?${serialized}` : base;
}

/**
 * Narrows an unknown JSON body to the response envelope.
 *
 * A malformed body is itself an error: trusting the shape and reading
 * `body.data` off an arbitrary object is how a 502 HTML page becomes a render
 * crash. code-standards.md: validate every external input at the boundary.
 */
function narrowEnvelope<T>(body: unknown, status: number): ApiEnvelope<T> {
  if (typeof body !== 'object' || body === null) {
    throw new ApiClientError({
      code: ERROR_CODE.INTERNAL_ERROR,
      message: `Reponse non conforme a l'enveloppe API (HTTP ${String(status)}).`,
      status,
    });
  }
  const candidate = body as { success?: unknown; data?: unknown; error?: unknown; meta?: unknown };
  if (typeof candidate.success !== 'boolean') {
    throw new ApiClientError({
      code: ERROR_CODE.INTERNAL_ERROR,
      message: `Enveloppe API sans indicateur \`success\` (HTTP ${String(status)}).`,
      status,
    });
  }
  return body as ApiEnvelope<T>;
}

function toApiError(error: ApiError, status: number, meta: ApiMeta | null): ApiClientError {
  return new ApiClientError({
    code: error.code,
    message: error.message,
    status,
    fields: error.fields,
    details: error.details,
    meta,
  });
}

export class AdminApiClient {
  private session: SessionBridge;
  /** The one in-flight refresh. Shared by every concurrent 401. */
  private refreshInFlight: Promise<boolean> | null = null;
  private readonly fetchImpl: typeof fetch;

  public constructor(session: SessionBridge = noopSession, fetchImpl: typeof fetch = fetch) {
    this.session = session;
    this.fetchImpl = fetchImpl;
  }

  public attachSession(session: SessionBridge): void {
    this.session = session;
  }

  public async request<T>(path: string, options: RequestOptions = {}): Promise<T> {
    const envelope = await this.send<T>(path, options);
    if (isSuccess(envelope)) return envelope.data;
    throw toApiError(envelope.error, 200, envelope.meta);
  }

  private async send<T>(path: string, options: RequestOptions): Promise<ApiEnvelope<T>> {
    const response = await this.rawFetch(path, options);

    if (response.status === 401 && options.skipRefresh !== true) {
      const refreshed = await this.refreshOnce();
      if (refreshed) {
        const retried = await this.rawFetch(path, options);
        return this.readEnvelope<T>(retried);
      }
      this.session.onAuthLost();
    }

    return this.readEnvelope<T>(response);
  }

  private async rawFetch(path: string, options: RequestOptions): Promise<Response> {
    const headers = new Headers({ Accept: 'application/json' });
    const token = this.session.getAccessToken();
    if (token !== null) headers.set('Authorization', `Bearer ${token}`);
    if (options.idempotencyKey !== undefined) {
      headers.set('Idempotency-Key', options.idempotencyKey);
    }
    const method = options.method ?? 'GET';
    let serializedBody: string | undefined;
    if (options.body !== undefined) {
      headers.set('Content-Type', 'application/json');
      serializedBody = JSON.stringify(options.body);
    }

    const init: RequestInit = {
      method,
      headers,
      // The refresh cookie is httpOnly / SameSite=Strict: it only travels because
      // of this, and the client can neither read nor leak it.
      credentials: 'include',
      ...(serializedBody === undefined ? {} : { body: serializedBody }),
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    };

    try {
      return await this.fetchImpl(buildUrl(path, options.query), init);
    } catch (cause) {
      // A network failure is not a server error and must not be reported as one:
      // fail-safe means the operator sees "unreachable", not "rejected".
      throw new ApiClientError({
        code: ERROR_CODE.SERVICE_TEMPORARILY_UNAVAILABLE,
        message:
          cause instanceof Error && cause.name === 'AbortError'
            ? 'Requete annulee.'
            : "API injoignable. Verifiez la connexion au BFF.",
        status: 0,
      });
    }
  }

  private async readEnvelope<T>(response: Response): Promise<ApiEnvelope<T>> {
    const text = await response.text();
    if (text.length === 0) {
      throw new ApiClientError({
        code: response.ok ? ERROR_CODE.INTERNAL_ERROR : ERROR_CODE.INTERNAL_ERROR,
        message: `Reponse vide (HTTP ${String(response.status)}).`,
        status: response.status,
      });
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new ApiClientError({
        code: ERROR_CODE.INTERNAL_ERROR,
        message: `Reponse non JSON (HTTP ${String(response.status)}).`,
        status: response.status,
      });
    }
    const envelope = narrowEnvelope<T>(parsed, response.status);
    if (!isSuccess(envelope)) {
      throw toApiError(envelope.error, response.status, envelope.meta);
    }
    return envelope;
  }

  /**
   * Single-flight refresh. Every concurrent 401 awaits the same promise, so the
   * session is rotated exactly once. Without this, ten parallel queries would
   * fire ten refreshes and the last rotation would invalidate the others.
   */
  private refreshOnce(): Promise<boolean> {
    if (this.refreshInFlight !== null) return this.refreshInFlight;
    this.refreshInFlight = this.performRefresh().finally(() => {
      this.refreshInFlight = null;
    });
    return this.refreshInFlight;
  }

  private async performRefresh(): Promise<boolean> {
    try {
      const envelope = await this.send<{ accessToken: string; accessTokenExpiresAt: string }>(
        '/auth/refresh',
        { method: 'POST', skipRefresh: true },
      );
      if (!isSuccess(envelope)) return false;
      this.session.setSession(envelope.data.accessToken, envelope.data.accessTokenExpiresAt);
      return true;
    } catch {
      return false;
    }
  }
}

/** The app-wide instance. `attachSession` is called once by the auth provider. */
export const apiClient = new AdminApiClient();
