/**
 * Quote resolution.
 *
 * Two distinct numbers live here and must not be confused:
 *
 *  - the **preview**, computed on-device with `eurCentsToXof` from `@corridor/shared`,
 *    shown live while the user types. It is the gross amount at the legal parity, with
 *    no fee deducted, because no fee is known before the server answers;
 *  - the **quote**, issued by the server, which is authoritative and carries the fee,
 *    the principal, the payout, the residual and an `expiresAt`. It is the only thing the
 *    transfer may reference, which is what makes success criterion #3 enforceable rather
 *    than a promise.
 *
 * The preview is memoised on the BigInt amount: it is recomputed on every keystroke and
 * the conversational screen must hold 60 FPS while the glass surfaces animate.
 */
import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import {
  EUR_XOF_PARITY_DISPLAY,
  QUOTE_TTL_SECONDS,
  eurCentsToXof,
  fromMinorUnits,
  toMinorUnits,
  xofRemainder,
} from '@corridor/shared';
import type { PayoutCountry, PayoutOperator, Quote } from '@corridor/shared';
import { quoteApi } from '@/api/endpoints';
import { queryKeys } from '@/api/query-client';
import { isApiError } from '@/api/errors';
import { messageForCode } from '@/i18n/errors.fr';

export interface QuotePreview {
  readonly payoutXofUnits: bigint;
  readonly residualNumerator: bigint;
  readonly residualDenominator: bigint;
  readonly parityDisplay: string;
}

export interface UseQuoteArgs {
  amountEurCents: bigint | null;
  country: PayoutCountry;
  operator: PayoutOperator;
  /** Set false while the user is still typing, to avoid a quote per keystroke. */
  enabled?: boolean;
}

export interface UseQuoteResult {
  /** On-device estimate, available instantly and offline. */
  preview: QuotePreview | null;
  /** Server-issued quote. Null until it resolves. */
  quote: Quote | undefined;
  isLoading: boolean;
  hasError: boolean;
  errorMessage: string | undefined;
  /** Seconds until the quote expires, or null when there is no quote. */
  secondsUntilExpiry: number | null;
  refetch: () => void;
}

export function useQuote({
  amountEurCents,
  country,
  operator,
  enabled = true,
}: UseQuoteArgs): UseQuoteResult {
  const preview = useMemo<QuotePreview | null>(() => {
    if (amountEurCents === null || amountEurCents <= 0n) return null;
    const residual = xofRemainder(amountEurCents);
    return {
      payoutXofUnits: eurCentsToXof(amountEurCents),
      residualNumerator: residual.numerator,
      residualDenominator: residual.denominator,
      parityDisplay: EUR_XOF_PARITY_DISPLAY,
    };
  }, [amountEurCents]);

  const amountKey = amountEurCents === null ? '' : toMinorUnits(amountEurCents);

  const query = useQuery({
    queryKey: queryKeys.quote(amountKey, country, operator),
    queryFn: () =>
      quoteApi.create({
        // `minorUnitsSchema` is a branded string; the cast is the documented way to hand
        // a serialized BigInt to a branded schema without widening the DTO.
        amountEurCents: toMinorUnits(amountEurCents ?? 0n) as never,
        country,
        operator,
      }),
    enabled: enabled && amountEurCents !== null && amountEurCents > 0n,
    // A quote is valid for QUOTE_TTL_SECONDS server-side; refetching sooner is waste,
    // refetching later means handing the server an expired quote.
    staleTime: (QUOTE_TTL_SECONDS - 60) * 1_000,
    gcTime: QUOTE_TTL_SECONDS * 1_000,
  });

  const secondsUntilExpiry = useMemo(() => {
    if (query.data === undefined) return null;
    const remaining = Math.floor((Date.parse(query.data.expiresAt) - Date.now()) / 1_000);
    return remaining > 0 ? remaining : 0;
  }, [query.data]);

  return {
    preview,
    quote: query.data,
    isLoading: query.isPending && query.fetchStatus === 'fetching',
    hasError: query.isError,
    errorMessage: query.isError ? resolveMessage(query.error) : undefined,
    secondsUntilExpiry,
    refetch: () => void query.refetch(),
  };
}

/** Parses a quote's amounts into BigInt once, for the recap and the receipt. */
export interface ParsedQuote {
  readonly grossEurCents: bigint;
  readonly feeEurCents: bigint;
  readonly principalEurCents: bigint;
  readonly payoutXofUnits: bigint;
  readonly residualNumerator: bigint;
  readonly residualDenominator: bigint;
}

export function parseQuote(quote: Quote): ParsedQuote {
  return {
    grossEurCents: fromMinorUnits(quote.grossEurCents),
    feeEurCents: fromMinorUnits(quote.feeEurCents),
    principalEurCents: fromMinorUnits(quote.principalEurCents),
    payoutXofUnits: fromMinorUnits(quote.payoutXofUnits),
    residualNumerator: BigInt(quote.roundingResidualXofNumerator),
    residualDenominator: BigInt(quote.roundingResidualXofDenominator),
  };
}

function resolveMessage(error: unknown): string {
  return isApiError(error) ? messageForCode(error.code) : messageForCode(undefined);
}
