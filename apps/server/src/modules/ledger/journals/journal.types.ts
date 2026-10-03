import type { Currency, LedgerAccountCode, LedgerEntryType, LedgerTxKind } from '@prisma/client';

/**
 * One journal line, expressed against the chart of accounts rather than against
 * account ids. The posting service resolves codes to ids, which keeps every journal
 * builder a pure function of amounts — unit-testable with no database.
 */
export interface JournalLine {
  readonly code: LedgerAccountCode;
  readonly currency: Currency;
  readonly direction: 'DEBIT' | 'CREDIT';
  readonly amount: bigint;
  /** Set for USER_LIABILITY, which is held per user. */
  readonly subjectUserId?: string;
  readonly memo?: string;
}

/** A balanced journal, ready to post. */
export interface Journal {
  readonly kind: LedgerTxKind;
  readonly txId?: string;
  readonly entryType?: LedgerEntryType;
  readonly reversesLedgerTxId?: string;
  readonly description: string;
  readonly metadata?: Record<string, unknown>;
  readonly lines: readonly JournalLine[];
}

/**
 * The amounts every transfer journal is derived from.
 *
 *   gross = principal + fee          (debited from the card)
 *   xof   = floor(principal x parity) (credited to the wallet)
 *
 * Named once here so no builder recomputes them and none can disagree.
 */
export interface TransferAmounts {
  readonly userId: string;
  readonly grossEurCents: bigint;
  readonly feeEurCents: bigint;
  readonly principalEurCents: bigint;
  readonly payoutXofUnits: bigint;
}

export function debit(
  code: LedgerAccountCode,
  currency: Currency,
  amount: bigint,
  extra: { subjectUserId?: string; memo?: string } = {},
): JournalLine {
  return { code, currency, direction: 'DEBIT', amount, ...extra };
}

export function credit(
  code: LedgerAccountCode,
  currency: Currency,
  amount: bigint,
  extra: { subjectUserId?: string; memo?: string } = {},
): JournalLine {
  return { code, currency, direction: 'CREDIT', amount, ...extra };
}

/**
 * Per-currency debit/credit totals of a journal.
 *
 * Grouped by currency on purpose: a journal must balance within each currency
 * independently. A journal that only balanced "overall" would require a rate to
 * check, and the whole point of the FX_CLEARING bridge is that no journal ever does.
 */
export function journalTotals(journal: Journal): Map<Currency, { debit: bigint; credit: bigint }> {
  const totals = new Map<Currency, { debit: bigint; credit: bigint }>();
  for (const line of journal.lines) {
    const current = totals.get(line.currency) ?? { debit: 0n, credit: 0n };
    if (line.direction === 'DEBIT') current.debit += line.amount;
    else current.credit += line.amount;
    totals.set(line.currency, current);
  }
  return totals;
}

/** True when debits equal credits in every currency the journal touches. */
export function isBalanced(journal: Journal): boolean {
  for (const { debit: d, credit: c } of journalTotals(journal).values()) {
    if (d !== c) return false;
  }
  return true;
}
