/**
 * The only writer of `Transaction.status`.
 *
 * Every edge is applied as a CONDITIONAL update:
 *
 *   UPDATE transactions SET status = $to, fsm_version = fsm_version + 1
 *   WHERE id = $id AND status = $from AND fsm_version = $version
 *
 * Zero rows affected means another driver already moved this transaction, and the
 * losing caller must no-op rather than re-apply a decision made against a stale view.
 * That is not a nicety: webhooks, poll jobs and the auth-expiry sweep genuinely race,
 * and a last-write-wins update would let an expiry sweep overwrite a confirmed payout.
 *
 * A read-then-write with a version check is what makes the race safe without taking a
 * row lock for the duration of a provider call.
 */
import { Injectable, Logger } from '@nestjs/common';
import type { Transaction, TxStatus } from '@prisma/client';
import {
  InvalidStateTransitionError,
  StaleTransitionError,
  newId,
} from '../../../common';
import { PrismaService, type PrismaTx } from '../../../infrastructure';
import { canTransition, isDriverAllowed, type TransitionDriver } from './transitions';

export interface TransitionRequest {
  readonly txId: string;
  readonly from: TxStatus;
  readonly to: TxStatus;
  readonly fsmVersion: number;
  readonly driver: TransitionDriver;
  readonly reason?: string;
  /** Columns to write in the same statement as the status change. */
  readonly patch?: TransitionPatch;
}

/**
 * Fields a transition may set alongside the status.
 *
 * Deliberately a closed list rather than `Prisma.TransactionUpdateInput`: letting a
 * caller pass arbitrary columns would make it possible to set `status` here and bypass
 * the version check this service exists to enforce.
 */
export interface TransitionPatch {
  readonly payInIntentRef?: string;
  readonly payInChargeRef?: string;
  readonly payInRefundRef?: string;
  readonly payInAuthorizedAt?: Date;
  readonly payInCapturedAt?: Date;
  readonly payInVoidedAt?: Date;
  readonly payInRefundedAt?: Date;
  readonly payInAuthExpiresAt?: Date;
  readonly payOutProvider?: Transaction['payOutProvider'];
  readonly payOutRef?: string;
  readonly payOutProviderRequestId?: string;
  readonly payOutDispatchedAt?: Date;
  readonly payOutConfirmedAt?: Date;
  readonly payOutRejectedAt?: Date;
  readonly payOutPollAttempts?: number;
  readonly failureCode?: string;
  readonly failureMessage?: string;
  readonly countsTowardCeilingAt?: Date;
  readonly completedAt?: Date;
  readonly lastProviderStatus?: string;
  readonly lastProviderPolledAt?: Date;
  readonly reconciliationNote?: string;
}

@Injectable()
export class TransitionService {
  private readonly logger = new Logger(TransitionService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Applies an edge. Must run inside the caller's transaction so the status change and
   * any ledger posting commit together - a half-applied transition is exactly the
   * failure the 2PC exists to prevent.
   *
   * Throws `InvalidStateTransitionError` when the edge does not exist (a bug) and
   * `StaleTransitionError` when it exists but someone else got there first (not a bug).
   * Callers distinguish the two: a worker swallows the second and fails loudly on the
   * first.
   */
  async apply(request: TransitionRequest, tx: PrismaTx): Promise<Transaction> {
    const { txId, from, to, fsmVersion, driver, reason, patch } = request;

    if (!canTransition(from, to)) {
      throw new InvalidStateTransitionError(from, to);
    }
    if (!isDriverAllowed(from, to, driver)) {
      // A driver check is not paranoia: it is what stops an HTTP request dispatching a
      // payout directly, which would sidestep the queue and the 2PC ordering.
      throw new InvalidStateTransitionError(
        `${from} (driver ${driver})`,
        to,
      );
    }

    const result = await tx.transaction.updateMany({
      where: { id: txId, status: from, fsmVersion },
      data: {
        status: to,
        fsmVersion: fsmVersion + 1,
        statusChangedAt: new Date(),
        ...(patch ?? {}),
      },
    });

    if (result.count === 0) {
      throw new StaleTransitionError(txId, from, to);
    }

    await tx.transactionStatusHistory.create({
      data: {
        id: newId(),
        txId,
        fromStatus: from,
        toStatus: to,
        fsmVersion: fsmVersion + 1,
        driver,
        reason: reason ?? null,
      },
    });

    this.logger.debug(`tx ${txId}: ${from} -> ${to} (${driver})`);
    return tx.transaction.findUniqueOrThrow({ where: { id: txId } });
  }

  /**
   * Applies an edge in its own Serializable transaction, for callers with no
   * surrounding one (notably webhook processors that only change status).
   *
   * Anything that also posts a journal must use `apply` inside its own transaction
   * instead, so the two commit atomically.
   */
  async applyStandalone(request: TransitionRequest): Promise<Transaction> {
    return this.prisma.serializable((tx) => this.apply(request, tx));
  }

  /**
   * Loads a transaction and asserts its current status, returning the version needed
   * to transition it.
   *
   * Returns `null` when the transaction is not in the expected state, which is the
   * normal outcome of a duplicate webhook or a late poll - the caller treats it as
   * "already handled" rather than as an error.
   */
  async loadIfIn(
    txId: string,
    expected: readonly TxStatus[],
    tx: PrismaTx,
  ): Promise<Transaction | null> {
    const transaction = await tx.transaction.findUnique({ where: { id: txId } });
    if (!transaction) return null;
    if (!expected.includes(transaction.status)) {
      this.logger.debug(
        `tx ${txId} is ${transaction.status}, expected one of [${expected.join(', ')}]; skipping`,
      );
      return null;
    }
    return transaction;
  }

  /**
   * Moves a transaction to a safe state after a queue exhausted its attempts.
   *
   * Used by the DLQ handler, which knows the designated safe state per queue but not
   * the current status. The edge is still validated, so an exhausted queue cannot force
   * an illegal transition; if the edge does not exist the transaction is left where it
   * is and the DLQ record carries the discrepancy for a human.
   */
  async forceSafeState(
    txId: string,
    to: TxStatus,
    reason: string,
  ): Promise<Transaction | null> {
    return this.prisma.serializable(async (tx) => {
      const transaction = await tx.transaction.findUnique({ where: { id: txId } });
      if (!transaction) return null;
      if (transaction.status === to) return transaction;
      if (!canTransition(transaction.status, to)) {
        this.logger.error(
          `cannot move tx ${txId} from ${transaction.status} to safe state ${to}: no such edge. Leaving it in place for manual review.`,
        );
        return transaction;
      }
      return this.apply(
        {
          txId,
          from: transaction.status,
          to,
          fsmVersion: transaction.fsmVersion,
          driver: 'WORKER',
          reason,
        },
        tx,
      );
    });
  }
}
