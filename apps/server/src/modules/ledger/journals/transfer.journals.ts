/**
 * The journals of the money path, one builder per FSM transition that moves value.
 *
 * Every builder is a pure function of amounts: no database, no clock, no provider.
 * That is what lets a unit test assert "debits equal credits per currency" across all
 * of them exhaustively, which is the only practical way to keep invariant #3 true as
 * the set of journals grows.
 *
 * Notation used throughout:
 *   P = principalEurCents, F = feeEurCents, G = P + F, X = payoutXofUnits
 */
import { credit, debit, type Journal, type TransferAmounts } from './journal.types';

/**
 * J1 - PAYIN_RESERVED. The card authorization.
 *
 *   DR PAYIN_AUTH_SUSPENSE.EUR  G
 *     CR USER_LIABILITY.EUR[u]  G
 *
 * A clearing account, not BANK_EUR: an authorization is a contingent claim on the
 * card network, not cash in hand. Booking it as an asset would overstate the balance
 * sheet by every authorization that later gets voided.
 */
export function j1PayInReserve(a: TransferAmounts, txId: string): Journal {
  return {
    kind: 'PAYIN_RESERVE',
    txId,
    description: 'Pay-in authorized (contingent claim)',
    lines: [
      debit('PAYIN_AUTH_SUSPENSE', 'EUR', a.grossEurCents, { memo: 'card authorization' }),
      credit('USER_LIABILITY', 'EUR', a.grossEurCents, { subjectUserId: a.userId }),
    ],
  };
}

/**
 * J2 - PAYOUT_DISPATCHED. The float drawdown.
 *
 *   DR PARTNER_RECEIVABLE.XOF  X
 *     CR PREFUND_FLOAT.XOF     X
 *
 * The float decreases the instant the operator ACCEPTS the order, not when it
 * confirms. Waiting for confirmation would let us dispatch past our actual
 * liquidity, because the gauge would still show money already committed.
 */
export function j2PayOutDispatch(a: TransferAmounts, txId: string): Journal {
  return {
    kind: 'PAYOUT_DISPATCH',
    txId,
    description: 'Pay-out dispatched: float committed to the operator',
    lines: [
      debit('PARTNER_RECEIVABLE', 'XOF', a.payoutXofUnits),
      credit('PREFUND_FLOAT', 'XOF', a.payoutXofUnits),
    ],
  };
}

/**
 * J3 - PAYOUT_CONFIRMED. The receivable is discharged into the FX bridge.
 *
 *   DR FX_CLEARING.XOF          X
 *     CR PARTNER_RECEIVABLE.XOF X
 */
export function j3PayOutConfirm(a: TransferAmounts, txId: string): Journal {
  return {
    kind: 'PAYOUT_CONFIRM',
    txId,
    description: 'Pay-out confirmed: wallet credited',
    lines: [
      debit('FX_CLEARING', 'XOF', a.payoutXofUnits),
      credit('PARTNER_RECEIVABLE', 'XOF', a.payoutXofUnits),
    ],
  };
}

/**
 * J4 - PAYIN_CAPTURED / COMPLETED. Two balanced EUR journals in one posting.
 *
 *   DR STRIPE_RECEIVABLE.EUR      G      (the contingency becomes a real asset)
 *     CR PAYIN_AUTH_SUSPENSE.EUR  G
 *   DR USER_LIABILITY.EUR[u]      G      (the obligation is discharged)
 *     CR FX_CLEARING.EUR          P      (EUR leg of the bridge)
 *     CR FEE_REVENUE.EUR          F
 *
 * Fee revenue is recognised HERE, at capture - the first moment the fee is actually
 * collected. Recognising it at reservation would book revenue on money that may
 * still be voided, and would then need reversing on every failed payout.
 */
export function j4PayInCapture(a: TransferAmounts, txId: string): Journal {
  return {
    kind: 'PAYIN_CAPTURE',
    txId,
    description: 'Pay-in captured, fee revenue recognised, EUR leg bridged',
    lines: [
      debit('STRIPE_RECEIVABLE', 'EUR', a.grossEurCents),
      credit('PAYIN_AUTH_SUSPENSE', 'EUR', a.grossEurCents),
      debit('USER_LIABILITY', 'EUR', a.grossEurCents, { subjectUserId: a.userId }),
      credit('FX_CLEARING', 'EUR', a.principalEurCents, { memo: 'EUR leg of the FX bridge' }),
      credit('FEE_REVENUE', 'EUR', a.feeEurCents, { memo: 'service fee' }),
    ],
  };
}

