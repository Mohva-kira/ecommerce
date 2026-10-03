/**
 * Ledger inspection and manual adjustments.
 *
 * Read paths aggregate in Postgres. An append-only ledger grows without bound, so a
 * balance computed by paging entries into Node stops working at exactly the moment the
 * business succeeds.
 *
 * Manual adjustments are the one write, and they are two things at once: a NEW journal
 * (invariant #3 forbids editing anything), and a dual-control action (nothing posts until
 * a second administrator approves).
 */
import { Injectable, type OnModuleInit } from '@nestjs/common';
import type { Currency, LedgerAccountCode, Prisma } from '@prisma/client';
import {
  eurCentsToXof,
  fromMinorUnits,
  toMinorUnits,
  type FxBridgeView,
  type LedgerAccountBalance,
  type LedgerAdjustmentRequest,
  type LedgerAdjustmentResult,
  type LedgerEntryQuery,
  type LedgerEntryRow,
  type Paginated,
  type SignedMinorUnitsWire,
  type TrialBalancePerCurrency,
} from '@corridor/shared';
import { NotFoundError, ValidationError, type AuthenticatedAdmin } from '../../../common';
import { PrismaService } from '../../../infrastructure';
import { AuditService } from '../../audit/audit.service';
import {
  BalanceService,
  PostingService,
  RoundingSweepService,
  isBalanced,
  jManualAdjustment,
  type JournalLine,
} from '../../ledger';
import { ApprovalsService } from '../approvals/approvals.service';

const CURRENCIES: readonly Currency[] = ['EUR', 'XOF'];

/** Signed decimal-string helper: BigInt may be negative, `toMinorUnits` forbids it. */
function signed(value: bigint): SignedMinorUnitsWire {
  return value.toString();
}

interface AdjustmentPayload {
  currency: Currency;
  lines: { accountCode: LedgerAccountCode; direction: 'DEBIT' | 'CREDIT'; amountMinorUnits: string }[];
  memo: string;
  justification: string;
  idempotencyKey: string;
  requestedBy: string;
}

interface EntryRaw {
  entry_id: string;
  journal_id: string;
  tx_id: string | null;
  kind: LedgerEntryRow['kind'];
  entry_type: LedgerEntryRow['entryType'];
  code: LedgerAccountCode;
  currency: Currency;
  direction: 'DEBIT' | 'CREDIT';
  amount: bigint;
  memo: string | null;
  posted_at: Date;
  running: bigint;
}

