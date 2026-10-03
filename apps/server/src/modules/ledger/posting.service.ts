/**
 * The ONLY writer of ledger rows in the codebase.
 *
 * It exposes `post` and nothing else that mutates. There is deliberately no
 * `update` or `delete` method, so invariant #3 is not something a developer has to
 * remember - there is no API to call. The database enforces it independently
 * (statement-level triggers plus revoked privileges on `app_runtime`); this class is
 * the readable first line of defence, not the only one.
 *
 * A dependency-cruiser rule forbids any other module from importing the Prisma
 * ledger delegates, so "only this file posts" is checked mechanically rather than by
 * code review.
 */
import { Injectable, Logger } from '@nestjs/common';
import type { Currency, LedgerTransaction } from '@prisma/client';
import { Prisma } from '@prisma/client';
import { LedgerUnbalancedError, newId } from '../../common';
import type { PrismaTx } from '../../infrastructure';
import { LedgerAccountsService } from './ledger-accounts.service';
import { isBalanced, journalTotals, type Journal } from './journals/journal.types';

@Injectable()
export class PostingService {
  private readonly logger = new Logger(PostingService.name);

  constructor(private readonly accounts: LedgerAccountsService) {}

  /**
   * Posts one balanced journal inside the caller's transaction.
   *
   * It takes a `PrismaTx` rather than opening its own transaction, by design: every
   * money-moving FSM transition must commit its status change and its journal
   * atomically. Letting this method manage its own transaction would make a
   * half-applied transition possible, which is the exact failure the 2PC is meant to
   * exclude.
   *
   * Returns the existing journal unchanged when `(txId, kind)` is already present.
   * That makes a retried worker a no-op at the accounting layer, independently of
   * BullMQ dedupe or Redis availability.
   */
  async post(journal: Journal, tx: PrismaTx): Promise<LedgerTransaction> {
    this.assertBalanced(journal);

    // Checked before inserting as well as caught below: the fast path avoids
    // provoking a constraint violation on every legitimate retry, which would
    // otherwise fill the logs and abort the surrounding transaction on some drivers.
    if (journal.txId) {
      const existing = await tx.ledgerTransaction.findUnique({
        where: { txId_kind: { txId: journal.txId, kind: journal.kind } },
      });
      if (existing) {
        this.logger.debug(
          `journal ${journal.kind} already posted for tx ${journal.txId}; returning it unchanged`,
        );
        return existing;
      }
    }

    const lines = await this.resolveLines(journal, tx);

    try {
      return await tx.ledgerTransaction.create({
        data: {
          id: newId(),
          txId: journal.txId ?? null,
          kind: journal.kind,
          reversesLedgerTxId: journal.reversesLedgerTxId ?? null,
          description: journal.description,
          // `Prisma.DbNull` rather than `null`: on a nullable Json column, a bare
          // `null` is ambiguous between "SQL NULL" and "the JSON value null", and
          // Prisma refuses it rather than guessing.
          metadata: journal.metadata
            ? (journal.metadata as Prisma.InputJsonValue)
            : Prisma.DbNull,
          entries: { create: lines },
        },
      });
    } catch (error) {
      // A unique violation here means a concurrent poster won the race. The journal
      // it wrote is identical by construction, so the correct outcome is to adopt it,
      // not to fail the transition.
      if (
        journal.txId &&
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        const winner = await tx.ledgerTransaction.findUnique({
          where: { txId_kind: { txId: journal.txId, kind: journal.kind } },
        });
        if (winner) return winner;
      }
      throw error;
    }
  }

  /**
   * Rejects an unbalanced journal before it reaches the database.
   *
   * The deferred constraint trigger would catch it at COMMIT regardless, but that
   * failure surfaces as an opaque Postgres exception after the surrounding work is
   * done. Failing here names the offending currency and the gap.
   */
  private assertBalanced(journal: Journal): void {
    if (journal.lines.length === 0) {
      throw new LedgerUnbalancedError('a journal must have at least one line');
    }
    for (const line of journal.lines) {
      if (line.amount <= 0n) {
        throw new LedgerUnbalancedError(
          `line amounts are always positive (the sign lives in the direction); got ${line.amount.toString()} on ${line.code}`,
        );
      }
    }
    if (isBalanced(journal)) return;

    const detail = [...journalTotals(journal).entries()]
      .filter(([, t]) => t.debit !== t.credit)
      .map(
        ([currency, t]) =>
          `${currency}: debit ${t.debit.toString()} != credit ${t.credit.toString()}`,
      )
      .join('; ');
    throw new LedgerUnbalancedError(`journal ${journal.kind} does not balance per currency (${detail})`);
  }

  /** Resolves chart-of-accounts codes to account ids, creating user sub-accounts on demand. */
  private async resolveLines(
    journal: Journal,
    tx: PrismaTx,
  ): Promise<Prisma.LedgerEntryCreateWithoutLedgerTransactionInput[]> {
    const resolved: Prisma.LedgerEntryCreateWithoutLedgerTransactionInput[] = [];
    for (const line of journal.lines) {
      const account = line.subjectUserId
        ? await this.accounts.forUser(line.code, line.currency, line.subjectUserId, tx)
        : await this.accounts.global(line.code, line.currency, tx);

      resolved.push({
        id: newId(),
        account: { connect: { id: account.id } },
        direction: line.direction,
        amount: line.amount,
        currency: line.currency,
        entryType: journal.entryType ?? 'NORMAL',
        subjectUserId: line.subjectUserId ?? null,
        memo: line.memo ?? null,
      });
    }
    return resolved;
  }

  /** Reads back a posted journal with its lines, for the admin timeline. */
  async findJournal(ledgerTxId: string, tx: PrismaTx): Promise<LedgerTransaction | null> {
    return tx.ledgerTransaction.findUnique({ where: { id: ledgerTxId } });
  }

  /**
   * The id of a previously posted journal, needed to link a reversal to its original.
   * Returns null when the original was never posted - which is itself meaningful: you
   * cannot reverse what never happened.
   */
  async findJournalId(txId: string, kind: Journal['kind'], tx: PrismaTx): Promise<string | null> {
    const journal = await tx.ledgerTransaction.findUnique({
      where: { txId_kind: { txId, kind } },
      select: { id: true },
    });
    return journal?.id ?? null;
  }

  /** Currencies touched by a journal, used by callers that log per-book effects. */
  static currenciesOf(journal: Journal): readonly Currency[] {
    return [...journalTotals(journal).keys()];
  }
}
