/**
 * Transaction search, the unified timeline, reconciliation and refunds.
 *
 * The timeline is the reason this module exists. Without it, an operator handed a ticket
 * about an indeterminate payout correlates four systems by hand - the FSM history, the
 * ledger, the provider webhooks and the queue - which is how a five-minute question
 * becomes an afternoon. One call returns all four.
 */
import { Injectable, type OnModuleInit } from '@nestjs/common';
import type { Prisma, Transaction } from '@prisma/client';
import {
  TX_STATUS,
  fromMinorUnits,
  toMinorUnits,
  type AdminTransactionDetail,
  type AdminTransactionListItem,
  type Paginated,
  type QueueJobState,
  type ReconciliationResolveRequest,
  type ReconciliationResolveResult,
  type RefundRequest,
  type RefundResult,
  type TransactionSearchQuery,
  type TransactionTimeline,
  type TxQueueJob,
} from '@corridor/shared';
import {
  NotFoundError,
  ValidationError,
  type AuthenticatedAdmin,
} from '../../../common';
import { PrismaService, QUEUE, QueueService, jobIds, type QueueName } from '../../../infrastructure';
import { AuditService } from '../../audit/audit.service';
import { TransitionService } from '../../transaction-engine/fsm/transition.service';
import { PayoutResolutionService } from '../../transaction-engine/payout-resolution.service';
import { ApprovalsService } from '../approvals/approvals.service';

interface Snapshot {
  fullName?: string;
  msisdnE164?: string;
  operator?: string;
  country?: string;
}

/** Statuses from which a human may declare what actually happened at the operator. */
const RESOLVABLE = [TX_STATUS.PAYOUT_UNKNOWN, TX_STATUS.RECONCILIATION_REQUIRED] as const;

