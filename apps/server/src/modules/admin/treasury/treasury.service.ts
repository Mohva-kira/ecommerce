/**
 * Treasury: the prefunding float, its history, top-ups and derived alerts.
 *
 * The float is the one number the disbursement path depends on being real. It is tracked
 * twice - what the provider reports and what the ledger believes - and a delta between
 * them means one is wrong. "Days of cover" turns a raw balance into the figure treasury
 * actually acts on: how long until the float runs out at the current rate.
 */
import { Inject, Injectable } from '@nestjs/common';
import {
  fromMinorUnits,
  toMinorUnits,
  xofToEurCents,
  type FloatHistoryPoint,
  type FloatHistoryQuery,
  type FloatStatus,
  type FloatTopUpRequest,
  type FloatTopUpResult,
  type TreasuryAlert,
} from '@corridor/shared';
import { newId, type AuthenticatedAdmin } from '../../../common';
import { PrismaService } from '../../../infrastructure';
import { APP_CONFIG, type AppConfig } from '../../../config';
import { AuditService } from '../../audit/audit.service';
import { BalanceService, PostingService, jFloatTopup } from '../../ledger';
import { PayOutRouter } from '../../payment-out';
import { LedgerAdminService } from '../ledger/ledger-admin.service';

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1_000;
/** Below this many days of cover the float is a problem even if the balance looks large. */
const LOW_COVER_DAYS = 3;
/** A provider/ledger delta above this share of the ledger float is "unexplained". */
const DELTA_ALERT_BPS = 100n;

