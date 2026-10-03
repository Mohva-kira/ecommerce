/**
 * The transaction state machine, as DATA.
 *
 * One declarative table, no scattered `if`s. That is not a style preference: with
 * the rules in one place, "is there any path from AWAITING_PAYIN_AUTH into a payout
 * state?" is a question a unit test can answer exhaustively, and invariant #2 becomes
 * checkable rather than reviewable.
 *
 * KEY RULES encoded below:
 *
 *  - There is NO edge from `DRAFT` or `AWAITING_PAYIN_AUTH` into any `PAYOUT_*`
 *    state. The only entry into the payout phase is from `PAYIN_RESERVED`. This is
 *    architecture.md invariant #2 — funds authorized before any payout order leaves —
 *    expressed structurally, so it cannot be bypassed by a worker that forgot to check.
 *  - `PAYOUT_UNKNOWN` has NO edge to `PAYIN_VOIDING`. Never auto-void from an
 *    indeterminate dispatch: that is exactly how funds are lost (we cancel the card
 *    authorization, then the operator settles the disbursement anyway). The only ways
 *    out are a definitive provider answer or human reconciliation.
 *  - The six terminal states have empty edge lists, matching
 *    `TERMINAL_TX_STATUSES` in @corridor/shared. A unit test asserts the two agree,
 *    so the contract and the engine cannot drift.
 */
import { TERMINAL_TX_STATUSES, TX_STATUS, TX_STATUS_VALUES, type TxStatus } from '@corridor/shared';

/**
 * Which kind of caller is allowed to apply an edge.
 *
 * Recorded per edge because the driver is the clearest statement of who owns a
 * decision: an HTTP request may reserve funds, but only a worker may dispatch a
 * payout, and only reconciliation (automated or human) may resolve an unknown.
 */
export const TRANSITION_DRIVER = {
  /** Inside the user's HTTP request. */
  HTTP: 'HTTP',
  /** A BullMQ processor. */
  WORKER: 'WORKER',
  /** A verified provider webhook. */
  WEBHOOK: 'WEBHOOK',
  /** An admin acting through /admin/v1, under audit (and dual control where required). */
  ADMIN: 'ADMIN',
} as const;
export type TransitionDriver = (typeof TRANSITION_DRIVER)[keyof typeof TRANSITION_DRIVER];

const { HTTP, WORKER, WEBHOOK, ADMIN } = TRANSITION_DRIVER;

export interface EdgeSpec {
  readonly to: TxStatus;
  readonly drivers: readonly TransitionDriver[];
  readonly why: string;
}

/**
 * The full edge table. `Record` over every status, so adding a state to
 * @corridor/shared without describing its edges is a compile error.
 */