/**
 * J2R - the reversal of J2, when the operator rejects the payout.
 *
 *   DR PREFUND_FLOAT.XOF        X
 *     CR PARTNER_RECEIVABLE.XOF X
 *
 * A new compensating journal, never an edit of J2: invariant #3 is absolute.
 */
export function j2rPayOutReverse(
  a: TransferAmounts,
  txId: string,
  reversesLedgerTxId: string,
): Journal {
  return {
    kind: 'PAYOUT_REVERSE',
    txId,
    entryType: 'REVERSAL',
    reversesLedgerTxId,
    description: 'Pay-out rejected: float returned',
    lines: [
      debit('PREFUND_FLOAT', 'XOF', a.payoutXofUnits),
      credit('PARTNER_RECEIVABLE', 'XOF', a.payoutXofUnits),
    ],
  };
}

/**
 * J1R - the reversal of J1, on REVERSED or EXPIRED.
 *
 *   DR USER_LIABILITY.EUR[u]      G
 *     CR PAYIN_AUTH_SUSPENSE.EUR  G
 *
 * Nothing was ever captured, so no fee revenue was recognised and none is reversed.
 */
export function j1rPayInVoid(
  a: TransferAmounts,
  txId: string,
  reversesLedgerTxId: string,
): Journal {
  return {
    kind: 'PAYIN_VOID',
    txId,
    entryType: 'REVERSAL',
    reversesLedgerTxId,
    description: 'Pay-in authorization voided: nothing debited',
    lines: [
      debit('USER_LIABILITY', 'EUR', a.grossEurCents, { subjectUserId: a.userId }),
      credit('PAYIN_AUTH_SUSPENSE', 'EUR', a.grossEurCents),
    ],
  };
}

/**
 * J5 - REFUNDED. The captured-then-failed path.
 *
 *   DR FX_CLEARING.EUR            P
 *   DR FEE_REVENUE.EUR            F      (contra: the service was not delivered)
 *     CR USER_LIABILITY.EUR[u]    G
 *   DR USER_LIABILITY.EUR[u]      G
 *     CR STRIPE_RECEIVABLE.EUR    G
 *
 * The fee is refunded in full, per the decision recorded in progress-tracker.md
 * Open Question 9: the transfer did not happen, so charging for it is not defensible.
 */
export function j5Refund(a: TransferAmounts, txId: string): Journal {
  return {
    kind: 'REFUND',
    txId,
    entryType: 'REVERSAL',
    description: 'Refund issued: principal and fee returned in full',
    lines: [
      debit('FX_CLEARING', 'EUR', a.principalEurCents),
      debit('FEE_REVENUE', 'EUR', a.feeEurCents, { memo: 'fee refunded, service not delivered' }),
      credit('USER_LIABILITY', 'EUR', a.grossEurCents, { subjectUserId: a.userId }),
      debit('USER_LIABILITY', 'EUR', a.grossEurCents, { subjectUserId: a.userId }),
      credit('STRIPE_RECEIVABLE', 'EUR', a.grossEurCents),
    ],
  };
}

/**
 * J4F - CAPTURE_FAILED. The payout settled but the card capture failed.
 *
 *   DR PAYIN_WRITEOFF.EUR         G      (an explicit, alertable loss)
 *     CR PAYIN_AUTH_SUSPENSE.EUR  G
 *   DR USER_LIABILITY.EUR[u]      G
 *     CR FX_CLEARING.EUR          P
 *     CR FEE_REVENUE.EUR          F
 *
 * The XOF side already happened and cannot be undone, so the EUR bridge leg is still
 * posted to keep the two books consistent. The uncollected cash lands in
 * PAYIN_WRITEOFF, a monitored expense line, rather than in a silently unbalanced
 * bridge nobody notices until a month-end reconciliation.
 */
export function j4fCaptureWriteoff(a: TransferAmounts, txId: string): Journal {
  return {
    kind: 'CAPTURE_WRITEOFF',
    txId,
    entryType: 'ADJUSTMENT',
    description: 'Capture failed after a confirmed pay-out: treasury loss recognised',
    lines: [
      debit('PAYIN_WRITEOFF', 'EUR', a.grossEurCents, { memo: 'uncollected pay-in' }),
      credit('PAYIN_AUTH_SUSPENSE', 'EUR', a.grossEurCents),
      debit('USER_LIABILITY', 'EUR', a.grossEurCents, { subjectUserId: a.userId }),
      credit('FX_CLEARING', 'EUR', a.principalEurCents),
      credit('FEE_REVENUE', 'EUR', a.feeEurCents),
    ],
  };
}
