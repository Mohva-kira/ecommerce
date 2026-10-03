/**
 * Sanctions and watchlist screening.
 *
 * Invariant #4 requires screening to PRECEDE any debit, while
 * `project-overview.md` describes screening as asynchronous. Both are satisfied by
 * splitting the job:
 *
 *  - The GATING check (this service, `screenBlocking`) is synchronous and runs inside
 *    the initiation request, against a locally replicated `SanctionsListEntry` table
 *    with a trigram index. Local means single-digit milliseconds, so a blocking check
 *    does not cost the 30-second UX target.
 *  - The ENRICHMENT check runs afterwards on a queue and can only DOWNGRADE a
 *    transaction - flag it, or reject it. It can never unblock a refused transfer and
 *    never runs between authorization and payout.
 *
 * An unreachable provider yields ERROR, which is treated exactly like
 * POTENTIAL_MATCH. Fail-closed: a screening outage must never silently let transfers
 * through, which is the one failure mode a regulator will not forgive.
 */
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { ScreeningDecision, ScreeningList, ScreeningType } from '@prisma/client';
import { newId } from '../../common';
import { PrismaService, type PrismaTx } from '../../infrastructure';
import { APP_CONFIG, type AppConfig } from '../../config';

export interface ScreeningSubject {
  readonly type: ScreeningType;
  readonly fullName: string;
  /** ISO date (YYYY-MM-DD). A birth date has no time zone, so it is not a Date. */
  readonly dateOfBirth?: string | null;
  readonly nationality?: string | null;
  readonly msisdn?: string | null;
  readonly userId?: string;
}

export interface ScreeningOutcome {
  readonly decision: ScreeningDecision;
  /** 0..10000 basis points of name similarity. An integer; never a float. */
  readonly score: number;
  readonly listsHit: readonly ScreeningList[];
  readonly matchedEntryIds: readonly string[];
  readonly listVersion: string | null;
  readonly latencyMs: number;
}

interface MatchRow {
  id: string;
  list: ScreeningList;
  normalized_name: string;
  list_version: string;
  similarity_bps: number;
  date_of_birth: string | null;
  nationalities: string[];
}