export const TRANSITION_TABLE: Readonly<Record<TxStatus, readonly EdgeSpec[]>> = {
  [TX_STATUS.DRAFT]: [
    { to: TX_STATUS.COMPLIANCE_PENDING, drivers: [HTTP], why: 'compliance gate entered' },
    {
      to: TX_STATUS.COMPLIANCE_REJECTED,
      drivers: [HTTP],
      why: 'sanctions hit, ceiling exceeded or tier insufficient — refused before any debit',
    },
    {
      to: TX_STATUS.EXPIRED,
      drivers: [WORKER],
      why: 'the draft was abandoned before a PaymentIntent existed',
    },
  ],

  [TX_STATUS.COMPLIANCE_PENDING]: [
    {
      to: TX_STATUS.AWAITING_PAYIN_AUTH,
      drivers: [HTTP],
      why: 'cleared; a PaymentIntent was created and 3DS is required',
    },
    // There is deliberately NO edge from here to PAYIN_RESERVED. A provider that
    // authorizes synchronously (no 3DS) still goes through AWAITING_PAYIN_AUTH and the
    // webhook processor, so reservation - and the J1 journal that must accompany it - has
    // exactly one door.
    {
      to: TX_STATUS.PAYIN_FAILED,
      // WORKER covers a request that died between the compliance commit and the provider
      // call, leaving the transaction here with a live ceiling hold.
      // ADMIN closes a case whose screening review ended in CLEAR: the sender already got
      // an "under review" answer and no payment intent exists, so the transfer cannot
      // resume and must be re-submitted.
      drivers: [HTTP, WEBHOOK, WORKER, ADMIN],
      why: 'the card was declined, the request died before the provider, or a review closed',
    },
    {
      to: TX_STATUS.COMPLIANCE_REJECTED,
      drivers: [HTTP, WORKER, ADMIN],
      why: 'a potential match was reviewed and confirmed, or the gate refused',
    },
  ],

  // Terminal.
  [TX_STATUS.COMPLIANCE_REJECTED]: [],

  [TX_STATUS.AWAITING_PAYIN_AUTH]: [
    {
      to: TX_STATUS.PAYIN_RESERVED,
      drivers: [WEBHOOK, HTTP],
      why: 'the 3DS challenge succeeded and the authorization is held',
    },
    {
      to: TX_STATUS.PAYIN_FAILED,
      drivers: [WEBHOOK, WORKER],
      why: 'declined after the challenge, or the challenge window elapsed',
    },
    {
      to: TX_STATUS.EXPIRED,
      drivers: [WORKER],
      why: 'the 3DS abandonment sweep fired (default 15 min) — the hold must be released',
    },
    // NOTE the absence of any PAYOUT_* edge here. Invariant #2.
  ],

  [TX_STATUS.PAYIN_RESERVED]: [
    {
      to: TX_STATUS.PAYOUT_QUEUED,
      // WORKER only. Entry into the payout phase is event-driven (the webhook handler
      // enqueues the dispatch job, and the dispatch processor applies this edge). An HTTP
      // request opening phase 2 would sidestep the queue and put the 2PC ordering of
      // invariant #2 in the hands of whichever request handler got there first.
      drivers: [WORKER],
      why: 'phase 1 complete; the disbursement order may now be enqueued',
    },
    {
      to: TX_STATUS.PAYIN_VOIDING,
      drivers: [WORKER, ADMIN],
      why: 'async screening downgraded the transfer, or float ran out before dispatch',
    },
    {
      to: TX_STATUS.EXPIRED,
      drivers: [WORKER],
      why: 'the card authorization expired before it could be used',
    },
  ],

  // Terminal.
  [TX_STATUS.PAYIN_FAILED]: [],

  [TX_STATUS.PAYOUT_QUEUED]: [
    { to: TX_STATUS.PAYOUT_DISPATCHED, drivers: [WORKER], why: 'the operator accepted the order' },
    {
      to: TX_STATUS.PAYOUT_CONFIRMED,
      drivers: [WORKER, WEBHOOK],
      why: 'the operator credited the wallet synchronously',
    },
    {
      to: TX_STATUS.PAYOUT_REJECTED,
      drivers: [WORKER, WEBHOOK],
      why: 'a deterministic refusal (bad MSISDN, wallet limit, operator closed)',
    },
    {
      to: TX_STATUS.PAYOUT_UNKNOWN,
      drivers: [WORKER],
      why: 'the dispatch outcome is indeterminate (timeout, 5xx, malformed answer)',
    },
  ],

  [TX_STATUS.PAYOUT_DISPATCHED]: [
    {
      to: TX_STATUS.PAYOUT_CONFIRMED,
      drivers: [WORKER, WEBHOOK],
      why: 'a poll or a webhook confirmed the credit',
    },
    {
      to: TX_STATUS.PAYOUT_REJECTED,
      drivers: [WORKER, WEBHOOK],
      why: 'the operator reversed its acceptance',
    },
    {
      to: TX_STATUS.PAYOUT_UNKNOWN,
      drivers: [WORKER],
      why: 'the status endpoint became unreachable or ambiguous',
    },
    {
      to: TX_STATUS.RECONCILIATION_REQUIRED,
      drivers: [WORKER],
      why: 'the poll ladder was exhausted without a definitive answer',
    },
  ],

  [TX_STATUS.PAYOUT_CONFIRMED]: [
    {
      to: TX_STATUS.PAYIN_CAPTURING,
      drivers: [WORKER],
      why: 'phase 2 confirmed; the pay-in may now be captured',
    },
  ],

  [TX_STATUS.PAYIN_CAPTURING]: [
    { to: TX_STATUS.COMPLETED, drivers: [WORKER, WEBHOOK], why: 'the capture settled' },
    {
      to: TX_STATUS.CAPTURE_FAILED,
      drivers: [WORKER],
      why: 'the capture exhausted its retries: money went out and never came in',
    },
  ],

  // Terminal.
  [TX_STATUS.COMPLETED]: [],

  [TX_STATUS.PAYOUT_REJECTED]: [
    {
      to: TX_STATUS.PAYIN_VOIDING,
      drivers: [WORKER],
      why: 'the authorization was never captured, so it is voided (success criterion #5)',
    },
    {
      to: TX_STATUS.REFUND_PENDING,
      drivers: [WORKER, ADMIN],
      why: 'the pay-in was already captured, so compensation is a refund',
    },
  ],

  [TX_STATUS.PAYIN_VOIDING]: [
    { to: TX_STATUS.REVERSED, drivers: [WORKER, WEBHOOK], why: 'the authorization was cancelled' },
    {
      // A void is refused once the charge is captured. The remedy is a refund, not a
      // retry: retrying a void that can never succeed would burn the SLA and leave the
      // customer debited.
      to: TX_STATUS.REFUND_PENDING,
      drivers: [WORKER],
      why: 'void impossible, the charge was already captured',
    },
    {
      to: TX_STATUS.RECONCILIATION_REQUIRED,
      drivers: [WORKER],
      why: 'the void itself failed; a human must confirm the hold was released',
    },
  ],

  // Terminal.
  [TX_STATUS.REVERSED]: [],

  [TX_STATUS.REFUND_PENDING]: [
    { to: TX_STATUS.REFUNDED, drivers: [WORKER, WEBHOOK], why: 'the provider confirmed the refund' },
    {
      to: TX_STATUS.RECONCILIATION_REQUIRED,
      drivers: [WORKER],
      why: 'the refund failed or stalled',
    },
  ],

  // Terminal.
  [TX_STATUS.REFUNDED]: [],

  [TX_STATUS.PAYOUT_UNKNOWN]: [
    {
      to: TX_STATUS.PAYOUT_CONFIRMED,
      drivers: [WORKER, WEBHOOK, ADMIN],
      why: 'the operator finally answered: the wallet WAS credited',
    },
    {
      to: TX_STATUS.PAYOUT_REJECTED,
      drivers: [WORKER, WEBHOOK, ADMIN],
      why: 'the operator finally answered: the order was NOT executed',
    },
    {
      to: TX_STATUS.RECONCILIATION_REQUIRED,
      drivers: [WORKER],
      why: 'escalated after the unknown-resolution SLA (default T+5 min)',
    },
    // NOTE: no PAYIN_VOIDING edge. Voiding an indeterminate dispatch is the single
    // most expensive mistake available here.
  ],

  [TX_STATUS.RECONCILIATION_REQUIRED]: [
    // WEBHOOK is allowed here on purpose. A late operator callback is exactly how an
    // indeterminate payout is supposed to resolve; refusing it would strand the transfer
    // in reconciliation while the answer sits in a stored webhook.
    {
      to: TX_STATUS.PAYOUT_CONFIRMED,
      drivers: [WORKER, WEBHOOK, ADMIN],
      why: 'reconciled as credited',
    },
    {
      to: TX_STATUS.PAYOUT_REJECTED,
      drivers: [WORKER, WEBHOOK, ADMIN],
      why: 'reconciled as not executed',
    },
    { to: TX_STATUS.PAYIN_VOIDING, drivers: [ADMIN], why: 'a human confirmed nothing was disbursed' },
    { to: TX_STATUS.REFUND_PENDING, drivers: [ADMIN], why: 'already captured; refund under dual control' },
    { to: TX_STATUS.COMPLETED, drivers: [ADMIN], why: 'capture confirmed out of band' },
    { to: TX_STATUS.CAPTURE_FAILED, drivers: [ADMIN], why: 'written off as an uncollectible pay-in' },
    { to: TX_STATUS.REVERSED, drivers: [ADMIN], why: 'confirmed voided out of band' },
  ],

  // Terminal.
  [TX_STATUS.EXPIRED]: [],

  [TX_STATUS.CAPTURE_FAILED]: [
    {
      to: TX_STATUS.PAYIN_CAPTURING,
      drivers: [ADMIN],
      why: 'a human retries the capture (e.g. after the issuer recovered)',
    },
    {
      to: TX_STATUS.RECONCILIATION_REQUIRED,
      drivers: [WORKER, ADMIN],
      why: 'handed to treasury as a loss to write off',
    },
  ],
};

