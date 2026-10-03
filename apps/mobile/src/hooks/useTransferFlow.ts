/**
 * The transfer orchestration hook. All of the flow's business logic lives here; the
 * screens under `app/` only render what it exposes (code-standards.md "Isolation de la
 * logique métier").
 *
 * What it owns:
 *  - the conversational machine (delegated to `useTransferFlowStore`);
 *  - minting and reusing the UUIDv7 idempotency key across retries;
 *  - creating the transfer with the step-up assertion attached;
 *  - driving the five pay-in paths of the STUB provider (`nextAction`);
 *  - polling the transaction while its status is in `IN_FLIGHT_TX_STATUSES`;
 *  - converting a `CEILING_EXCEEDED` failure into a Tier 2 KYC requirement.
 *
 * What it deliberately does not own: the step-up prompt itself (`useStepUp`) and the
 * quote (`useQuote`). Each of the three is testable alone.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { IN_FLIGHT_TX_STATUSES, TX_STATUS } from '@corridor/shared';
import type {
  CreateTransferRequest,
  PayInAction,
  StepUpAssertion,
  Transfer,
  TxStatus,
} from '@corridor/shared';
import { transferApi } from '@/api/endpoints';
import { isApiError } from '@/api/errors';
import { queryKeys } from '@/api/query-client';
import { messageForCode } from '@/i18n/errors.fr';
import { requiredTierForError } from './useKycTier';
import { FLOW_STEP, useTransferFlowStore } from '@/store/transfer-flow.store';
import type { FlowStep, FlowTarget } from '@/store/transfer-flow.store';

/** How often the transfer is polled while it is still in flight. */
const POLL_INTERVAL_MS = 2_000;

export interface TierRequirement {
  readonly requiredTier: 'TIER_1' | 'TIER_2';
  readonly remainingXofUnits: string;
  readonly limitXofUnits: string;
}

export interface UseTransferFlowResult {
  step: FlowStep;
  idempotencyKey: string | null;
  amountEurCents: bigint | null;
  target: FlowTarget | null;
  transferId: string | null;

  /** The live transaction, polled while in flight. */
  transfer: Transfer | undefined;
  /** What the client must do next for the pay-in leg. */
  nextAction: PayInAction | null;

  isSubmitting: boolean;
  isPolling: boolean;
  hasError: boolean;
  errorMessage: string | undefined;
  /** Non-null when the failure was a ceiling breach: route into the Tier 2 KYC flow. */
  tierRequirement: TierRequirement | null;

  setAmount: (amountEurCents: bigint) => void;
  setTarget: (target: FlowTarget) => void;
  toReview: () => void;
  openStepUp: () => void;
  cancelStepUp: () => void;
  /** Submits the transfer. Safe to call again after a failure: same idempotency key. */
  submit: (stepUp: StepUpAssertion) => Promise<Transfer | null>;
  /** STUB provider path: confirms the pay-in with no payment sheet. */
  confirmStubPayIn: () => Promise<void>;
  /** Called when the 3DS web view returns, to resume polling. */
  resumeAfter3ds: () => void;
  reset: () => void;
}

