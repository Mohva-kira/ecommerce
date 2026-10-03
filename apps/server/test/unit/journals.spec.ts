import { eurCentsToXof } from '@corridor/shared';
import {
  isBalanced,
  journalTotals,
  j1PayInReserve,
  j1rPayInVoid,
  j2PayOutDispatch,
  j2rPayOutReverse,
  j3PayOutConfirm,
  j4fCaptureWriteoff,
  j4PayInCapture,
  j5Refund,
  jFloatTopup,
  jFxRoundingSweep,
  jStripeSettlement,
  type Journal,
  type TransferAmounts,
} from '../../src/modules/ledger';

function amounts(grossEurCents: bigint, feeEurCents: bigint): TransferAmounts {
  const principalEurCents = grossEurCents - feeEurCents;
  return {
    userId: 'user-1',
    grossEurCents,
    feeEurCents,
    principalEurCents,
    payoutXofUnits: eurCentsToXof(principalEurCents),
  };
}

/** A spread of amounts, including awkward ones that leave a sub-franc residual. */
const CASES: ReadonlyArray<readonly [string, TransferAmounts]> = [
  ['50 EUR, 1 EUR fee', amounts(5_000n, 100n)],
  ['100 EUR, 2 EUR fee', amounts(10_000n, 200n)],
  ['0.05 EUR above the minimum', amounts(505n, 5n)],
  ['an amount with a large residual', amounts(12_347n, 247n)],
  ['3000 EUR, the maximum', amounts(300_000n, 3_000n)],
];

describe('journal builders', () => {
  describe.each(CASES)('for %s', (_label, a) => {
    const txId = 'tx-1';
    const builders: ReadonlyArray<readonly [string, Journal]> = [
      ['J1 reserve', j1PayInReserve(a, txId)],
      ['J2 dispatch', j2PayOutDispatch(a, txId)],
      ['J3 confirm', j3PayOutConfirm(a, txId)],
      ['J4 capture', j4PayInCapture(a, txId)],
      ['J2R reverse', j2rPayOutReverse(a, txId, 'ledger-j2')],
      ['J1R void', j1rPayInVoid(a, txId, 'ledger-j1')],
      ['J5 refund', j5Refund(a, txId)],
      ['J4F writeoff', j4fCaptureWriteoff(a, txId)],
    ];

    it.each(builders)('%s balances in every currency independently', (_name, journal) => {
      expect(isBalanced(journal)).toBe(true);
      for (const { debit, credit } of journalTotals(journal).values()) {
        expect(debit).toBe(credit);
      }
    });

    it.each(builders)('%s has only positive line amounts', (_name, journal) => {
      // The sign lives in `direction`. A signed amount invites two negatives that
      // "balance".
      for (const line of journal.lines) expect(line.amount > 0n).toBe(true);
    });
  });

  describe('currency separation', () => {
    const a = amounts(5_000n, 100n);

    it('keeps the EUR and XOF legs of a transfer in separate journals', () => {
      // A single journal mixing currencies would need a rate to balance, which is
      // precisely what the FX_CLEARING bridge exists to avoid.
      for (const journal of [j1PayInReserve(a, 't'), j4PayInCapture(a, 't'), j5Refund(a, 't')]) {
        expect([...journalTotals(journal).keys()]).toEqual(['EUR']);
      }
      for (const journal of [j2PayOutDispatch(a, 't'), j3PayOutConfirm(a, 't')]) {
        expect([...journalTotals(journal).keys()]).toEqual(['XOF']);
      }
    });
  });

  describe('fee revenue timing', () => {
    const a = amounts(5_000n, 100n);

    it('recognises the fee at capture, not at reservation', () => {
      const hasFee = (j: Journal): boolean => j.lines.some((l) => l.code === 'FEE_REVENUE');
      expect(hasFee(j1PayInReserve(a, 't'))).toBe(false);
      expect(hasFee(j4PayInCapture(a, 't'))).toBe(true);
    });

    it('recognises exactly the fee, no more', () => {
      const fee = j4PayInCapture(a, 't').lines.find((l) => l.code === 'FEE_REVENUE');
      expect(fee?.amount).toBe(a.feeEurCents);
    });

    it('refunds the fee in full when the transfer did not happen', () => {
      const contra = j5Refund(a, 't').lines.find(
        (l) => l.code === 'FEE_REVENUE' && l.direction === 'DEBIT',
      );
      expect(contra?.amount).toBe(a.feeEurCents);
    });
  });

  describe('the FX bridge', () => {
    it('carries the converted principal on the EUR leg and the payout on the XOF leg', () => {
      const a = amounts(5_000n, 100n);
      const eurLeg = j4PayInCapture(a, 't').lines.find(
        (l) => l.code === 'FX_CLEARING' && l.currency === 'EUR',
      );
      const xofLeg = j3PayOutConfirm(a, 't').lines.find(
        (l) => l.code === 'FX_CLEARING' && l.currency === 'XOF',
      );
      expect(eurLeg?.amount).toBe(a.principalEurCents);
      expect(xofLeg?.amount).toBe(eurCentsToXof(a.principalEurCents));
    });
  });

  describe('reversals', () => {
    const a = amounts(5_000n, 100n);

    it('mirror their originals exactly, with every direction flipped', () => {
      // Compared as a set of lines: a reversal posts the same accounts and amounts with
      // debit and credit swapped, and the order within a journal carries no meaning.
      const key = (l: { code: string; amount: bigint; direction: string }): string =>
        `${l.code}:${l.amount.toString()}:${l.direction}`;
      const j2 = j2PayOutDispatch(a, 't');
      const j2r = j2rPayOutReverse(a, 't', 'x');

      const flipped = j2.lines
        .map((l) => key({ ...l, direction: l.direction === 'DEBIT' ? 'CREDIT' : 'DEBIT' }))
        .sort();
      expect(j2r.lines.map(key).sort()).toEqual(flipped);
    });

    it('are flagged REVERSAL and point at the journal they compensate', () => {
      const j1r = j1rPayInVoid(a, 't', 'ledger-j1');
      expect(j1r.entryType).toBe('REVERSAL');
      expect(j1r.reversesLedgerTxId).toBe('ledger-j1');
    });
  });

  describe('treasury journals', () => {
    it('balances a float top-up in both currencies', () => {
      expect(isBalanced(jFloatTopup(100_000n, eurCentsToXof(100_000n), 'BANK-1', 'hub2'))).toBe(
        true,
      );
    });

    it('splits a settlement into net and provider fee', () => {
      const j = jStripeSettlement(10_000n, 320n, 'po_1');
      expect(isBalanced(j)).toBe(true);
      expect(j.lines.find((l) => l.code === 'BANK_EUR')?.amount).toBe(9_680n);
      expect(j.lines.find((l) => l.code === 'PSP_FEE_EXPENSE')?.amount).toBe(320n);
    });

    it('refuses a provider fee larger than the settled amount', () => {
      expect(() => jStripeSettlement(100n, 200n, 'po_2')).toThrow(RangeError);
    });

    it('refuses to sweep nothing', () => {
      expect(() => jFxRoundingSweep(0n, [])).toThrow(RangeError);
      expect(isBalanced(jFxRoundingSweep(5n, ['a']))).toBe(true);
    });
  });
});
