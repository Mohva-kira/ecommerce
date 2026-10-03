/**
 * Read-side of the ledger: account balances, the per-currency trial balance, and the
 * FX bridge position.
 *
 * All sums are computed in Postgres with BigInt aggregation rather than by loading
 * entries into Node. An append-only ledger grows without bound, so a balance that
 * pages rows into memory stops working at exactly the moment the business succeeds.
 */
import { Injectable } from '@nestjs/common';
import type { Currency, LedgerAccountCode, LedgerDirection } from '@prisma/client';
import { Prisma } from '@prisma/client';
import { eurCentsToXof } from '@corridor/shared';
import { PrismaService } from '../../infrastructure';

export interface AccountBalance {
  readonly accountId: string;
  readonly code: LedgerAccountCode;
  readonly currency: Currency;
  readonly normalBalance: LedgerDirection;
  readonly subjectUserId: string | null;
  readonly debitTotal: bigint;
  readonly creditTotal: bigint;
  /**
   * Signed in the direction the account normally increases, so an accountant reads a
   * positive asset balance as "we hold this much" rather than having to know which
   * side the account sits on.
   */
  readonly balance: bigint;
  readonly entryCount: number;
}

export interface TrialBalance {
  readonly currency: Currency;
  readonly debitTotal: bigint;
  readonly creditTotal: bigint;
  /** Must be zero. A non-zero value means the deferred balance trigger was bypassed. */
  readonly difference: bigint;
  readonly balanced: boolean;
  readonly accounts: readonly AccountBalance[];
  readonly asOf: Date;
}

export interface FxBridgePosition {
  /** Net EUR pushed into the bridge by captures, minus what top-ups pulled back. */
  readonly eurLegCents: bigint;
  /** Net XOF pulled out of the bridge by confirmed payouts. */
  readonly xofLegUnits: bigint;
  /** The EUR leg restated in XOF at the legal parity, for comparison. */
  readonly eurLegAsXofUnits: bigint;
  /**
   * `xofLeg - eurLegAsXof`. A positive residual means XOF was disbursed that EUR has
   * not yet funded: the float is being consumed faster than it is topped up. This
   * figure IS the treasury exposure, which is why it has its own admin screen rather
   * than being buried in a trial balance.
   */
  readonly residualXofUnits: bigint;
  readonly asOf: Date;
}

interface BalanceRow {
  account_id: string;
  code: LedgerAccountCode;
  currency: Currency;
  normal_balance: LedgerDirection;
  subject_user_id: string | null;
  debit_total: bigint | null;
  credit_total: bigint | null;
  entry_count: bigint;
}

