import { Injectable } from '@nestjs/common';
import { Currency, LedgerAccountCode, type LedgerAccount } from '@prisma/client';
import { NotFoundError, newId } from '../../common';
import { PrismaService, type PrismaTx } from '../../infrastructure';

/** The global (non per-user) subject key. See the schema comment on `subjectKey`. */
export const GLOBAL_SUBJECT = 'GLOBAL';

/**
 * Resolves chart-of-accounts rows to ids.
 *
 * Global accounts are seeded by migration and never change, so they are cached for
 * the process lifetime. Per-user liability sub-accounts are created on first use
 * inside the caller's transaction, because a new user has no account until their
 * first reservation.
 */
@Injectable()
export class LedgerAccountsService {
  private readonly globalCache = new Map<string, LedgerAccount>();

  constructor(private readonly prisma: PrismaService) {}

  private static cacheKey(code: LedgerAccountCode, currency: Currency, subject: string): string {
    return `${code}:${currency}:${subject}`;
  }

  /**
   * A seeded global account. Missing means the chart-of-accounts migration did not
   * run — a deployment fault, not a runtime condition, so it throws rather than
   * silently creating an account that no accountant approved.
   */
  async global(code: LedgerAccountCode, currency: Currency, tx?: PrismaTx): Promise<LedgerAccount> {
    const key = LedgerAccountsService.cacheKey(code, currency, GLOBAL_SUBJECT);
    const cached = this.globalCache.get(key);
    if (cached) return cached;

    const db = tx ?? this.prisma.client;
    const account = await db.ledgerAccount.findUnique({
      where: { code_currency_subjectKey: { code, currency, subjectKey: GLOBAL_SUBJECT } },
    });
    if (!account) {
      throw new NotFoundError(`ledger account ${code}/${currency}`);
    }
    this.globalCache.set(key, account);
    return account;
  }

  /**
   * The per-user liability sub-account, created on demand.
   *
   * `upsert` on the natural key rather than find-then-create: two concurrent first
   * transfers by the same user would otherwise race and one would fail the unique
   * constraint.
   */
  async forUser(
    code: LedgerAccountCode,
    currency: Currency,
    userId: string,
    tx: PrismaTx,
  ): Promise<LedgerAccount> {
    return tx.ledgerAccount.upsert({
      where: { code_currency_subjectKey: { code, currency, subjectKey: userId } },
      create: {
        id: newId(),
        code,
        currency,
        type: 'LIABILITY',
        normalBalance: 'CREDIT',
        subjectUserId: userId,
        subjectKey: userId,
        label: `User liability (${userId})`,
      },
      update: {},
    });
  }
}