@Injectable()
export class TreasuryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly balances: BalanceService,
    private readonly posting: PostingService,
    private readonly router: PayOutRouter,
    private readonly audit: AuditService,
    private readonly ledgerAdmin: LedgerAdminService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async floatStatus(): Promise<FloatStatus> {
    const kind = this.config.providers.payOut;
    const provider = this.router.byKind(kind);
    const [reported, ledger, burn] = await Promise.all([
      provider.getFloatBalance(),
      this.balances.floatBalanceXof(),
      this.burnPerDay(),
    ]);

    const threshold = this.config.engine.floatLowThresholdXof;
    return {
      currency: 'XOF',
      providerBalanceMinorUnits: toMinorUnits(reported.xofUnits),
      ledgerBalanceMinorUnits: toMinorUnits(ledger > 0n ? ledger : 0n),
      deltaMinorUnits: (reported.xofUnits - ledger).toString(),
      providerSnapshotAt: reported.asOf.toISOString(),
      burnRatePerDayMinorUnits: toMinorUnits(burn),
      // Null, not infinity, when nothing is being spent: a zero burn rate means "unknown
      // runway", and rendering it as "infinite cover" would be a falsely reassuring figure.
      daysOfCover: burn === 0n ? null : Number((ledger * 10n) / burn) / 10,
      alertThresholdMinorUnits: toMinorUnits(threshold),
      belowThreshold: ledger < threshold,
      provider: kind,
    };
  }

  async history(query: FloatHistoryQuery): Promise<readonly FloatHistoryPoint[]> {
    const days = query.days ?? 30;
    const since = new Date(Date.now() - days * 24 * 60 * 60 * 1_000);

    const snapshots = await this.prisma.raw.$queryRaw<
      { day: Date; provider_xof: bigint; ledger_xof: bigint }[]
    >`
      SELECT DISTINCT ON (date_trunc('day', as_of))
        date_trunc('day', as_of) AS day,
        provider_xof_units AS provider_xof,
        ledger_xof_units   AS ledger_xof
      FROM float_snapshots
      WHERE as_of >= ${since}
      ORDER BY date_trunc('day', as_of), as_of DESC
    `;
    const disbursed = await this.prisma.raw.$queryRaw<{ day: Date; total: bigint }[]>`
      SELECT date_trunc('day', payout_dispatched_at) AS day, SUM(payout_xof_units) AS total
      FROM transactions
      WHERE payout_dispatched_at >= ${since}
      GROUP BY 1
    `;
    const topups = await this.prisma.raw.$queryRaw<{ day: Date; total: bigint }[]>`
      SELECT date_trunc('day', e.created_at) AS day, SUM(e.amount) AS total
      FROM ledger_entries e
      JOIN ledger_transactions lt ON lt.id = e.ledger_transaction_id
      JOIN ledger_accounts a ON a.id = e.account_id
      WHERE lt.kind = 'FLOAT_TOPUP' AND a.code = 'PREFUND_FLOAT'
        AND e.direction = 'DEBIT' AND e.created_at >= ${since}
      GROUP BY 1
    `;

    const key = (d: Date): string => d.toISOString().slice(0, 10);
    const out = new Map(disbursed.map((r) => [key(r.day), r.total]));
    const inn = new Map(topups.map((r) => [key(r.day), r.total]));

    return snapshots.map((s) => ({
      date: key(s.day),
      providerBalanceMinorUnits: toMinorUnits(s.provider_xof),
      ledgerBalanceMinorUnits: toMinorUnits(s.ledger_xof > 0n ? s.ledger_xof : 0n),
      disbursedMinorUnits: toMinorUnits(out.get(key(s.day)) ?? 0n),
      toppedUpMinorUnits: toMinorUnits(inn.get(key(s.day)) ?? 0n),
    }));
  }

  /**
   * Records a float top-up: the treasury wired EUR and the partner credited XOF.
   *
   * Idempotent on the request's key, held in the journal metadata: a retried request
   * returns the original journal instead of crediting the float twice - which would show
   * liquidity that does not exist, and let the engine dispatch past it.
   */
  async recordTopUp(body: FloatTopUpRequest, admin: AuthenticatedAdmin): Promise<FloatTopUpResult> {
    const existing = await this.prisma.client.ledgerTransaction.findFirst({
      where: { kind: 'FLOAT_TOPUP', metadata: { path: ['idempotencyKey'], equals: body.idempotencyKey } },
    });
    if (existing) {
      const auditLogId = await this.audit.record({
        actorType: 'admin',
        actorId: admin.id,
        action: 'treasury.topup.replayed',
        entityType: 'ledger_transaction',
        entityId: existing.id,
      });
      return {
        topUpId: existing.id,
        ledgerJournalId: existing.id,
        newLedgerBalanceMinorUnits: toMinorUnits(await this.balances.floatBalanceXof()),
        auditLogId,
      };
    }

    const xof = fromMinorUnits(body.amountMinorUnits);
    // The EUR leg is derived from the XOF credited at the fixed parity. The inverse
    // conversion floors, so the two legs can differ by under a franc; that difference is a
    // real FX difference and appears in the FX_CLEARING residual, where it belongs.
    const eur = xofToEurCents(xof);

    const journal = jFloatTopup(eur, xof, body.bankReference, this.config.providers.payOut);
    const withKey = { ...journal, metadata: { ...journal.metadata, idempotencyKey: body.idempotencyKey, valueDate: body.valueDate, note: body.note, recordedBy: admin.id } };
    const posted = await this.prisma.serializable((tx) => this.posting.post(withKey, tx));

    const auditLogId = await this.audit.record({
      actorType: 'admin',
      actorId: admin.id,
      action: 'treasury.topup.recorded',
      entityType: 'ledger_transaction',
      entityId: posted.id,
      payload: { xof: xof.toString(), eur: eur.toString(), bankReference: body.bankReference, note: body.note },
    });

    return {
      topUpId: posted.id,
      ledgerJournalId: posted.id,
      newLedgerBalanceMinorUnits: toMinorUnits(await this.balances.floatBalanceXof()),
      auditLogId,
    };
  }

  /**
   * Alerts derived from the current state rather than stored.
   *
   * Computed on read because every one of them is a pure function of numbers already in
   * the database; a stored alert would need clearing logic and could go stale.
   */
  async alerts(): Promise<readonly TreasuryAlert[]> {
    const status = await this.floatStatus();
    const now = new Date().toISOString();
    const out: TreasuryAlert[] = [];
    const push = (severity: TreasuryAlert['severity'], code: TreasuryAlert['code'], message: string): void => {
      out.push({ id: newId(), severity, code, message, raisedAt: now, acknowledgedAt: null });
    };

    if (status.belowThreshold) {
      push('CRITICAL', 'FLOAT_BELOW_THRESHOLD', `Float is ${status.ledgerBalanceMinorUnits} XOF, below the ${status.alertThresholdMinorUnits} XOF threshold.`);
    }
    if (status.daysOfCover !== null && status.daysOfCover < LOW_COVER_DAYS) {
      push('WARNING', 'DAYS_OF_COVER_LOW', `Only ${status.daysOfCover} days of cover at the current burn rate.`);
    }

    const ledger = BigInt(status.ledgerBalanceMinorUnits);
    const delta = BigInt(status.deltaMinorUnits);
    const absDelta = delta < 0n ? -delta : delta;
    if (ledger > 0n && absDelta * 10_000n > ledger * DELTA_ALERT_BPS) {
      push('WARNING', 'FLOAT_DELTA_UNEXPLAINED', `The provider and ledger float differ by ${status.deltaMinorUnits} XOF.`);
    }

    const bridge = await this.ledgerAdmin.fxBridge();
    const residualXof = BigInt(bridge.residualXofUnits) - BigInt(bridge.residualEurAsXofUnits);
    if (residualXof !== 0n) {
      push('INFO', 'FX_CLEARING_RESIDUAL', `The FX bridge carries an open position of ${residualXof.toString()} XOF.`);
    }

    const lost = await this.prisma.client.transaction.count({ where: { status: 'CAPTURE_FAILED' } });
    if (lost > 0) {
      push('CRITICAL', 'CAPTURE_FAILED_LOSS', `${lost} transfers paid out but could not be captured: a treasury loss.`);
    }
    return out;
  }

  private async burnPerDay(): Promise<bigint> {
    const result = await this.prisma.client.transaction.aggregate({
      _sum: { payoutXofUnits: true },
      where: { payOutDispatchedAt: { gte: new Date(Date.now() - SEVEN_DAYS_MS) } },
    });
    return (result._sum.payoutXofUnits ?? 0n) / 7n;
  }
}
