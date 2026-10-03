import type { Transaction } from '@prisma/client';
import type { TransferAmounts } from '../../ledger';

/**
 * Projects a transaction row onto the amounts the journal builders take.
 *
 * One place, so no processor re-derives `gross = principal + fee` or recomputes the
 * XOF payout from the parity. Every journal for a transfer is built from the SAME
 * persisted figures, which is what makes the two currency books agree by construction
 * rather than by coincidence.
 */
export function amountsOf(t: Transaction): TransferAmounts {
  return {
    userId: t.senderId,
    grossEurCents: t.grossEurCents,
    feeEurCents: t.feeEurCents,
    principalEurCents: t.principalEurCents,
    payoutXofUnits: t.payoutXofUnits,
  };
}
