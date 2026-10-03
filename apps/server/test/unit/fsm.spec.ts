import { TERMINAL_TX_STATUSES, TX_STATUS, TX_STATUS_VALUES, type TxStatus } from '@corridor/shared';
import {
  PAYOUT_PHASE_ENTRY_POINTS,
  TRANSITION_TABLE,
  TRANSITIONS,
  canTransition,
  isDriverAllowed,
  isTerminal,
  type TransitionDriver,
} from '../../src/modules/transaction-engine/fsm/transitions';

describe('transaction FSM', () => {
  describe('structure', () => {
    it('describes every status, so a new state cannot be added without its edges', () => {
      for (const status of TX_STATUS_VALUES) {
        expect(TRANSITION_TABLE[status]).toBeDefined();
      }
    });

    it('agrees with the frozen contract on which states are terminal', () => {
      for (const status of TX_STATUS_VALUES) {
        expect(isTerminal(status)).toBe(TERMINAL_TX_STATUSES.has(status));
      }
    });

    it('never has an edge out of a terminal state', () => {
      for (const status of TERMINAL_TX_STATUSES) {
        expect(TRANSITIONS[status]).toHaveLength(0);
      }
    });

    it('has no self-loops, which would be a transition that changes nothing', () => {
      for (const from of TX_STATUS_VALUES) {
        expect(TRANSITIONS[from]).not.toContain(from);
      }
    });

    it('lets every non-terminal state reach a terminal one', () => {
      // A state from which no terminal is reachable is a trap: money would sit in it
      // forever with no way out.
      const reachesTerminal = (start: TxStatus): boolean => {
        const seen = new Set<TxStatus>();
        const stack: TxStatus[] = [start];
        while (stack.length > 0) {
          const current = stack.pop() as TxStatus;
          if (TERMINAL_TX_STATUSES.has(current)) return true;
          if (seen.has(current)) continue;
          seen.add(current);
          stack.push(...TRANSITIONS[current]);
        }
        return false;
      };
      for (const status of TX_STATUS_VALUES) {
        expect({ status, reaches: reachesTerminal(status) }).toEqual({ status, reaches: true });
      }
    });
  });

  describe('invariant #2: pay-in is authorized before any payout order leaves', () => {
    it('can only enter the payout phase from PAYIN_RESERVED', () => {
      expect(PAYOUT_PHASE_ENTRY_POINTS).toEqual([TX_STATUS.PAYIN_RESERVED]);
    });

    it.each([
      TX_STATUS.DRAFT,
      TX_STATUS.COMPLIANCE_PENDING,
      TX_STATUS.AWAITING_PAYIN_AUTH,
    ])('has no edge from %s into any payout state', (from) => {
      const payoutStates = TX_STATUS_VALUES.filter((s) => s.startsWith('PAYOUT_'));
      for (const to of payoutStates) {
        expect(canTransition(from, to)).toBe(false);
      }
    });

    it('only captures after the payout is confirmed', () => {
      const intoCapturing = TX_STATUS_VALUES.filter((from) =>
        canTransition(from, TX_STATUS.PAYIN_CAPTURING),
      );
      expect(intoCapturing).toEqual([TX_STATUS.PAYOUT_CONFIRMED, TX_STATUS.CAPTURE_FAILED]);
    });
  });

  describe('reservation has exactly one door', () => {
    it('can only reach PAYIN_RESERVED from AWAITING_PAYIN_AUTH', () => {
      // Every route into PAYIN_RESERVED must pass through the webhook processor, which
      // is where J1 is posted. A second route is a way to reserve without the journal.
      const into = TX_STATUS_VALUES.filter((from) => canTransition(from, TX_STATUS.PAYIN_RESERVED));
      expect(into).toEqual([TX_STATUS.AWAITING_PAYIN_AUTH]);
    });
  });

  describe('fail-safe: an indeterminate payout is never compensated', () => {
    it('has no edge from PAYOUT_UNKNOWN to PAYIN_VOIDING', () => {
      // Voiding here is how money is lost: the operator may still settle.
      expect(canTransition(TX_STATUS.PAYOUT_UNKNOWN, TX_STATUS.PAYIN_VOIDING)).toBe(false);
      expect(canTransition(TX_STATUS.PAYOUT_UNKNOWN, TX_STATUS.REFUND_PENDING)).toBe(false);
    });

    it('has no direct edge from PAYOUT_UNKNOWN to any pay-in compensation', () => {
      const compensating = [
        TX_STATUS.PAYIN_VOIDING,
        TX_STATUS.REVERSED,
        TX_STATUS.REFUND_PENDING,
        TX_STATUS.REFUNDED,
      ];
      for (const to of compensating) {
        expect(canTransition(TX_STATUS.PAYOUT_UNKNOWN, to)).toBe(false);
      }
    });

    it('lets PAYOUT_UNKNOWN resolve only by a definitive answer or reconciliation', () => {
      expect([...TRANSITIONS[TX_STATUS.PAYOUT_UNKNOWN]].sort()).toEqual(
        [
          TX_STATUS.PAYOUT_CONFIRMED,
          TX_STATUS.PAYOUT_REJECTED,
          TX_STATUS.RECONCILIATION_REQUIRED,
        ].sort(),
      );
    });

    it('requires a human to void out of RECONCILIATION_REQUIRED', () => {
      expect(
        isDriverAllowed(TX_STATUS.RECONCILIATION_REQUIRED, TX_STATUS.PAYIN_VOIDING, 'WORKER'),
      ).toBe(false);
      expect(
        isDriverAllowed(TX_STATUS.RECONCILIATION_REQUIRED, TX_STATUS.PAYIN_VOIDING, 'ADMIN'),
      ).toBe(true);
    });
  });

  describe('drivers', () => {
    it('refuses an HTTP request dispatching a payout directly', () => {
      expect(
        isDriverAllowed(TX_STATUS.PAYIN_RESERVED, TX_STATUS.PAYOUT_QUEUED, 'HTTP'),
      ).toBe(false);
    });

    it('lets a late operator callback resolve a transaction in reconciliation', () => {
      // The whole point of the state: the answer may arrive after the ladder gave up.
      expect(
        isDriverAllowed(TX_STATUS.RECONCILIATION_REQUIRED, TX_STATUS.PAYOUT_CONFIRMED, 'WEBHOOK'),
      ).toBe(true);
    });
  });

  /**
   * Every (from, to, driver) triple the processors actually apply.
   *
   * The FSM throws on an edge that does not exist, and the rare paths (a void that turns
   * into a refund, a late callback during reconciliation) are the ones nobody exercises
   * by hand. This table was found missing three edges the first time it was written, so
   * it stays: any processor change that needs a new edge must add it here and to the
   * table together.
   */
  describe('edges the processors depend on', () => {
    const used: ReadonlyArray<readonly [TxStatus, TxStatus, TransitionDriver]> = [
      ['DRAFT', 'COMPLIANCE_PENDING', 'HTTP'],
      ['COMPLIANCE_PENDING', 'AWAITING_PAYIN_AUTH', 'HTTP'],
      ['COMPLIANCE_PENDING', 'PAYIN_FAILED', 'HTTP'],
      ['COMPLIANCE_PENDING', 'PAYIN_FAILED', 'WORKER'],
      ['AWAITING_PAYIN_AUTH', 'PAYIN_FAILED', 'WORKER'],
      ['PAYIN_RESERVED', 'EXPIRED', 'WORKER'],
      ['AWAITING_PAYIN_AUTH', 'PAYIN_RESERVED', 'WEBHOOK'],
      ['AWAITING_PAYIN_AUTH', 'PAYIN_FAILED', 'WEBHOOK'],
      ['PAYIN_RESERVED', 'PAYOUT_QUEUED', 'WORKER'],
      ['PAYOUT_QUEUED', 'PAYOUT_DISPATCHED', 'WORKER'],
      ['PAYOUT_QUEUED', 'PAYOUT_REJECTED', 'WORKER'],
      ['PAYOUT_QUEUED', 'PAYOUT_UNKNOWN', 'WORKER'],
      ['PAYOUT_DISPATCHED', 'PAYOUT_CONFIRMED', 'WORKER'],
      ['PAYOUT_DISPATCHED', 'PAYOUT_CONFIRMED', 'WEBHOOK'],
      ['PAYOUT_DISPATCHED', 'PAYOUT_REJECTED', 'WORKER'],
      ['PAYOUT_DISPATCHED', 'PAYOUT_REJECTED', 'WEBHOOK'],
      ['PAYOUT_DISPATCHED', 'RECONCILIATION_REQUIRED', 'WORKER'],
      ['PAYOUT_UNKNOWN', 'PAYOUT_CONFIRMED', 'WORKER'],
      ['PAYOUT_UNKNOWN', 'PAYOUT_CONFIRMED', 'WEBHOOK'],
      ['PAYOUT_UNKNOWN', 'PAYOUT_REJECTED', 'WORKER'],
      ['PAYOUT_UNKNOWN', 'PAYOUT_REJECTED', 'WEBHOOK'],
      ['PAYOUT_UNKNOWN', 'RECONCILIATION_REQUIRED', 'WORKER'],
      ['RECONCILIATION_REQUIRED', 'PAYOUT_CONFIRMED', 'WEBHOOK'],
      ['RECONCILIATION_REQUIRED', 'PAYOUT_REJECTED', 'WEBHOOK'],
      ['PAYOUT_CONFIRMED', 'PAYIN_CAPTURING', 'WORKER'],
      ['PAYIN_CAPTURING', 'COMPLETED', 'WORKER'],
      ['PAYIN_CAPTURING', 'CAPTURE_FAILED', 'WORKER'],
      ['PAYOUT_REJECTED', 'PAYIN_VOIDING', 'WORKER'],
      ['PAYIN_VOIDING', 'REVERSED', 'WORKER'],
      ['PAYIN_VOIDING', 'REFUND_PENDING', 'WORKER'],
      ['REFUND_PENDING', 'REFUNDED', 'WORKER'],
      ['REFUND_PENDING', 'REFUNDED', 'WEBHOOK'],
    ];

    it.each(used)('%s -> %s is allowed for %s', (from, to, driver) => {
      expect(isDriverAllowed(from, to, driver)).toBe(true);
    });
  });
});
