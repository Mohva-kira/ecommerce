/**
 * The conversational transfer flow — a small, explicit state machine.
 *
 * This is the one piece of genuine client state in the app, so it is a Zustand store
 * rather than a query cache. Everything it holds is a user intent that has not yet been
 * sent anywhere: the amount typed, the beneficiary chosen, which step the dialogue is
 * on, and the idempotency key.
 *
 * **The idempotency key is minted by `start()`**, i.e. the moment the conversational
 * flow begins, and is reused verbatim for every attempt until the flow is reset. That is
 * the acted decision recorded in progress-tracker.md, and it is what makes success
 * criterion #2 hold: a repeated tap, a dropped connection mid-POST or a retry after a
 * 3DS abandon all carry the same key, so the server's unique index collapses them into
 * one transaction. Minting it at submit time instead would give every retry a new key
 * and defeat the whole mechanism.
 *
 * Modelled as a discriminated transition table rather than free-form setters, so an
 * illegal jump (choosing a beneficiary before an amount exists) cannot happen by
 * accident — `canTransition` is the single gate.
 */
import { create } from 'zustand';
import type { Beneficiary, PayoutCountry, PayoutOperator, Quote } from '@corridor/shared';
import { uuidV7 } from '@/lib/uuidv7';

/** The dialogue steps, in order. */
export const FLOW_STEP = {
  /** Nothing typed yet; the agent has asked for an amount. */
  AMOUNT: 'AMOUNT',
  /** An amount is set and a quote is being resolved or is resolved. */
  BENEFICIARY: 'BENEFICIARY',
  /** Amount and beneficiary known; the recap is shown for confirmation. */
  REVIEW: 'REVIEW',
  /** The step-up sheet is up, waiting for biometrics or PIN. */
  AUTHORIZING: 'AUTHORIZING',
  /** The transfer has been created; the client is driving pay-in / polling. */
  EXECUTING: 'EXECUTING',
  /** Terminal for this flow: the outcome screen owns the display from here. */
  SETTLED: 'SETTLED',
} as const;
export type FlowStep = (typeof FLOW_STEP)[keyof typeof FLOW_STEP];

/** Who said what, for the message thread. */
export interface FlowMessage {
  readonly id: string;
  readonly author: 'AGENT' | 'USER';
  readonly text: string;
  /** Marks a message that should render a widget rather than plain text. */
  readonly widget?: 'AMOUNT_PILLS' | 'CONTACTS' | 'SUMMARY' | 'SKELETON';
}

/** A beneficiary target: either an existing contact or a number typed inline. */
export type FlowTarget =
  | { readonly kind: 'EXISTING'; readonly beneficiary: Beneficiary }
  | {
      readonly kind: 'NEW';
      readonly fullName: string;
      readonly msisdnE164: string;
      readonly country: PayoutCountry;
      readonly operator: PayoutOperator;
      readonly saveToContacts: boolean;
    };

interface TransferFlowState {
  step: FlowStep;
  /** UUIDv7, minted by `start()`, reused across every retry of this flow. */
  idempotencyKey: string | null;
  amountEurCents: bigint | null;
  target: FlowTarget | null;
  quote: Quote | null;
  transferId: string | null;
  messages: readonly FlowMessage[];

  start: () => void;
  setAmount: (amountEurCents: bigint) => void;
  setTarget: (target: FlowTarget) => void;
  setQuote: (quote: Quote | null) => void;
  toReview: () => void;
  toAuthorizing: () => void;
  toExecuting: (transferId: string) => void;
  toSettled: () => void;
  /** Steps back one stage, e.g. the user wants to change the amount from the recap. */
  back: () => void;
  pushMessage: (message: Omit<FlowMessage, 'id'>) => void;
  reset: () => void;
}

/**
 * Legal transitions. Anything not listed is refused.
 *
 * Note that AUTHORIZING -> REVIEW is legal (the user cancelled the step-up sheet) while
 * EXECUTING -> REVIEW is not: once a transfer has been created server-side, the only way
 * out is its own outcome. Allowing a step back there is how a user would create a second
 * transaction for the same intent.
 */
