/**
 * The transaction finite state machine.
 *
 * Mapped onto the financial 2-Phase Commit of architecture.md invariant #2:
 * Pay-In must reach PAYIN_RESERVED before any payout order leaves, and capture
 * only happens after the disbursement is confirmed.
 *
 * Two states exist deliberately and must never be collapsed into a neighbour:
 *
 *  - PAYOUT_UNKNOWN — the dispatch outcome is genuinely indeterminate (timeout,
 *    ambiguous operator response). Folding it into PAYOUT_REJECTED is precisely
 *    how funds are lost: we void the card authorization, then the operator
 *    settles the disbursement anyway. code-standards.md "Fail-Safe" forbids
 *    assuming an unverified disbursement either succeeded *or* failed.
 *
 *  - CAPTURE_FAILED — the payout was confirmed but the card capture failed:
 *    money went out and never came in. It is a treasury loss event that must be
 *    visible and alertable, not silently merged with a refund path.
 */
export const TX_STATUS = {
  /** Row created, idempotency claimed, quote attached. */
  DRAFT: 'DRAFT',
  /** Screening and ceiling evaluation in flight. */
  COMPLIANCE_PENDING: 'COMPLIANCE_PENDING',
  /** Sanctions hit, ceiling exceeded, or KYC tier insufficient. Terminal. */
  COMPLIANCE_REJECTED: 'COMPLIANCE_REJECTED',
  /** PaymentIntent created; the client must complete 3D Secure. */
  AWAITING_PAYIN_AUTH: 'AWAITING_PAYIN_AUTH',
  /** Funds authorized, NOT captured. Phase 1 of the 2PC is complete. */
  PAYIN_RESERVED: 'PAYIN_RESERVED',
  /** Authorization declined or 3DS abandoned. Terminal. */
  PAYIN_FAILED: 'PAYIN_FAILED',
  /** Payout dispatch job enqueued. */
  PAYOUT_QUEUED: 'PAYOUT_QUEUED',
  /** Operator accepted the order; payOutRef known. */
  PAYOUT_DISPATCHED: 'PAYOUT_DISPATCHED',
  /** Operator confirmed the wallet was credited. */
  PAYOUT_CONFIRMED: 'PAYOUT_CONFIRMED',
  /** Capture call in flight. */
  PAYIN_CAPTURING: 'PAYIN_CAPTURING',
  /** Captured and credited. Terminal, happy path. */
  COMPLETED: 'COMPLETED',
  /** Operator refused deterministically (bad MSISDN, wallet limit, operator down). */
  PAYOUT_REJECTED: 'PAYOUT_REJECTED',
  /** Compensating: cancelling the card authorization. */
  PAYIN_VOIDING: 'PAYIN_VOIDING',
  /** Authorization voided; nothing was ever debited. Terminal. */
  REVERSED: 'REVERSED',
  /** Already captured but the payout definitively failed; refund issued. */
  REFUND_PENDING: 'REFUND_PENDING',
  /** Refund confirmed by the provider. Terminal. */
  REFUNDED: 'REFUNDED',
  /** Dispatch outcome indeterminate. NEVER auto-void from here. */
  PAYOUT_UNKNOWN: 'PAYOUT_UNKNOWN',
  /** Polling exhausted; reconciliation (automated then human) owns it. */
  RECONCILIATION_REQUIRED: 'RECONCILIATION_REQUIRED',
  /** The card authorization expired before capture. Terminal. */
  EXPIRED: 'EXPIRED',
  /** Payout confirmed, capture failed: money out, money not in. Treasury loss. */
  CAPTURE_FAILED: 'CAPTURE_FAILED',
} as const;

export type TxStatus = (typeof TX_STATUS)[keyof typeof TX_STATUS];

export const TX_STATUS_VALUES = Object.values(TX_STATUS) as readonly TxStatus[];

/** States from which no further transition is possible. */
export const TERMINAL_TX_STATUSES: ReadonlySet<TxStatus> = new Set([
  TX_STATUS.COMPLIANCE_REJECTED,
  TX_STATUS.PAYIN_FAILED,
  TX_STATUS.COMPLETED,
  TX_STATUS.REVERSED,
  TX_STATUS.REFUNDED,
  TX_STATUS.EXPIRED,
]);

/**
 * States that count toward the BCEAO monthly ceiling.
 *
 * Anything that reached PAYIN_RESERVED and was not fully reversed counts.
 * PAYOUT_UNKNOWN and RECONCILIATION_REQUIRED **do** count: fail-safe means
 * assuming the value left until proven otherwise. Reversed/refunded transfers do
 * not, because no value left the sender.
 */
export const CEILING_COUNTING_STATUSES: ReadonlySet<TxStatus> = new Set([
  TX_STATUS.PAYIN_RESERVED,
  TX_STATUS.PAYOUT_QUEUED,
  TX_STATUS.PAYOUT_DISPATCHED,
  TX_STATUS.PAYOUT_CONFIRMED,
  TX_STATUS.PAYIN_CAPTURING,
  TX_STATUS.COMPLETED,
  TX_STATUS.PAYOUT_REJECTED,
  TX_STATUS.PAYIN_VOIDING,
  TX_STATUS.REFUND_PENDING,
  TX_STATUS.PAYOUT_UNKNOWN,
  TX_STATUS.RECONCILIATION_REQUIRED,
  TX_STATUS.CAPTURE_FAILED,
]);

/** Statuses the mobile client renders as "in progress" rather than final. */
export const IN_FLIGHT_TX_STATUSES: ReadonlySet<TxStatus> = new Set(
  TX_STATUS_VALUES.filter((s) => !TERMINAL_TX_STATUSES.has(s)),
);
