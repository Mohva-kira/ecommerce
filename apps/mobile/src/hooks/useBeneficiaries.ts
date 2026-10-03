/**
 * Recent contacts for the conversational carousel.
 *
 * Sorted by last use then by use count, memoised: the carousel re-renders whenever the
 * message thread grows, and re-sorting the list on every render is the kind of thing that
 * costs the 60 FPS ui-context.md asks for.
 *
 * In development the list is merged with one seeded contact per STUB pay-out scenario, so
 * all five outcome paths are reachable by hand (see `lib/dev-contacts.ts`).
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useMemo } from 'react';
import { beneficiarySchema } from '@corridor/shared';
import type { Beneficiary, CreateBeneficiaryRequest } from '@corridor/shared';
import { z } from 'zod';
import { beneficiaryApi } from '@/api/endpoints';
import { isApiError } from '@/api/errors';
import { queryKeys } from '@/api/query-client';
import { messageForCode } from '@/i18n/errors.fr';
import { CACHE_KEY, readCache, writeCache } from '@/lib/offline-cache';
import { withDevContacts } from '@/lib/dev-contacts';
import { uuidV7 } from '@/lib/uuidv7';

export interface UseBeneficiariesResult {
  contacts: readonly Beneficiary[];
  isLoading: boolean;
  hasError: boolean;
  errorMessage: string | undefined;
  create: (body: CreateBeneficiaryRequest) => Promise<Beneficiary>;
  isCreating: boolean;
}

export function useBeneficiaries(): UseBeneficiariesResult {
  const queryClient = useQueryClient();

  const query = useQuery({
    queryKey: queryKeys.beneficiaries,
    queryFn: async () => {
      const list = await beneficiaryApi.list();
      writeCache(CACHE_KEY.BENEFICIARIES, list);
      return list;
    },
    initialData: () =>
      readCache(CACHE_KEY.BENEFICIARIES, (v) => z.array(beneficiarySchema).parse(v)) ?? undefined,
  });

  const mutation = useMutation({
    // Adding a beneficiary is a step-up-protected mutation server-side, so it carries an
    // idempotency key: a double tap must not create two identical contacts.
    mutationFn: (body: CreateBeneficiaryRequest) => beneficiaryApi.create(body, uuidV7()),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.beneficiaries });
    },
  });

  const contacts = useMemo(() => {
    const server = query.data ?? [];
    const blockedRemoved = server.filter((contact) => !contact.isBlocked);
    const sorted = [...blockedRemoved].sort((left, right) => {
      const leftUsed = left.lastUsedAt === null ? 0 : Date.parse(left.lastUsedAt);
      const rightUsed = right.lastUsedAt === null ? 0 : Date.parse(right.lastUsedAt);
      if (leftUsed !== rightUsed) return rightUsed - leftUsed;
      return right.useCount - left.useCount;
    });
    return withDevContacts(sorted);
  }, [query.data]);

  const create = useCallback(
    (body: CreateBeneficiaryRequest) => mutation.mutateAsync(body),
    [mutation],
  );

  return {
    contacts,
    isLoading: query.isPending,
    hasError: query.isError,
    errorMessage: query.isError
      ? isApiError(query.error)
        ? messageForCode(query.error.code)
        : messageForCode(undefined)
      : undefined,
    create,
    isCreating: mutation.isPending,
  };
}