@Injectable()
export class BalanceService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Per-account totals, optionally as at a point in time.
   *
   * `asOf` exists because an append-only ledger can answer "what was the balance last
   * Tuesday?" exactly, by filtering on `created_at`. That is the whole practical
   * payoff of immutability, and an auditor will ask for it.
   */
  async accountBalances(options: {
    currency?: Currency;
    code?: LedgerAccountCode;
    subjectUserId?: string;
    asOf?: Date;
  } = {}): Promise<readonly AccountBalance[]> {
    const { currency, code, subjectUserId, asOf } = options;

    const rows = await this.prisma.raw.$queryRaw<BalanceRow[]>`
      SELECT
        a.id                AS account_id,
        a.code              AS code,
        a.currency          AS currency,
        a.normal_balance    AS normal_balance,
        a.subject_user_id   AS subject_user_id,
        COALESCE(SUM(e.amount) FILTER (WHERE e.direction = 'DEBIT'), 0)  AS debit_total,
        COALESCE(SUM(e.amount) FILTER (WHERE e.direction = 'CREDIT'), 0) AS credit_total,
        COUNT(e.id)         AS entry_count
      FROM ledger_accounts a
      LEFT JOIN ledger_entries e
        ON e.account_id = a.id
       AND (${asOf ?? null}::timestamptz IS NULL OR e.created_at <= ${asOf ?? null}::timestamptz)
      WHERE (${currency ?? null}::text IS NULL OR a.currency::text = ${currency ?? null}::text)
        AND (${code ?? null}::text IS NULL OR a.code::text = ${code ?? null}::text)
        AND (${subjectUserId ?? null}::text IS NULL OR a.subject_user_id = ${subjectUserId ?? null}::text)
      GROUP BY a.id, a.code, a.currency, a.normal_balance, a.subject_user_id
      ORDER BY a.currency, a.code, a.subject_key
    `;

    return rows.map((row) => {
      const debitTotal = row.debit_total ?? 0n;
      const creditTotal = row.credit_total ?? 0n;
      return {
        accountId: row.account_id,
        code: row.code,
        currency: row.currency,
        normalBalance: row.normal_balance,
        subjectUserId: row.subject_user_id,
        debitTotal,
        creditTotal,
        balance:
          row.normal_balance === 'DEBIT' ? debitTotal - creditTotal : creditTotal - debitTotal,
        entryCount: Number(row.entry_count),
      };
    });
  }

  /**
   * The trial balance for one currency.
   *
   * Computed per currency and never across currencies: summing EUR and XOF into one
   * figure would require a rate, and a trial balance that depends on a rate proves
   * nothing. Each book balances on its own, which is what the deferred constraint
   * trigger enforces row by row.
   */
  async trialBalance(currency: Currency, asOf?: Date): Promise<TrialBalance> {
    const accounts = await this.accountBalances({ currency, ...(asOf ? { asOf } : {}) });
    let debitTotal = 0n;
    let creditTotal = 0n;
    for (const account of accounts) {
      debitTotal += account.debitTotal;
      creditTotal += account.creditTotal;
    }
    return {
      currency,
      debitTotal,
      creditTotal,
      difference: debitTotal - creditTotal,
      balanced: debitTotal === creditTotal,
      accounts,
      asOf: asOf ?? new Date(),
    };
  }

  /** The FX bridge position: the real cross-currency exposure. */
  async fxBridgePosition(asOf?: Date): Promise<FxBridgePosition> {
    const [eurLeg] = await this.accountBalances({
      code: 'FX_CLEARING',
      currency: 'EUR',
      ...(asOf ? { asOf } : {}),
    });
    const [xofLeg] = await this.accountBalances({
      code: 'FX_CLEARING',
      currency: 'XOF',
      ...(asOf ? { asOf } : {}),
    });

    // FX_CLEARING is a clearing account with a nominal DEBIT normal balance, so
    // `balance` is debits minus credits on both legs. Captures credit the EUR leg and
    // debit the XOF leg, so the two move in opposite directions by construction.
    const eurLegCents = -(eurLeg?.balance ?? 0n);
    const xofLegUnits = xofLeg?.balance ?? 0n;
    const eurLegAsXofUnits = eurLegCents >= 0n ? eurCentsToXof(eurLegCents) : 0n;

    return {
      eurLegCents,
      xofLegUnits,
      eurLegAsXofUnits,
      residualXofUnits: xofLegUnits - eurLegAsXofUnits,
      asOf: asOf ?? new Date(),
    };
  }

  /** The current XOF prefunding float, driving the pre-flight reservation check. */
  async floatBalanceXof(): Promise<bigint> {
    const [account] = await this.accountBalances({ code: 'PREFUND_FLOAT', currency: 'XOF' });
    return account?.balance ?? 0n;
  }

  /** Entries of one account, newest first, cursor-paginated for the admin UI. */
  async accountEntries(
    accountId: string,
    options: { cursor?: string; limit?: number; from?: Date; to?: Date } = {},
  ) {
    const limit = Math.min(options.limit ?? 50, 200);
    return this.prisma.client.ledgerEntry.findMany({
      where: {
        accountId,
        ...(options.from || options.to
          ? {
              createdAt: {
                ...(options.from ? { gte: options.from } : {}),
                ...(options.to ? { lte: options.to } : {}),
              },
            }
          : {}),
      },
      include: { ledgerTransaction: true },
      orderBy: { id: Prisma.SortOrder.desc },
      take: limit + 1,
      ...(options.cursor ? { cursor: { id: options.cursor }, skip: 1 } : {}),
    });
  }
}