/**
 * The plain adjacency view the spec calls for:
 * `Readonly<Record<TxStatus, readonly TxStatus[]>>`.
 */
export const TRANSITIONS: Readonly<Record<TxStatus, readonly TxStatus[]>> = Object.freeze(
  // Built by reducing over the table's own keys rather than via `Object.fromEntries`,
  // which widens the key type to `string` and would need a cast. The accumulator is
  // typed from the start, so the result is checked rather than asserted.
  TX_STATUS_VALUES.reduce(
    (acc, status) => {
      acc[status] = TRANSITION_TABLE[status].map((e) => e.to);
      return acc;
    },
    {} as Record<TxStatus, readonly TxStatus[]>,
  ),
);

export function canTransition(from: TxStatus, to: TxStatus): boolean {
  return TRANSITION_TABLE[from].some((edge) => edge.to === to);
}

export function edge(from: TxStatus, to: TxStatus): EdgeSpec | undefined {
  return TRANSITION_TABLE[from].find((e) => e.to === to);
}

export function isDriverAllowed(from: TxStatus, to: TxStatus, driver: TransitionDriver): boolean {
  return edge(from, to)?.drivers.includes(driver) ?? false;
}

export function isTerminal(status: TxStatus): boolean {
  return TRANSITION_TABLE[status].length === 0;
}

