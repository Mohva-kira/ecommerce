/**
 * The two ways a payout outcome becomes known after the fact: the operator CONFIRMED the
 * credit, or the operator REJECTED the order.
 *
 * Three different callers reach this decision - a provider webhook, the poll ladder, and a
 * human reconciling an indeterminate transfer from the admin console - and they must all
 * do exactly the same thing. Keeping it in one service means there is one place that
 * decides "the wallet was credited" and posts J3, rather than three that can disagree on
 * which journals to write.
 *
 * Both methods are safe to call twice and from a stale view: they only act on a
 * transaction still in an unresolved payout state, and report whether they did.
 */
import { Injectable } from '@nestjs/common';
import { TX_STATUS } from '@corridor/shared';
import { PrismaService, QueueService } from '../../infrastructure';
import {
  PostingService,
  j2PayOutDispatch,
  j2rPayOutReverse,
  j3PayOutConfirm,
} from '../ledger';
import { TransitionService, type TransitionRequest } from './fsm/transition.service';
import { amountsOf } from './processors/amounts';

/** States from which a payout outcome may legitimately arrive. */
const UNRESOLVED = [
  TX_STATUS.PAYOUT_DISPATCHED,
  TX_STATUS.PAYOUT_UNKNOWN,
  TX_STATUS.RECONCILIATION_REQUIRED,
] as const;

type Driver = TransitionRequest['driver'];

@Injectable()
export class PayoutResolutionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly transitions: TransitionService,
    private readonly posting: PostingService,
    private readonly queues: QueueService,
  ) {}

  /**
   * The wallet was credited. Posts J3 and releases the transfer to capture.
   *
   * Accepts PAYOUT_UNKNOWN and RECONCILIATION_REQUIRED as well as PAYOUT_DISPATCHED: a late
   * answer is exactly how an indeterminate dispatch is meant to resolve, and refusing it
   * would strand a transfer whose outcome is already known.
   */
  async confirm(
    txId: string,
    payOutRef: string | null,
    driver: Driver,
    reason: string,
  ): Promise<boolean> {
    const moved = await this.prisma.serializable(async (tx) => {
      const current = await this.transitions.loadIfIn(txId, [...UNRESOLVED], tx);
      if (!current) return false;

      // A transfer whose dispatch never got an acknowledgement has no J2, so the float
      // commitment is posted here, before J3 discharges it. Otherwise J3 would credit a
      // receivable that was never debited.
      if (!(await this.posting.findJournalId(txId, 'PAYOUT_DISPATCH', tx))) {
        await this.posting.post(j2PayOutDispatch(amountsOf(current), txId), tx);
      }
      await this.posting.post(j3PayOutConfirm(amountsOf(current), txId), tx);

      await this.transitions.apply(
        {
          txId,
          from: current.status,
          to: TX_STATUS.PAYOUT_CONFIRMED,
          fsmVersion: current.fsmVersion,
          driver,
          reason,
          patch: { payOutConfirmedAt: new Date(), ...(payOutRef ? { payOutRef } : {}) },
        },
        tx,
      );
      return true;
    });

    // Only now may the pay-in be captured. Invariant #2: capture follows confirmation.
    if (moved) await this.queues.enqueueCapture(txId);
    return moved;
  }

  /**
   * The order was NOT executed. Returns the float and cancels the authorization.
   *
   * J2 is reversed only if it was actually posted: a compensating entry for a commitment
   * that never happened would credit the float with money it never lost.
   */
  async reject(
    txId: string,
    code: string,
    message: string | null,
    driver: Driver,
    reason: string,
  ): Promise<boolean> {
    const moved = await this.prisma.serializable(async (tx) => {
      const current = await this.transitions.loadIfIn(txId, [...UNRESOLVED], tx);
      if (!current) return false;

      const dispatchJournalId = await this.posting.findJournalId(txId, 'PAYOUT_DISPATCH', tx);
      if (dispatchJournalId) {
        await this.posting.post(j2rPayOutReverse(amountsOf(current), txId, dispatchJournalId), tx);
      }

      await this.transitions.apply(
        {
          txId,
          from: current.status,
          to: TX_STATUS.PAYOUT_REJECTED,
          fsmVersion: current.fsmVersion,
          driver,
          reason,
          patch: {
            failureCode: code,
            failureMessage: message ?? code,
            payOutRejectedAt: new Date(),
          },
        },
        tx,
      );
      return true;
    });

    if (moved) await this.queues.enqueueVoid(txId, `payout rejected: ${code}`);
    return moved;
  }
}