export function useTransferFlow(): UseTransferFlowResult {
  const queryClient = useQueryClient();

  const step = useTransferFlowStore((s) => s.step);
  const idempotencyKey = useTransferFlowStore((s) => s.idempotencyKey);
  const amountEurCents = useTransferFlowStore((s) => s.amountEurCents);
  const target = useTransferFlowStore((s) => s.target);
  const quote = useTransferFlowStore((s) => s.quote);
  const transferId = useTransferFlowStore((s) => s.transferId);

  const start = useTransferFlowStore((s) => s.start);
  const setAmountInStore = useTransferFlowStore((s) => s.setAmount);
  const setTargetInStore = useTransferFlowStore((s) => s.setTarget);
  const toReviewInStore = useTransferFlowStore((s) => s.toReview);
  const toAuthorizing = useTransferFlowStore((s) => s.toAuthorizing);
  const toExecuting = useTransferFlowStore((s) => s.toExecuting);
  const toSettled = useTransferFlowStore((s) => s.toSettled);
  const back = useTransferFlowStore((s) => s.back);
  const resetStore = useTransferFlowStore((s) => s.reset);

  const [nextAction, setNextAction] = useState<PayInAction | null>(null);
  const [tierRequirement, setTierRequirement] = useState<TierRequirement | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | undefined>(undefined);

  // Minting the key on mount, not on submit: the key identifies the user's *intent*, so
  // every retry of that intent must carry the same one (progress-tracker.md).
  useEffect(() => {
    start();
  }, [start]);

  const createMutation = useMutation({
    mutationFn: async (stepUp: StepUpAssertion) => {
      if (quote === null) throw new Error('no quote attached to the flow');
      if (target === null) throw new Error('no beneficiary attached to the flow');
      if (idempotencyKey === null) throw new Error('the flow was not started');

      const body: CreateTransferRequest = {
        quoteId: quote.id,
        stepUp,
        ...(target.kind === 'EXISTING'
          ? { beneficiaryId: target.beneficiary.id }
          : {
              newBeneficiary: {
                fullName: target.fullName,
                msisdnE164: target.msisdnE164,
                operator: target.operator,
                country: target.country,
                saveToContacts: target.saveToContacts,
              },
            }),
      };
      return transferApi.create(body, idempotencyKey);
    },
    onSuccess: (response) => {
      setErrorMessage(undefined);
      setTierRequirement(null);
      setNextAction(response.nextAction);
      queryClient.setQueryData(queryKeys.transfer(response.transfer.id), response.transfer);
      toExecuting(response.transfer.id);
    },
    onError: (error: unknown) => {
      // Success criterion #4: a ceiling breach is not a dead end, it is the KYC entry.
      const requirement = requiredTierForError(error);
      if (requirement !== null) {
        setTierRequirement({
          requiredTier: requirement.requiredTier,
          remainingXofUnits: requirement.details.remainingXofUnits,
          limitXofUnits: requirement.details.limitXofUnits,
        });
      }
      setErrorMessage(isApiError(error) ? messageForCode(error.code) : messageForCode(undefined));
    },
  });

  const transferQuery = useQuery({
    queryKey: transferId === null ? ['transfers', 'none'] : queryKeys.transfer(transferId),
    queryFn: () => transferApi.get(transferId ?? ''),
    enabled: transferId !== null,
    // Polls only while the status is non-terminal. `IN_FLIGHT_TX_STATUSES` from
    // `@corridor/shared` is the single definition of "still moving", so the client cannot
    // disagree with the server's FSM about when to stop.
    refetchInterval: (query) => {
      const status = query.state.data?.status;
      if (status === undefined) return POLL_INTERVAL_MS;
      return IN_FLIGHT_TX_STATUSES.has(status) ? POLL_INTERVAL_MS : false;
    },
  });

  const transfer = transferQuery.data;
  const status: TxStatus | undefined = transfer?.status;

  // The flow settles when the transaction leaves the in-flight set. The history list is
  // invalidated at that point so the user's own list is correct when they navigate to it.
  useEffect(() => {
    if (status === undefined) return;
    if (!IN_FLIGHT_TX_STATUSES.has(status)) {
      toSettled();
      void queryClient.invalidateQueries({ queryKey: queryKeys.transfers });
      void queryClient.invalidateQueries({ queryKey: queryKeys.profile });
    }
  }, [queryClient, status, toSettled]);

  const confirmStubPayIn = useCallback(async () => {
    if (nextAction === null || nextAction.kind !== 'STUB_CONFIRM') return;
    if (transferId === null || idempotencyKey === null) return;
    try {
      const updated = await transferApi.confirmStubPayIn(
        transferId,
        nextAction.confirmToken,
        idempotencyKey,
      );
      queryClient.setQueryData(queryKeys.transfer(transferId), updated);
      setNextAction(null);
    } catch (error: unknown) {
      setErrorMessage(isApiError(error) ? messageForCode(error.code) : messageForCode(undefined));
    }
  }, [idempotencyKey, nextAction, queryClient, transferId]);

  const resumeAfter3ds = useCallback(() => {
    setNextAction(null);
    if (transferId !== null) {
      void queryClient.invalidateQueries({ queryKey: queryKeys.transfer(transferId) });
    }
  }, [queryClient, transferId]);

  const submit = useCallback(
    async (stepUp: StepUpAssertion): Promise<Transfer | null> => {
      try {
        const response = await createMutation.mutateAsync(stepUp);
        return response.transfer;
      } catch {
        // The error is already surfaced by `onError`; returning null keeps the caller
        // from having to catch as well.
        return null;
      }
    },
    [createMutation],
  );

  const reset = useCallback(() => {
    setNextAction(null);
    setTierRequirement(null);
    setErrorMessage(undefined);
    resetStore();
    // A fresh flow needs a fresh idempotency key; `reset` nulls it and `start` mints it.
    start();
  }, [resetStore, start]);

  const isPolling = useMemo(
    () => status !== undefined && IN_FLIGHT_TX_STATUSES.has(status),
    [status],
  );

  return {
    step,
    idempotencyKey,
    amountEurCents,
    target,
    transferId,
    transfer,
    nextAction,
    isSubmitting: createMutation.isPending,
    isPolling,
    hasError: errorMessage !== undefined,
    errorMessage,
    tierRequirement,
    setAmount: setAmountInStore,
    setTarget: setTargetInStore,
    toReview: toReviewInStore,
    openStepUp: toAuthorizing,
    cancelStepUp: back,
    submit,
    confirmStubPayIn,
    resumeAfter3ds,
    reset,
  };
}

/** Whether a settled transfer is a user-facing success. */
export function isSuccessfulOutcome(status: TxStatus): boolean {
  return status === TX_STATUS.COMPLETED || status === TX_STATUS.PAYOUT_CONFIRMED;
}

export { FLOW_STEP };