@Injectable()
export class TransactionsAdminService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly transitions: TransitionService,
    private readonly resolution: PayoutResolutionService,
    private readonly queues: QueueService,
    private readonly approvals: ApprovalsService,
  ) {}

  /** Teaches the approvals workflow how a REFUND is carried out. */
  onModuleInit(): void {
    this.approvals.registerExecutor('REFUND', {
      approverRoles: ['COMPLIANCE_OFFICER', 'TREASURY_OPS'],
      describe: (payload) => {
        const p = payload as { reference?: string; amountEurCents?: string };
        return `Refund the full amount (${p.amountEurCents ?? '?'} EUR cents) of transfer ${p.reference ?? '?'}`;
      },
      execute: async (payload, context) => {
        const { txId } = payload as { txId: string };
        await this.prisma.serializable(async (tx) => {
          const current = await this.transitions.loadIfIn(txId, [TX_STATUS.RECONCILIATION_REQUIRED], tx);
          if (!current) {
            throw new ValidationError('the transfer is no longer refundable', { txId: ['state moved'] });
          }
          await this.transitions.apply(
            {
              txId,
              from: TX_STATUS.RECONCILIATION_REQUIRED,
              to: TX_STATUS.REFUND_PENDING,
              fsmVersion: current.fsmVersion,
              driver: 'ADMIN',
              reason: `refund approved (${context.approvalId})`,
            },
            tx,
          );
        });
        // The refund processor posts J5 and moves to REFUNDED; this only starts it.
        await this.queues.enqueueRefund(txId, 'admin-approved refund', context.adminId);
        return txId;
      },
    });
  }

  async search(query: TransactionSearchQuery): Promise<Paginated<AdminTransactionListItem>> {
    const limit = Math.min(query.limit ?? 25, 100);
    const where: Prisma.TransactionWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.reference ? { reference: query.reference } : {}),
      ...(query.senderPhone ? { sender: { phoneE164: { contains: query.senderPhone } } } : {}),
      ...(query.beneficiaryMsisdn
        ? { beneficiarySnapshot: { path: ['msisdnE164'], string_contains: query.beneficiaryMsisdn } }
        : {}),
      ...(query.payInRef
        ? { OR: [{ payInIntentRef: query.payInRef }, { payInChargeRef: query.payInRef }] }
        : {}),
      ...(query.payOutRef ? { payOutRef: query.payOutRef } : {}),
      ...(query.minEurCents || query.maxEurCents
        ? {
            grossEurCents: {
              ...(query.minEurCents ? { gte: fromMinorUnits(query.minEurCents) } : {}),
              ...(query.maxEurCents ? { lte: fromMinorUnits(query.maxEurCents) } : {}),
            },
          }
        : {}),
      ...(query.from || query.to
        ? {
            createdAt: {
              ...(query.from ? { gte: new Date(query.from) } : {}),
              ...(query.to ? { lte: new Date(query.to) } : {}),
            },
          }
        : {}),
    };

    const rows = await this.prisma.client.transaction.findMany({
      where,
      include: { sender: { select: { phoneE164: true } } },
      orderBy: { id: 'desc' },
      take: limit + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
    });
    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    return {
      items: page.map((row) => this.toListItem(row, row.sender.phoneE164)),
      nextCursor: hasMore ? (page[page.length - 1]?.id ?? null) : null,
      hasMore,
    };
  }

  async detail(txId: string): Promise<AdminTransactionDetail> {
    const row = await this.prisma.client.transaction.findUnique({
      where: { id: txId },
      include: { sender: { select: { phoneE164: true } }, quote: true },
    });
    if (!row) throw new NotFoundError('transaction', txId);

    const snapshot = row.beneficiarySnapshot as Snapshot;
    const refunded = row.payInRefundedAt !== null;
    // Milli-francs, so the sub-franc residual is expressible as an integer.
    const residualMilli = (row.quote.residualNum * 1_000n) / row.quote.residualDen;

    return {
      ...this.toListItem(row, row.sender.phoneE164),
      senderUserId: row.senderId,
      beneficiaryName: snapshot.fullName ?? null,
      idempotencyKey: row.idempotencyKey,
      payInProviderRef: row.payInIntentRef,
      payOutProviderRef: row.payOutRef,
      quoteId: row.quoteId,
      fxRoundingResidualMilliXof: toMinorUnits(residualMilli),
      failureCode: row.failureCode,
      failureMessage: row.failureMessage,
      refundedEurCents: toMinorUnits(refunded ? row.grossEurCents : 0n),
      canRefund:
        row.status === TX_STATUS.RECONCILIATION_REQUIRED &&
        row.payInChargeRef !== null &&
        !refunded,
      canResolve: (RESOLVABLE as readonly string[]).includes(row.status),
    };
  }

  async timeline(txId: string): Promise<TransactionTimeline> {
    const exists = await this.prisma.client.transaction.findUnique({
      where: { id: txId },
      select: { id: true },
    });
    if (!exists) throw new NotFoundError('transaction', txId);

    const [history, journals, webhooks, queueJobs] = await Promise.all([
      this.prisma.client.transactionStatusHistory.findMany({
        where: { txId },
        orderBy: { id: 'asc' },
      }),
      this.prisma.client.ledgerTransaction.findMany({
        where: { txId },
        include: { entries: { include: { account: true }, orderBy: { id: 'asc' } } },
        orderBy: { id: 'asc' },
      }),
      this.prisma.client.webhookEvent.findMany({ where: { txId }, orderBy: { id: 'asc' } }),
      this.queueJobsFor(txId),
    ]);

    return {
      txId,
      statusHistory: history.map((h) => ({
        id: h.id,
        fromStatus: h.fromStatus,
        toStatus: h.toStatus,
        reason: h.reason,
        actor: h.driver,
        occurredAt: h.createdAt.toISOString(),
      })),
      ledgerJournals: journals.map((j) => ({
        journalId: j.id,
        kind: j.kind,
        entryType: j.entries[0]?.entryType ?? 'NORMAL',
        // A journal can carry both currencies (J4 touches only EUR, but a top-up touches
        // both); the first line stands for the journal, and each line states its own.
        currency: j.entries[0]?.currency ?? 'EUR',
        postedAt: j.postedAt.toISOString(),
        lines: j.entries.map((e) => ({
          entryId: e.id,
          accountCode: e.account.code,
          direction: e.direction,
          currency: e.currency,
          amountMinorUnits: toMinorUnits(e.amount),
        })),
      })),
      webhooks: webhooks.map((w) => ({
        id: w.id,
        source: w.source,
        eventType: w.eventType,
        status: w.status,
        signatureValid: w.signatureValid,
        receivedAt: w.receivedAt.toISOString(),
        processedAt: w.processedAt?.toISOString() ?? null,
        failureReason: w.lastError,
      })),
      queueJobs,
    };
  }

  /**
   * BullMQ jobs for one transaction.
   *
   * Looked up by their DETERMINISTIC ids rather than by scanning every queue: job ids are
   * built from the transaction id (`payout-dispatch:{txId}`), so a direct fetch is cheap
   * and a scan would not scale with queue depth.
   */
  private async queueJobsFor(txId: string): Promise<TxQueueJob[]> {
    const candidates: ReadonlyArray<readonly [QueueName, string]> = [
      [QUEUE.PAYOUT_DISPATCH, jobIds.payoutDispatch(txId)],
      [QUEUE.PAYOUT_POLL, jobIds.payoutPoll(txId, 1)],
      [QUEUE.PAYOUT_POLL, jobIds.payoutPoll(txId, 2)],
      [QUEUE.PAYOUT_POLL, jobIds.payoutPoll(txId, 3)],
      [QUEUE.PAYIN_CAPTURE, jobIds.capture(txId)],
      [QUEUE.PAYIN_VOID, jobIds.void(txId)],
      [QUEUE.PAYIN_REFUND, jobIds.refund(txId)],
      [QUEUE.COMPLIANCE_SCREENING, jobIds.screening(txId)],
    ];

    const out: TxQueueJob[] = [];
    for (const [queueName, jobId] of candidates) {
      const job = await this.queues.queue(queueName).getJob(jobId);
      if (!job) continue;
      const state = (await job.getState()) as string;
      out.push({
        jobId,
        queueName,
        jobName: job.name,
        state: (state === 'waiting-children' || state === 'prioritized' || state === 'unknown'
          ? 'waiting'
          : state) as QueueJobState,
        attemptsMade: job.attemptsMade,
        enqueuedAt: new Date(job.timestamp).toISOString(),
        finishedAt: job.finishedOn ? new Date(job.finishedOn).toISOString() : null,
        failureReason: job.failedReason ?? null,
      });
    }
    return out;
  }

  /**
   * A human states what actually happened at the operator.
   *
   * Never inferred: the two possible truths are explicit in the request, and the shared
   * resolution service applies the matching journals and compensation exactly as a webhook
   * would. The justification is mandatory and goes to the audit log with the admin.
   */
  async resolve(
    txId: string,
    body: ReconciliationResolveRequest,
    admin: AuthenticatedAdmin,
  ): Promise<ReconciliationResolveResult> {
    const tx = await this.prisma.client.transaction.findUnique({ where: { id: txId } });
    if (!tx) throw new NotFoundError('transaction', txId);
    if (!(RESOLVABLE as readonly string[]).includes(tx.status)) {
      throw new ValidationError('this transfer is not awaiting reconciliation', {
        status: [`currently ${tx.status}`],
      });
    }

    const reason = `reconciled by an administrator: ${body.justification}`;
    const moved =
      body.resolution === 'CONFIRM_PAYOUT'
        ? await this.resolution.confirm(txId, body.operatorReference, 'ADMIN', reason)
        : await this.resolution.reject(txId, 'MANUAL_RECONCILIATION', body.justification, 'ADMIN', reason);

    if (!moved) {
      throw new ValidationError('the transfer changed state while resolving; reload and retry', {
        txId: ['state moved'],
      });
    }

    await this.prisma.client.transaction.update({
      where: { id: txId },
      data: {
        reconciledAt: new Date(),
        reconciledByAdminId: admin.id,
        reconciliationNote: body.justification,
      },
    });
    const auditLogId = await this.audit.record({
      actorType: 'admin',
      actorId: admin.id,
      action: 'transaction.reconciled',
      entityType: 'transaction',
      entityId: txId,
      payload: {
        resolution: body.resolution,
        operatorReference: body.operatorReference,
        justification: body.justification,
        previousStatus: tx.status,
      },
    });

    const after = await this.prisma.client.transaction.findUniqueOrThrow({ where: { id: txId } });
    return { txId, status: after.status, auditLogId };
  }

  /**
   * Requests a refund. Moves no money: it records intent for a SECOND administrator.
   *
   * Replayed requests with the same Idempotency-Key from the same admin return the same
   * pending approval instead of creating another, which is the idempotency guarantee for
   * an endpoint that cannot use the user-side guard (that one scopes keys by user id).
   */
  async requestRefund(
    txId: string,
    body: RefundRequest,
    admin: AuthenticatedAdmin,
  ): Promise<RefundResult> {
    const existing = await this.prisma.client.adminApproval.findFirst({
      where: {
        kind: 'REFUND',
        requestedByAdminId: admin.id,
        payload: { path: ['idempotencyKey'], equals: body.idempotencyKey },
      },
    });
    if (existing) {
      const auditLogId = await this.audit.record({
        actorType: 'admin',
        actorId: admin.id,
        action: 'refund.request.replayed',
        entityType: 'transaction',
        entityId: txId,
        payload: { approvalId: existing.id },
      });
      return this.pendingResult(txId, existing.id, auditLogId);
    }

    const tx = await this.prisma.client.transaction.findUnique({ where: { id: txId } });
    if (!tx) throw new NotFoundError('transaction', txId);

    if (tx.status !== TX_STATUS.RECONCILIATION_REQUIRED || tx.payInChargeRef === null || tx.payInRefundedAt) {
      throw new ValidationError('this transfer cannot be refunded in its current state', {
        status: [`currently ${tx.status}`],
      });
    }
    // Full refunds only. The refund processor returns the gross including the fee (the
    // service was not delivered); a partial refund would need its own journal and policy,
    // which the specs do not define.
    if (fromMinorUnits(body.amountEurCents) !== tx.grossEurCents) {
      throw new ValidationError('only a full refund of the debited amount is supported', {
        amountEurCents: [`must equal ${tx.grossEurCents.toString()}`],
      });
    }

    const approval = await this.approvals.request(
      'REFUND',
      {
        txId,
        reference: tx.reference,
        amountEurCents: body.amountEurCents,
        idempotencyKey: body.idempotencyKey,
      },
      body.justification,
      admin,
    );
    const auditLogId = await this.audit.record({
      actorType: 'admin',
      actorId: admin.id,
      action: 'refund.requested',
      entityType: 'transaction',
      entityId: txId,
      payload: { approvalId: approval.id, justification: body.justification },
    });
    return this.pendingResult(txId, approval.id, auditLogId);
  }

  private async pendingResult(txId: string, approvalId: string, auditLogId: string): Promise<RefundResult> {
    const tx = await this.prisma.client.transaction.findUniqueOrThrow({ where: { id: txId } });
    return {
      txId,
      status: tx.status,
      // Nothing is refunded until the second administrator approves.
      refundedEurCents: toMinorUnits(0n),
      ledgerJournalId: null,
      auditLogId,
      pendingApprovalId: approvalId,
    };
  }

  private toListItem(row: Transaction, senderPhone: string): AdminTransactionListItem {
    const snapshot = row.beneficiarySnapshot as Snapshot;
    return {
      txId: row.id,
      reference: row.reference,
      status: row.status,
      senderPhone,
      beneficiaryMsisdn: snapshot.msisdnE164 ?? '',
      country: (snapshot.country ?? 'CI') as AdminTransactionListItem['country'],
      operator: (snapshot.operator ?? 'ORANGE_MONEY') as AdminTransactionListItem['operator'],
      principalEurCents: toMinorUnits(row.principalEurCents),
      feeEurCents: toMinorUnits(row.feeEurCents),
      totalEurCents: toMinorUnits(row.grossEurCents),
      payoutXofUnits: toMinorUnits(row.payoutXofUnits),
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }
}