@Injectable()
export class LedgerAdminService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly balances: BalanceService,
    private readonly posting: PostingService,
    private readonly rounding: RoundingSweepService,
    private readonly audit: AuditService,
    private readonly approvals: ApprovalsService,
  ) {}

  onModuleInit(): void {
    this.approvals.registerExecutor('LEDGER_ADJUSTMENT', {
      approverRoles: ['TREASURY_OPS'],
      describe: (payload) => {
        const p = payload as AdjustmentPayload;
        return `Manual adjustment in ${p.currency}: ${p.lines.length} lines, "${p.memo}"`;
      },
      execute: async (payload, context) => {
        const p = payload as AdjustmentPayload;
        const lines = this.toLines(p);
        const journal = await this.prisma.serializable((tx) =>
          this.posting.post(
            jManualAdjustment(lines, p.justification, p.requestedBy, context.adminId),
            tx,
          ),
        );
        return journal.id;
      },
    });
  }

  async accounts(): Promise<readonly LedgerAccountBalance[]> {
    const accounts = await this.balances.accountBalances();

    // Per-user liability sub-accounts are folded into one row per (code, currency): an
    // operator wants the total owed to senders, not one line per customer.
    const grouped = new Map<string, LedgerAccountBalance & { _debit: bigint; _credit: bigint }>();
    for (const a of accounts) {
      const key = `${a.code}:${a.currency}`;
      const current = grouped.get(key);
      if (current) {
        current._debit += a.debitTotal;
        current._credit += a.creditTotal;
        (current as { entryCount: number }).entryCount += a.entryCount;
      } else {
        grouped.set(key, {
          accountCode: a.code,
          accountType: await this.typeOf(a.code),
          currency: a.currency,
          debitTotalMinorUnits: '0',
          creditTotalMinorUnits: '0',
          balanceMinorUnits: '0',
          entryCount: a.entryCount,
          lastEntryAt: null,
          _debit: a.debitTotal,
          _credit: a.creditTotal,
        });
      }
    }

    const last = await this.lastEntryDates();
    return [...grouped.values()].map(({ _debit, _credit, ...row }) => ({
      ...row,
      debitTotalMinorUnits: toMinorUnits(_debit),
      creditTotalMinorUnits: toMinorUnits(_credit),
      balanceMinorUnits: signed(_debit - _credit),
      lastEntryAt: last.get(`${row.accountCode}:${row.currency}`)?.toISOString() ?? null,
    }));
  }

  /**
   * Entries of one account, with a RUNNING balance.
   *
   * The running figure is a window function over the account's entire history, so a row
   * shows the true balance after that entry rather than a total relative to the visible
   * page. The cost is a scan of the account's history per request, accepted for an admin
   * screen; a heavily used account would want a materialised running balance.
   */
  async entries(
    accountCode: LedgerAccountCode,
    query: LedgerEntryQuery,
  ): Promise<Paginated<LedgerEntryRow>> {
    const limit = Math.min(query.limit ?? 50, 200);
    const currency = query.currency ?? null;
    const kind = query.kind ?? null;
    const from = query.from ? new Date(query.from) : null;
    const to = query.to ? new Date(query.to) : null;
    const cursor = query.cursor ?? null;

    const rows = await this.prisma.raw.$queryRaw<EntryRaw[]>`
      SELECT * FROM (
        SELECT
          e.id            AS entry_id,
          e.ledger_transaction_id AS journal_id,
          lt.tx_id        AS tx_id,
          lt.kind         AS kind,
          e.entry_type    AS entry_type,
          a.code          AS code,
          e.currency      AS currency,
          e.direction     AS direction,
          e.amount        AS amount,
          e.memo          AS memo,
          lt.posted_at    AS posted_at,
          SUM(CASE WHEN e.direction = 'DEBIT' THEN e.amount ELSE -e.amount END)
            OVER (PARTITION BY a.code, e.currency ORDER BY e.id) AS running
        FROM ledger_entries e
        JOIN ledger_accounts a      ON a.id = e.account_id
        JOIN ledger_transactions lt ON lt.id = e.ledger_transaction_id
        WHERE a.code::text = ${accountCode}
          AND (${currency}::text IS NULL OR e.currency::text = ${currency}::text)
      ) t
      WHERE (${kind}::text IS NULL OR t.kind::text = ${kind}::text)
        AND (${from}::timestamptz IS NULL OR t.posted_at >= ${from}::timestamptz)
        AND (${to}::timestamptz IS NULL OR t.posted_at <= ${to}::timestamptz)
        AND (${cursor}::text IS NULL OR t.entry_id < ${cursor}::text)
      ORDER BY t.entry_id DESC
      LIMIT ${limit + 1}
    `;

    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    return {
      items: page.map((r) => ({
        entryId: r.entry_id,
        journalId: r.journal_id,
        txId: r.tx_id,
        kind: r.kind,
        entryType: r.entry_type,
        accountCode: r.code,
        currency: r.currency,
        debitMinorUnits: toMinorUnits(r.direction === 'DEBIT' ? r.amount : 0n),
        creditMinorUnits: toMinorUnits(r.direction === 'CREDIT' ? r.amount : 0n),
        runningBalanceMinorUnits: signed(r.running),
        memo: r.memo,
        postedAt: r.posted_at.toISOString(),
      })),
      nextCursor: hasMore ? (page[page.length - 1]?.entry_id ?? null) : null,
      hasMore,
    };
  }

  async trialBalance(): Promise<readonly TrialBalancePerCurrency[]> {
    const out: TrialBalancePerCurrency[] = [];
    for (const currency of CURRENCIES) {
      const tb = await this.balances.trialBalance(currency);

      // Rows are per account code; user sub-accounts are folded together.
      const rows = new Map<string, { code: LedgerAccountCode; d: bigint; c: bigint }>();
      for (const a of tb.accounts) {
        const row = rows.get(a.code) ?? { code: a.code, d: 0n, c: 0n };
        row.d += a.debitTotal;
        row.c += a.creditTotal;
        rows.set(a.code, row);
      }
      out.push({
        currency,
        debitTotalMinorUnits: toMinorUnits(tb.debitTotal),
        creditTotalMinorUnits: toMinorUnits(tb.creditTotal),
        balanced: tb.balanced,
        rows: await Promise.all(
          [...rows.values()].map(async (r) => ({
            accountCode: r.code,
            accountType: await this.typeOf(r.code),
            debitMinorUnits: toMinorUnits(r.d),
            creditMinorUnits: toMinorUnits(r.c),
          })),
        ),
        computedAt: tb.asOf.toISOString(),
      });
    }
    return out;
  }

  /**
   * The FX bridge: the real treasury exposure.
   *
   * FX_CLEARING exists in both currencies. Captures credit the EUR side and confirmed
   * payouts debit the XOF side, so a non-zero residual means XOF was disbursed that EUR
   * has not yet funded - float being consumed faster than it is topped up.
   */
  async fxBridge(): Promise<FxBridgeView> {
    const [eur, xof] = await Promise.all([
      this.balances.accountBalances({ code: 'FX_CLEARING', currency: 'EUR' }),
      this.balances.accountBalances({ code: 'FX_CLEARING', currency: 'XOF' }),
    ]);
    const eurDebit = eur.reduce((s, a) => s + a.debitTotal, 0n);
    const eurCredit = eur.reduce((s, a) => s + a.creditTotal, 0n);
    const xofDebit = xof.reduce((s, a) => s + a.debitTotal, 0n);
    const xofCredit = xof.reduce((s, a) => s + a.creditTotal, 0n);

    const residualEur = eurDebit - eurCredit;
    const residualXof = xofDebit - xofCredit;
    // The EUR residual restated in XOF at the fixed parity, preserving its sign.
    const eurAsXof = residualEur >= 0n ? eurCentsToXof(residualEur) : -eurCentsToXof(-residualEur);

    const open = await this.rounding.openAccrual();
    const unsettled = await this.prisma.client.transaction.count({
      where: { status: { in: ['PAYOUT_QUEUED', 'PAYOUT_DISPATCHED', 'PAYOUT_UNKNOWN', 'RECONCILIATION_REQUIRED'] } },
    });

    return {
      eurLegDebitCents: toMinorUnits(eurDebit),
      eurLegCreditCents: toMinorUnits(eurCredit),
      xofLegDebitUnits: toMinorUnits(xofDebit),
      xofLegCreditUnits: toMinorUnits(xofCredit),
      residualEurCents: signed(residualEur),
      residualXofUnits: signed(residualXof),
      residualEurAsXofUnits: signed(eurAsXof),
      // Whole francs only: the sub-franc remainder is not yet recognisable as revenue.
      roundingResidualXofUnits: toMinorUnits(open.numerator / open.denominator),
      unsettledJournalCount: unsettled,
      computedAt: new Date().toISOString(),
    };
  }

  /**
   * Requests a manual adjustment. Posts nothing: it records intent for a second admin.
   *
   * Validated up front - balanced per currency, and only accounts that can be adjusted -
   * so an obviously wrong request fails now instead of surfacing at approval time, when
   * the approver has already spent attention on it.
   */
  async requestAdjustment(
    body: LedgerAdjustmentRequest,
    admin: AuthenticatedAdmin,
  ): Promise<LedgerAdjustmentResult> {
    const existing = await this.prisma.client.adminApproval.findFirst({
      where: {
        kind: 'LEDGER_ADJUSTMENT',
        requestedByAdminId: admin.id,
        payload: { path: ['idempotencyKey'], equals: body.idempotencyKey },
      },
    });
    if (existing) {
      const auditLogId = await this.audit.record({
        actorType: 'admin',
        actorId: admin.id,
        action: 'ledger.adjustment.request.replayed',
        entityType: 'admin_approval',
        entityId: existing.id,
      });
      return this.pending(existing.id, auditLogId);
    }

    const payload: AdjustmentPayload = {
      currency: body.currency,
      lines: body.lines.map((l) => ({ ...l })),
      memo: body.memo,
      justification: body.justification,
      idempotencyKey: body.idempotencyKey,
      requestedBy: admin.id,
    };

    for (const line of payload.lines) {
      if (line.accountCode === 'USER_LIABILITY') {
        // USER_LIABILITY is held per customer, so a line naming only the code is
        // ambiguous. Correcting a customer's balance goes through the transfer's own
        // refund or reversal journals, not a free-form adjustment.
        throw new ValidationError('USER_LIABILITY cannot be adjusted by hand', {
          lines: ['use the refund flow for customer balances'],
        });
      }
    }

    const lines = this.toLines(payload);
    const draft = { kind: 'MANUAL_ADJUSTMENT' as const, description: '', lines };
    if (!isBalanced(draft)) {
      throw new ValidationError(`the lines do not balance in ${body.currency}`, {
        lines: ['debits must equal credits'],
      });
    }
    await this.assertAccountsExist(payload);

    const approval = await this.approvals.request(
      'LEDGER_ADJUSTMENT',
      payload as unknown as Prisma.InputJsonValue,
      body.justification,
      admin,
    );
    const auditLogId = await this.audit.record({
      actorType: 'admin',
      actorId: admin.id,
      action: 'ledger.adjustment.requested',
      entityType: 'admin_approval',
      entityId: approval.id,
      payload: { currency: body.currency, memo: body.memo, justification: body.justification },
    });
    return this.pending(approval.id, auditLogId);
  }

  private pending(approvalId: string, auditLogId: string): LedgerAdjustmentResult {
    return {
      journalId: null,
      entryType: 'ADJUSTMENT',
      balanced: true,
      auditLogId,
      pendingApprovalId: approvalId,
    };
  }

  private toLines(p: AdjustmentPayload): JournalLine[] {
    return p.lines.map((l) => ({
      code: l.accountCode,
      currency: p.currency,
      direction: l.direction,
      amount: fromMinorUnits(l.amountMinorUnits),
      memo: p.memo,
    }));
  }

  private async assertAccountsExist(p: AdjustmentPayload): Promise<void> {
    for (const line of p.lines) {
      const found = await this.prisma.client.ledgerAccount.findFirst({
        where: { code: line.accountCode, currency: p.currency, subjectKey: 'GLOBAL' },
        select: { id: true },
      });
      if (!found) {
        throw new NotFoundError(`ledger account ${line.accountCode}/${p.currency}`);
      }
    }
  }

  private typeCache = new Map<LedgerAccountCode, LedgerAccountBalance['accountType']>();

  private async typeOf(code: LedgerAccountCode): Promise<LedgerAccountBalance['accountType']> {
    const cached = this.typeCache.get(code);
    if (cached) return cached;
    const account = await this.prisma.client.ledgerAccount.findFirst({
      where: { code },
      select: { type: true },
    });
    const type = account?.type ?? 'ASSET';
    this.typeCache.set(code, type);
    return type;
  }

  private async lastEntryDates(): Promise<Map<string, Date>> {
    const rows = await this.prisma.raw.$queryRaw<{ code: string; currency: string; last: Date }[]>`
      SELECT a.code::text AS code, e.currency::text AS currency, MAX(e.created_at) AS last
      FROM ledger_entries e JOIN ledger_accounts a ON a.id = e.account_id
      GROUP BY a.code, e.currency
    `;
    return new Map(rows.map((r) => [`${r.code}:${r.currency}`, r.last]));
  }
}