@Injectable()
export class ScreeningService {
  private readonly logger = new Logger(ScreeningService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /**
   * Normalises a name for comparison: uppercased, accents stripped, punctuation
   * removed, whitespace collapsed.
   *
   * Sanctions lists transliterate inconsistently, so comparing raw strings misses
   * obvious matches. The same normalisation is applied when the replica is populated,
   * so both sides of the comparison are built the same way.
   */
  static normalize(name: string): string {
    return name
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toUpperCase()
      .replace(/[^A-Z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  /**
   * The blocking check. Runs in-request, before any provider call.
   *
   * Returns ERROR rather than throwing when the replica is unusable (missing or
   * stale), because the caller must treat that as a potential match rather than as a
   * transport failure to retry.
   */
  async screenBlocking(subject: ScreeningSubject): Promise<ScreeningOutcome> {
    const startedAt = Date.now();
    const normalized = ScreeningService.normalize(subject.fullName);

    if (normalized === '') {
      return this.outcome('ERROR', 0, [], [], null, startedAt);
    }

    const staleness = await this.replicaStaleness();
    if (staleness === null || staleness > this.config.compliance.sanctionsListMaxAgeHours) {
      // A stale replica is not a clean result. Treating it as CLEAR would mean an
      // expired list silently disables screening - the exact outage that must fail
      // closed.
      this.logger.error(
        `sanctions replica is ${staleness === null ? 'absent' : `${staleness}h old`}; failing closed`,
      );
      return this.outcome('ERROR', 0, [], [], null, startedAt);
    }

    let matches: MatchRow[];
    try {
      matches = await this.findMatches(normalized);
    } catch (error) {
      this.logger.error(`sanctions query failed; failing closed`, error as Error);
      return this.outcome('ERROR', 0, [], [], null, startedAt);
    }

    if (matches.length === 0) {
      return this.outcome('CLEAR', 0, [], [], null, startedAt);
    }

    const best = matches[0];
    if (!best) return this.outcome('CLEAR', 0, [], [], null, startedAt);

    const corroborated = matches.filter((m) =>
      ScreeningService.corroborates(m, subject),
    );
    const score = best.similarity_bps;

    // An exact-enough name match corroborated by date of birth or nationality is a
    // confirmed hit. A strong name match on its own is a potential hit for a human to
    // arbitrate - "Mohamed Traore" is not evidence by itself.
    const decision: ScreeningDecision =
      score >= this.config.compliance.sanctionsConfirmThresholdBps && corroborated.length > 0
        ? 'CONFIRMED_MATCH'
        : 'POTENTIAL_MATCH';

    return this.outcome(
      decision,
      score,
      [...new Set(matches.map((m) => m.list))],
      matches.slice(0, 10).map((m) => m.id),
      best.list_version,
      startedAt,
    );
  }

  /**
   * Trigram similarity against the replica.
   *
   * `similarity()` with a GIN trigram index keeps this an index scan rather than a
   * full-table comparison, which is what makes a blocking check affordable.
   */
  private async findMatches(normalized: string): Promise<MatchRow[]> {
    const thresholdBps = this.config.compliance.sanctionsMatchThresholdBps;
    return this.prisma.raw.$queryRaw<MatchRow[]>`
      SELECT
        s.id,
        s.list,
        s.normalized_name,
        s.list_version,
        (similarity(s.normalized_name, ${normalized}) * 10000)::int AS similarity_bps,
        s.date_of_birth,
        s.nationalities
      FROM sanctions_list_entries s
      WHERE similarity(s.normalized_name, ${normalized}) * 10000 >= ${thresholdBps}
      ORDER BY similarity(s.normalized_name, ${normalized}) DESC
      LIMIT 25
    `;
  }

  /**
   * Does a secondary identifier support the name match?
   *
   * A name alone is weak evidence - common West African names collide constantly, and
   * treating every collision as a confirmed hit would block legitimate senders. A
   * matching birth date or nationality is what turns a name coincidence into a hit.
   */
  private static corroborates(match: MatchRow, subject: ScreeningSubject): boolean {
    if (match.date_of_birth && subject.dateOfBirth) {
      if (match.date_of_birth.slice(0, 10) === subject.dateOfBirth.slice(0, 10)) return true;
    }
    if (match.nationalities.length > 0 && subject.nationality) {
      const wanted = subject.nationality.toUpperCase();
      return match.nationalities.some((n) => n.toUpperCase() === wanted);
    }
    return false;
  }

  /** Age of the freshest replica row, in hours. `null` when the replica is empty. */
  private async replicaStaleness(): Promise<number | null> {
    const newest = await this.prisma.client.sanctionsListEntry.aggregate({
      _max: { fetchedAt: true },
    });
    const at = newest._max.fetchedAt;
    if (!at) return null;
    return (Date.now() - at.getTime()) / (60 * 60 * 1_000);
  }

  /** Persists the screening result. Evidence, retained under AML rules. */
  async record(
    subject: ScreeningSubject,
    outcome: ScreeningOutcome,
    txId: string | null,
    provider: string,
    tx: PrismaTx,
    isGating = true,
  ): Promise<void> {
    await tx.amlScreening.create({
      data: {
        id: newId(),
        txId,
        userId: subject.userId ?? null,
        type: subject.type,
        subjectName: ScreeningService.normalize(subject.fullName),
        subjectMsisdn: subject.msisdn ?? null,
        decision: outcome.decision,
        scoreBps: outcome.score,
        listsHit: [...outcome.listsHit],
        matchedEntryIds: [...outcome.matchedEntryIds],
        listVersion: outcome.listVersion,
        isGating,
        provider,
      },
    });
  }

  private outcome(
    decision: ScreeningDecision,
    score: number,
    listsHit: readonly ScreeningList[],
    matchedEntryIds: readonly string[],
    listVersion: string | null,
    startedAt: number,
  ): ScreeningOutcome {
    return {
      decision,
      score,
      listsHit,
      matchedEntryIds,
      listVersion,
      latencyMs: Date.now() - startedAt,
    };
  }
}
