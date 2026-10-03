/**
 * The signed-in user's profile, and the allowance gauge derived from it.
 *
 * Cached to MMKV so the profile tab and the gauge paint offline. The cached copy is
 * re-validated through `userProfileSchema` on read: an entry written by a previous build
 * is an external input by then (`offline-cache.ts` explains why).
 */
import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { userProfileSchema } from '@corridor/shared';
import type { UserProfile } from '@corridor/shared';
import { authApi } from '@/api/endpoints';
import { isApiError } from '@/api/errors';
import { queryKeys } from '@/api/query-client';
import { messageForCode } from '@/i18n/errors.fr';
import { CACHE_KEY, readCache, writeCache } from '@/lib/offline-cache';
import { allowanceFromProfile } from './useKycTier';
import type { AllowanceGauge } from './useKycTier';

export interface UseProfileResult {
  profile: UserProfile | undefined;
  allowance: AllowanceGauge | null;
  isLoading: boolean;
  hasError: boolean;
  errorMessage: string | undefined;
  refetch: () => void;
}

export function useProfile(): UseProfileResult {
  const query = useQuery({
    queryKey: queryKeys.profile,
    queryFn: async () => {
      const profile = await authApi.me();
      writeCache(CACHE_KEY.PROFILE, profile);
      return profile;
    },
    initialData: () => readCache(CACHE_KEY.PROFILE, (v) => userProfileSchema.parse(v)) ?? undefined,
  });

  const allowance = useMemo(
    () => (query.data === undefined ? null : allowanceFromProfile(query.data)),
    [query.data],
  );

  return {
    profile: query.data,
    allowance,
    isLoading: query.isPending,
    hasError: query.isError,
    errorMessage: query.isError
      ? isApiError(query.error)
        ? messageForCode(query.error.code)
        : messageForCode(undefined)
      : undefined,
    refetch: () => void query.refetch(),
  };
}
