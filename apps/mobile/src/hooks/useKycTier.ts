/**
 * KYC tier state and the Tier 2 entry point.
 *
 * Success criterion #4: a transfer refused with `CEILING_EXCEEDED` must immediately
 * launch the Tier 2 document collection flow. The decision is driven by the error's
 * `details.requiredTier`, parsed through `ceilingExceededDetailsSchema` — not by
 * inferring a tier from the amount, which would guess at a server-side rule.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { KYC_DOC_TYPE, KYC_TIER, fromMinorUnits } from '@corridor/shared';
import type { CeilingExceededDetails, KycDocType, KycStatusResponse, UserProfile } from '@corridor/shared';
import { kycApi } from '@/api/endpoints';
import { ApiError, isApiError } from '@/api/errors';
import { queryKeys } from '@/api/query-client';
import { messageForCode } from '@/i18n/errors.fr';
import { allowanceRatio } from '@/lib/money';
import { uuidV7 } from '@/lib/uuidv7';

/** Document types a Tier 2 dossier may contain, in the order the flow asks for them. */
export const TIER2_IDENTITY_DOC_TYPES: readonly KycDocType[] = [
  KYC_DOC_TYPE.CNI,
  KYC_DOC_TYPE.PASSPORT,
  KYC_DOC_TYPE.RESIDENCE_PERMIT,
];

export interface AllowanceGauge {
  readonly limitXofUnits: bigint;
  readonly usedXofUnits: bigint;
  readonly remainingXofUnits: bigint;
  /** 0..1, for the gauge bar. Integer maths only; see `allowanceRatio`. */
  readonly ratio: number;
  readonly windowStart: string;
  readonly windowEnd: string;
}

export interface UseKycTierResult {
  status: KycStatusResponse | undefined;
  isLoading: boolean;
  hasError: boolean;
  errorMessage: string | undefined;
  /** True when the user is still on Tier 1 and may upgrade. */
  canRequestTier2: boolean;
  missingDocumentTypes: readonly KycDocType[];
  submitTier2: (documentIds: readonly string[]) => Promise<KycStatusResponse>;
  isSubmitting: boolean;
  refetch: () => void;
}

export function useKycTier(): UseKycTierResult {
  const queryClient = useQueryClient();

  const query = useQuery({
    queryKey: queryKeys.kycStatus,
    queryFn: () => kycApi.status(),
  });

  const mutation = useMutation({
    // A tier upgrade is a compliance mutation, so it carries its own idempotency key:
    // a double submission must not create two review items for one dossier.
    mutationFn: (documentIds: readonly string[]) => kycApi.requestTier2([...documentIds], uuidV7()),
    onSuccess: (data) => {
      queryClient.setQueryData(queryKeys.kycStatus, data);
      // The ceiling in the profile changes with the tier, so the gauge must refetch.
      void queryClient.invalidateQueries({ queryKey: queryKeys.profile });
    },
  });

  const submitTier2 = useCallback(
    (documentIds: readonly string[]) => mutation.mutateAsync(documentIds),
    [mutation],
  );

  return {
    status: query.data,
    isLoading: query.isPending,
    hasError: query.isError,
    errorMessage: query.isError ? resolveMessage(query.error) : undefined,
    canRequestTier2: query.data?.canRequestTier2 ?? false,
    missingDocumentTypes: query.data?.missingDocumentTypes ?? [],
    submitTier2,
    isSubmitting: mutation.isPending,
    refetch: () => void query.refetch(),
  };
}

/** Builds the remaining-allowance gauge from a `UserProfile`'s `ceiling*` fields. */
export function allowanceFromProfile(profile: UserProfile): AllowanceGauge {
  const limit = fromMinorUnits(profile.ceilingLimitXofUnits);
  const used = fromMinorUnits(profile.ceilingUsedXofUnits);
  return {
    limitXofUnits: limit,
    usedXofUnits: used,
    remainingXofUnits: fromMinorUnits(profile.ceilingRemainingXofUnits),
    ratio: allowanceRatio(used, limit),
    windowStart: profile.ceilingWindowStart,
    windowEnd: profile.ceilingWindowEnd,
  };
}

/**
 * The success-criterion-#4 gate.
 *
 * Given any error thrown by the transfer mutation, returns the tier the user must reach
 * to proceed, or null when the failure is unrelated to the ceiling. The caller routes to
 * `/kyc` on a non-null answer.
 */
export function requiredTierForError(error: unknown): {
  requiredTier: 'TIER_1' | 'TIER_2';
  details: CeilingExceededDetails;
} | null {
  if (!isApiError(error)) return null;
  const details = error.ceilingDetails();
  if (details === null) return null;
  return { requiredTier: details.requiredTier, details };
}

/** Whether a tier is strictly below another, for gating UI copy. */
export function isTierBelow(tier: string, target: string): boolean {
  const order = [KYC_TIER.TIER_0, KYC_TIER.TIER_1, KYC_TIER.TIER_2] as readonly string[];
  return order.indexOf(tier) < order.indexOf(target);
}

function resolveMessage(error: unknown): string {
  if (error instanceof ApiError) return messageForCode(error.code);
  return messageForCode(undefined);
}
