/**
 * Journals that are not part of an individual transfer: float top-ups, provider
 * settlements, the FX rounding sweep and manual adjustments.
 *
 * These carry no `txId`, which matters: the `(txId, kind)` unique constraint that
 * makes transfer journals idempotent treats NULL as distinct, so these can legitimately
 * recur. Their idempotency comes from their own natural key instead - a bank reference
 * for a top-up, a provider payout id for a settlement - checked by the caller.
 */
import { credit, debit, type Journal } from './journal.types';

/**
 * J-FLOAT - treasury wires EUR, the partner credits the XOF float.
 *
 *   EUR book:  DR FX_CLEARING.EUR   eur    CR BANK_EUR.EUR       eur
 *   XOF book:  DR PREFUND_FLOAT.XOF xof    CR FX_CLEARING.XOF    xof
 *
 * The same bridge as a transfer, traversed in the opposite direction. That symmetry is
 * why the net FX_CLEARING position is a meaningful treasury metric: transfers push
 * value one way, top-ups push it back, and the residual is the exposure.
 */
export function jFloatTopup(
  eurCents: bigint,
  xofUnits: bigint,
  bankRef: string,
  provider: string,
): Journal {
  return {
    kind: 'FLOAT_TOPUP',
    description: `Float top-up (${provider}, ref ${bankRef})`,
    metadata: { bankRef, provider },
    lines: [
      debit('FX_CLEARING', 'EUR', eurCents, { memo: bankRef }),
      credit('BANK_EUR', 'EUR', eurCents, { memo: bankRef }),
      debit('PREFUND_FLOAT', 'XOF', xofUnits, { memo: bankRef }),
      credit('FX_CLEARING', 'XOF', xofUnits, { memo: bankRef }),
    ],
  };
}

/**
 * J-SETTLE - the pay-in provider pays out to our bank, net of its own fees.
 *
 *   DR BANK_EUR.EUR          net
 *   DR PSP_FEE_EXPENSE.EUR   fee
 *     CR STRIPE_RECEIVABLE.EUR  gross
 *
 * The provider fee is an expense of ours, distinct from the service fee we charge the
 * sender. Netting them would make the real margin unknowable.
 */
export function jStripeSettlement(
  grossEurCents: bigint,
  pspFeeEurCents: bigint,
  settlementRef: string,
): Journal {
  const net = grossEurCents - pspFeeEurCents;
  if (net < 0n) {
    throw new RangeError('provider fee cannot exceed the settled gross amount');
  }
  return {
    kind: 'STRIPE_SETTLEMENT',
    description: `Provider settlement (ref ${settlementRef})`,
    metadata: { settlementRef },
    lines: [
      debit('BANK_EUR', 'EUR', net, { memo: settlementRef }),
      debit('PSP_FEE_EXPENSE', 'EUR', pspFeeEurCents, { memo: settlementRef }),
      credit('STRIPE_RECEIVABLE', 'EUR', grossEurCents, { memo: settlementRef }),
    ],
  };
}

/**
 * FX rounding sweep - recognises the accumulated sub-franc residuals.
 *
 *   DR FX_CLEARING.XOF   n
 *     CR FX_ROUNDING.XOF n
 *
 * Only whole francs are posted; the fractional remainder carries forward as an exact
 * rational. This is what turns "we floor the conversion" from a hidden gain into a
 * disclosed, auditable revenue line - which is precisely what a regulator will ask
 * about under invariant #5 (no hidden FX margin).
 */
export function jFxRoundingSweep(wholeXofUnits: bigint, accrualIds: readonly string[]): Journal {
  if (wholeXofUnits <= 0n) {
    throw new RangeError('nothing to sweep: the accrual is below one whole franc');
  }
  return {
    kind: 'FX_ROUNDING_SWEEP',
    description: 'FX rounding residual recognised as revenue',
    metadata: { accrualIds, accrualCount: accrualIds.length },
    lines: [
      debit('FX_CLEARING', 'XOF', wholeXofUnits),
      credit('FX_ROUNDING', 'XOF', wholeXofUnits),
    ],
  };
}

/**
 * A manual adjustment, posted by treasury under dual control.
 *
 * Deliberately generic: the lines come from the admin request. The posting service
 * still enforces per-currency balance, so an operator cannot create money by hand -
 * they can only move it between accounts, with a recorded justification.
 */
export function jManualAdjustment(
  lines: Journal['lines'],
  justification: string,
  adminId: string,
  approverAdminId: string,
): Journal {
  return {
    kind: 'MANUAL_ADJUSTMENT',
    entryType: 'ADJUSTMENT',
    description: `Manual adjustment: ${justification}`,
    metadata: { adminId, approverAdminId, justification },
    lines,
  };
}