/** Statuses from which the payout phase can be entered. Exactly one, by design. */
export const PAYOUT_PHASE_ENTRY_POINTS: readonly TxStatus[] = TX_STATUS_VALUES.filter((from) =>
  TRANSITION_TABLE[from].some((e) => e.to === TX_STATUS.PAYOUT_QUEUED),
);

/**
 * Consistency assertion run once at import time rather than only in a test, so a
 * mismatch between the engine and the frozen contract cannot ship even if someone
 * skips the test suite.
 */
(function assertTableAgreesWithContract(): void {
  for (const status of TX_STATUS_VALUES) {
    const terminalInContract = TERMINAL_TX_STATUSES.has(status);
    const terminalInTable = TRANSITION_TABLE[status].length === 0;
    if (terminalInContract !== terminalInTable) {
      throw new Error(
        `FSM/contract mismatch for ${status}: TERMINAL_TX_STATUSES says ${String(
          terminalInContract,
        )} but the transition table says ${String(terminalInTable)}`,
      );
    }
  }
  if (PAYOUT_PHASE_ENTRY_POINTS.length !== 1 || PAYOUT_PHASE_ENTRY_POINTS[0] !== TX_STATUS.PAYIN_RESERVED) {
    throw new Error(
      'invariant #2 violated at the table level: PAYOUT_QUEUED must be reachable only from PAYIN_RESERVED',
    );
  }
})();
