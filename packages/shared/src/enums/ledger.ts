/**
 * Chart of accounts. Two independent books, EUR and XOF, bridged by the
 * FX_CLEARING account which exists in both currencies.
 *
 * A single journal never mixes currencies in a way that would require a rate to
 * balance: the EUR and XOF legs of a conversion are two separately balanced
 * journals linked by the same transaction and journal kind. That is what keeps
 * "debits = credits per currency" checkable as a hard database constraint.
 */
export const LEDGER_ACCOUNT_CODE = {
  /** EUR — contingent claim on the card network while only authorized. */
  PAYIN_AUTH_SUSPENSE: 'PAYIN_AUTH_SUSPENSE',
  /** EUR — captured, not yet settled to our European bank account. */
  STRIPE_RECEIVABLE: 'STRIPE_RECEIVABLE',
  /** EUR — European settlement account. */
  BANK_EUR: 'BANK_EUR',
  /** EUR — obligation toward the sender (per-user sub-account). */
  USER_LIABILITY: 'USER_LIABILITY',
  /** EUR — service fee revenue, recognized at capture. */
  FEE_REVENUE: 'FEE_REVENUE',
  /** EUR and XOF — the cross-currency bridge. */
  FX_CLEARING: 'FX_CLEARING',
  /** EUR — the provider's own fees, from settlement reports. */
  PSP_FEE_EXPENSE: 'PSP_FEE_EXPENSE',
  /** EUR — losses where the payout settled but the capture failed. */
  PAYIN_WRITEOFF: 'PAYIN_WRITEOFF',
  /** XOF — local prefunding float at the partner bank / PSP. */
  PREFUND_FLOAT: 'PREFUND_FLOAT',
  /** XOF — dispatched to the operator, credit not yet confirmed. */
  PARTNER_RECEIVABLE: 'PARTNER_RECEIVABLE',
  /** XOF — accumulated sub-franc parity residuals, swept daily. */
  FX_ROUNDING: 'FX_ROUNDING',
  /** XOF — operator cash-in fees. */
  OPERATOR_FEE_EXPENSE: 'OPERATOR_FEE_EXPENSE',
} as const;
export type LedgerAccountCode = (typeof LEDGER_ACCOUNT_CODE)[keyof typeof LEDGER_ACCOUNT_CODE];

export const LEDGER_ACCOUNT_TYPE = {
  ASSET: 'ASSET',
  LIABILITY: 'LIABILITY',
  REVENUE: 'REVENUE',
  EXPENSE: 'EXPENSE',
  CLEARING: 'CLEARING',
} as const;
export type LedgerAccountType = (typeof LEDGER_ACCOUNT_TYPE)[keyof typeof LEDGER_ACCOUNT_TYPE];

export const LEDGER_DIRECTION = { DEBIT: 'DEBIT', CREDIT: 'CREDIT' } as const;
export type LedgerDirection = (typeof LEDGER_DIRECTION)[keyof typeof LEDGER_DIRECTION];

/**
 * Entry type. architecture.md invariant #3 forbids UPDATE and DELETE on the
 * ledger: a correction is always a new compensating double entry, flagged here.
 */
export const LEDGER_ENTRY_TYPE = {
  NORMAL: 'NORMAL',
  REVERSAL: 'REVERSAL',
  ADJUSTMENT: 'ADJUSTMENT',
} as const;
export type LedgerEntryType = (typeof LEDGER_ENTRY_TYPE)[keyof typeof LEDGER_ENTRY_TYPE];

/**
 * Journal kinds. `(txId, kind)` is unique in the database, which is what makes
 * every money-moving transition idempotent at the ledger level, independently of
 * the queue: a retried worker physically cannot double-post.
 */
export const LEDGER_TX_KIND = {
  PAYIN_RESERVE: 'PAYIN_RESERVE',
  PAYOUT_DISPATCH: 'PAYOUT_DISPATCH',
  PAYOUT_CONFIRM: 'PAYOUT_CONFIRM',
  PAYIN_CAPTURE: 'PAYIN_CAPTURE',
  PAYIN_VOID: 'PAYIN_VOID',
  PAYOUT_REVERSE: 'PAYOUT_REVERSE',
  REFUND: 'REFUND',
  CAPTURE_WRITEOFF: 'CAPTURE_WRITEOFF',
  FLOAT_TOPUP: 'FLOAT_TOPUP',
  STRIPE_SETTLEMENT: 'STRIPE_SETTLEMENT',
  FX_ROUNDING_SWEEP: 'FX_ROUNDING_SWEEP',
  MANUAL_ADJUSTMENT: 'MANUAL_ADJUSTMENT',
} as const;
export type LedgerTxKind = (typeof LEDGER_TX_KIND)[keyof typeof LEDGER_TX_KIND];
