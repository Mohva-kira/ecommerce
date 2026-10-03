/**
 * The typed HTTP client.
 *
 * Three properties the screens depend on and must not reimplement:
 *
 *  1. **Every response is validated at the boundary.** The `{ success, data, error,
 *     meta }` envelope of code-standards.md is parsed, narrowed with `isSuccess` from
 *     `@corridor/shared`, and the `data` member is then validated against the caller's
 *     zod schema. A server that changes a field fails here, loudly, instead of
 *     producing `undefined` three screens later.
 *  2. **Failures are a typed `ApiError`** carrying an `ERROR_CODE`. Screens never see
 *     an HTTP status.
 *  3. **Token refresh is single-flight.** N concurrent requests meeting a 401 trigger
 *     exactly one refresh; the others await the same promise and replay. Without this,
 *     a screen that fires four queries on mount rotates the refresh token four times
 *     and three of them lose the race, logging the user out.
 */
import { authTokensSchema, errorEnvelopeSchema, ERROR_CODE, isSuccess } from '@corridor/shared';
import type { ApiEnvelope } from '@corridor/shared';
import { z } from 'zod';
import { ApiError } from './errors';
import { tokenStore } from './token-store';

export interface RequestOptions<TSchema extends z.ZodTypeAny> {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  path: string;
  /** Validated response shape. The envelope around it is handled here. */
  schema: TSchema;
  body?: unknown;
  query?: Record<string, string | number | undefined>;
  /** UUIDv7. Mandatory on every financial mutation (architecture.md invariant #1). */
  idempotencyKey?: string;
  /** Skips the Authorization header and the refresh dance (login, OTP, refresh). */
  anonymous?: boolean;
  signal?: AbortSignal;
  timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 20_000;

/**
 * The only place in the mobile app that reads `process.env`. Expo inlines
 * `EXPO_PUBLIC_*` at build time, so this is a literal by the time it ships.
 */
function baseUrl(): string {
  const configured = process.env.EXPO_PUBLIC_API_URL;
  if (configured === undefined || configured.trim() === '') {
    throw new Error(
      'EXPO_PUBLIC_API_URL is not set. Point it at the local server, e.g. http://10.0.2.2:3000',
    );
  }
  return configured.replace(/\/+$/, '');
}

function buildUrl(path: string, query: RequestOptions<z.ZodTypeAny>['query']): string {
  const url = `${baseUrl()}${path.startsWith('/') ? path : `/${path}`}`;
  if (query === undefined) return url;
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined) search.append(key, String(value));
  }
  const serialized = search.toString();
  return serialized === '' ? url : `${url}?${serialized}`;
}

// --- single-flight refresh ---------------------------------------------------

let refreshInFlight: Promise<boolean> | null = null;

/**
 * Rotates the access token. Concurrent callers share one promise.
 *
 * Returns false when there is nothing to refresh with or the server refused; the
 * caller then surfaces UNAUTHENTICATED and the auth store routes to the login stack.
 */
export async function refreshAccessToken(): Promise<boolean> {
  if (refreshInFlight !== null) return refreshInFlight;

  refreshInFlight = (async (): Promise<boolean> => {
    try {
      const refreshToken = await tokenStore.getRefreshToken();
      if (refreshToken === null) return false;

      const response = await fetch(buildUrl('/api/v1/auth/refresh', undefined), {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ refreshToken, deviceId: await currentDeviceId() }),
      });

      const payload: unknown = await response.json().catch(() => null);
      const parsed = authEnvelope.safeParse(payload);
      if (!parsed.success || !isSuccess(parsed.data)) {
        await tokenStore.clear();
        return false;
      }
      await tokenStore.setTokens(parsed.data.data.tokens);
      return true;
    } catch {
      // A network failure during refresh is not a revoked session: keep the refresh
      // token and let the next attempt retry. Clearing it here would sign the user out
      // every time they lose signal.
      return false;
    } finally {
      refreshInFlight = null;
    }
  })();

  return refreshInFlight;
}

