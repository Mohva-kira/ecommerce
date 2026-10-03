/**
 * Server state: TanStack Query. Client state: Zustand.
 *
 * **The decision, once, and the reason.** The DTOs in `@corridor/shared` are already
 * zod schemas, and the HTTP client validates every response against them at the
 * boundary. RTK Query would mean re-describing the same endpoints inside a
 * `createApi` builder and losing the parse-at-the-edge step, or wrapping it awkwardly.
 * TanStack Query takes an arbitrary async function, so each query is literally
 * `() => transferApi.get(id)` — one validated call, no second description of the API.
 * It also gives per-query polling intervals, which the transfer screen needs while a
 * transaction sits in an `IN_FLIGHT_TX_STATUSES` state.
 *
 * Genuine client state — the conversational flow machine and the step-up handshake —
 * lives in Zustand stores under `src/store`. It is not server data and does not want
 * caching, retries or invalidation.
 *
 * No `retry` on mutations: a financial mutation carries an `Idempotency-Key`, so a
 * retry is *safe*, but it must be a deliberate user action, not a silent background
 * one. A silent retry would hide a failing network from the user mid-payment, which
 * code-standards.md "Fail-Safe & Prévisibilité financière" forbids.
 */
import { QueryClient } from '@tanstack/react-query';
import { ERROR_CODE } from '@corridor/shared';
import { isApiError } from './errors';

/** Codes where retrying cannot change the answer. */
const NON_RETRYABLE = new Set<string>([
  ERROR_CODE.UNAUTHENTICATED,
  ERROR_CODE.FORBIDDEN,
  ERROR_CODE.NOT_FOUND,
  ERROR_CODE.VALIDATION_FAILED,
  ERROR_CODE.CEILING_EXCEEDED,
  ERROR_CODE.KYC_TIER_INSUFFICIENT,
  ERROR_CODE.COMPLIANCE_REJECTED,
  ERROR_CODE.CORRIDOR_NOT_SUPPORTED,
  ERROR_CODE.QUOTE_EXPIRED,
  ERROR_CODE.AMOUNT_BELOW_MINIMUM,
  ERROR_CODE.AMOUNT_ABOVE_MAXIMUM,
  ERROR_CODE.INVALID_MSISDN,
]);

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        gcTime: 5 * 60_000,
        retry: (failureCount, error: unknown) => {
          if (isApiError(error) && NON_RETRYABLE.has(error.code)) return false;
          return failureCount < 2;
        },
        retryDelay: (attempt) => Math.min(1_000 * 2 ** attempt, 8_000),
        refetchOnWindowFocus: false,
      },
      mutations: { retry: false },
    },
  });
}

/** Query keys, centralised so an invalidation cannot miss a cache entry. */
export const queryKeys = {
  profile: ['profile'] as const,
  beneficiaries: ['beneficiaries'] as const,
  transfers: ['transfers'] as const,
  transfer: (id: string) => ['transfers', id] as const,
  receipt: (id: string) => ['transfers', id, 'receipt'] as const,
  kycStatus: ['kyc', 'status'] as const,
  corridorLimits: (country: string, operator: string) =>
    ['corridors', country, operator, 'limits'] as const,
  quote: (amountEurCents: string, country: string, operator: string) =>
    ['quotes', amountEurCents, country, operator] as const,
};