const TRANSITIONS: Readonly<Record<FlowStep, readonly FlowStep[]>> = {
  [FLOW_STEP.AMOUNT]: [FLOW_STEP.BENEFICIARY],
  [FLOW_STEP.BENEFICIARY]: [FLOW_STEP.AMOUNT, FLOW_STEP.REVIEW],
  [FLOW_STEP.REVIEW]: [FLOW_STEP.BENEFICIARY, FLOW_STEP.AUTHORIZING],
  [FLOW_STEP.AUTHORIZING]: [FLOW_STEP.REVIEW, FLOW_STEP.EXECUTING],
  [FLOW_STEP.EXECUTING]: [FLOW_STEP.SETTLED],
  [FLOW_STEP.SETTLED]: [FLOW_STEP.AMOUNT],
};

export function canTransition(from: FlowStep, to: FlowStep): boolean {
  return TRANSITIONS[from].includes(to);
}

const GREETING: FlowMessage = {
  id: 'agent:greeting',
  author: 'AGENT',
  text: 'Bonjour. Combien souhaitez-vous envoyer aujourd’hui ?',
  widget: 'AMOUNT_PILLS',
};

function initialState(): Pick<
  TransferFlowState,
  'step' | 'idempotencyKey' | 'amountEurCents' | 'target' | 'quote' | 'transferId' | 'messages'
> {
  return {
    step: FLOW_STEP.AMOUNT,
    idempotencyKey: null,
    amountEurCents: null,
    target: null,
    quote: null,
    transferId: null,
    messages: [GREETING],
  };
}

export const useTransferFlowStore = create<TransferFlowState>((set, get) => ({
  ...initialState(),

  /**
   * Opens a flow and mints the idempotency key. Idempotent itself: calling it on an
   * already-started flow keeps the existing key, so a remount of the conversational
   * screen does not silently start a second logical transfer.
   */
  start() {
    if (get().idempotencyKey !== null) return;
    set({ ...initialState(), idempotencyKey: uuidV7() });
  },

  setAmount(amountEurCents) {
    const { step } = get();
    if (amountEurCents <= 0n) return;
    set({
      amountEurCents,
      quote: null,
      step: canTransition(step, FLOW_STEP.BENEFICIARY) ? FLOW_STEP.BENEFICIARY : step,
    });
  },

  setTarget(target) {
    set({ target });
  },

  setQuote(quote) {
    set({ quote });
  },

  toReview() {
    const { step, amountEurCents, target } = get();
    if (amountEurCents === null || target === null) return;
    if (!canTransition(step, FLOW_STEP.REVIEW)) return;
    set({ step: FLOW_STEP.REVIEW });
  },

  toAuthorizing() {
    const { step, quote } = get();
    // No authorization without a server-issued quote: the amounts shown must be the
    // amounts charged (success criterion #3), and only the quote guarantees that.
    if (quote === null || !canTransition(step, FLOW_STEP.AUTHORIZING)) return;
    set({ step: FLOW_STEP.AUTHORIZING });
  },

  toExecuting(transferId) {
    const { step } = get();
    if (!canTransition(step, FLOW_STEP.EXECUTING)) return;
    set({ step: FLOW_STEP.EXECUTING, transferId });
  },

  toSettled() {
    const { step } = get();
    if (!canTransition(step, FLOW_STEP.SETTLED)) return;
    set({ step: FLOW_STEP.SETTLED });
  },

  back() {
    const { step } = get();
    switch (step) {
      case FLOW_STEP.BENEFICIARY:
        set({ step: FLOW_STEP.AMOUNT, quote: null });
        return;
      case FLOW_STEP.REVIEW:
        set({ step: FLOW_STEP.BENEFICIARY });
        return;
      case FLOW_STEP.AUTHORIZING:
        set({ step: FLOW_STEP.REVIEW });
        return;
      // No way back from these: a created transaction owns its own outcome.
      case FLOW_STEP.AMOUNT:
      case FLOW_STEP.EXECUTING:
      case FLOW_STEP.SETTLED:
        return;
    }
  },

  pushMessage(message) {
    set((state) => ({
      messages: [...state.messages, { ...message, id: uuidV7() }],
    }));
  },

  /** Ends the flow and burns the idempotency key: the next transfer is a new intent. */
  reset() {
    set(initialState());
  },
}));