const authEnvelope = z.union([
  z.object({
    success: z.literal(true),
    data: z.object({ tokens: authTokensSchema }),
    error: z.null(),
    meta: z.unknown(),
  }),
  errorEnvelopeSchema,
]);

let deviceIdProvider: (() => Promise<string>) | null = null;

/** Injected by the auth bootstrap so the refresh call can bind to the device. */
export function setDeviceIdProvider(provider: () => Promise<string>): void {
  deviceIdProvider = provider;
}

async function currentDeviceId(): Promise<string> {
  if (deviceIdProvider === null) {
    throw new Error('device id provider not installed; call setDeviceIdProvider at startup');
  }
  return deviceIdProvider();
}

/** Test seam. */
export function resetRefreshStateForTests(): void {
  refreshInFlight = null;
}

// --- the request ------------------------------------------------------------

async function performFetch<TSchema extends z.ZodTypeAny>(
  options: RequestOptions<TSchema>,
): Promise<Response> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  if (options.signal !== undefined) {
    options.signal.addEventListener('abort', () => controller.abort(), { once: true });
  }

  const headers: Record<string, string> = {
    accept: 'application/json',
  };
  if (options.body !== undefined) headers['content-type'] = 'application/json';
  if (options.idempotencyKey !== undefined) {
    headers['Idempotency-Key'] = options.idempotencyKey;
  }
  if (options.anonymous !== true) {
    const token = tokenStore.getAccessToken();
    if (token !== null) headers['authorization'] = `Bearer ${token}`;
  }

  try {
    return await fetch(buildUrl(options.path, options.query), {
      method: options.method ?? 'GET',
      headers,
      signal: controller.signal,
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    });
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Issues a request and returns the validated `data` member of the envelope.
 * Throws `ApiError` on anything else.
 */
export async function request<TSchema extends z.ZodTypeAny>(
  options: RequestOptions<TSchema>,
): Promise<z.infer<TSchema>> {
  let response: Response;
  try {
    response = await performFetch(options);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'network request failed';
    throw ApiError.transport(message);
  }

  // 401 on an authenticated call: refresh once, then replay once. Never loop.
  if (response.status === 401 && options.anonymous !== true) {
    const refreshed = await refreshAccessToken();
    if (!refreshed) {
      await tokenStore.clear();
      throw new ApiError({
        code: ERROR_CODE.UNAUTHENTICATED,
        message: 'Votre session a expire. Reconnectez-vous.',
        httpStatus: 401,
      });
    }
    try {
      response = await performFetch(options);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'network request failed';
      throw ApiError.transport(message);
    }
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw ApiError.transport(
      `La reponse du serveur est illisible (HTTP ${response.status}).`,
      response.status,
    );
  }

  const envelope = parseEnvelope(payload, options.schema, response.status);
  if (!isSuccess(envelope)) {
    throw ApiError.fromBody(envelope.error, response.status, envelope.meta.requestId);
  }
  return envelope.data;
}

/**
 * Parses the unified envelope. Exported for the client's own tests: the envelope is
 * the contract, so it is worth testing in isolation from `fetch`.
 */
export function parseEnvelope<TSchema extends z.ZodTypeAny>(
  payload: unknown,
  schema: TSchema,
  httpStatus: number,
): ApiEnvelope<z.infer<TSchema>> {
  const error = errorEnvelopeSchema.safeParse(payload);
  if (error.success) return error.data;

  const success = z
    .object({
      success: z.literal(true),
      data: schema,
      error: z.null(),
      meta: z.object({
        timestamp: z.string(),
        requestId: z.string(),
        idempotencyKey: z.string().nullable().optional(),
        idempotentReplay: z.boolean().optional(),
      }),
    })
    .safeParse(payload);

  if (success.success) {
    return success.data as ApiEnvelope<z.infer<TSchema>>;
  }

  throw ApiError.transport(
    `La reponse du serveur ne respecte pas le contrat (HTTP ${httpStatus}): ${success.error.issues
      .map((issue) => `${issue.path.join('.')} ${issue.message}`)
      .join('; ')}`,
    httpStatus,
  );
}
