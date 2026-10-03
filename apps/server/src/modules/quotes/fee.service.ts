/**
 * Fee resolution from the versioned `FeeRule` table.
 *
 * Fees are DATA, never constants in a service. The spec never names an amount
 * (progress-tracker.md Open Question 4), so hardcoding one would have blocked the
 * quote engine on a pricing decision. A versioned table lets pricing land late, and
 * lets a quote record exactly which version priced it - which is what makes
 * success criterion #3 ("the fees charged match the simulation") auditable after the
 * fact rather than merely intended.
 */
import { Injectable } from '@nestjs/common';
import type { PayoutCountry, PayoutOperator, FeeRule } from '@prisma/client';
import { NotFoundError } from '../../common';
import { PrismaService } from '../../infrastructure';

export interface FeeQuote {
  readonly feeEurCents: bigint;
  readonly ruleVersion: number;
  readonly ruleId: string;
}

@Injectable()
export class FeeService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Resolves the fee for a gross amount on a corridor.
   *
   * Rule selection prefers the most specific match: a rule naming both country and
   * operator beats one naming only the country, which beats a global fallback. Within
   * the same specificity the highest version wins, so publishing a new version is how
   * pricing changes - no row is ever edited, which keeps historic quotes replayable.
   */
  async resolve(
    grossEurCents: bigint,
    country: PayoutCountry,
    operator: PayoutOperator,
    at: Date = new Date(),
  ): Promise<FeeQuote> {
    // The time window, the amount band and the corridor are three independent
    // conditions, each with its own "unbounded" encoding (`null`), so they are
    // expressed as separate AND groups rather than crammed into one object - a single
    // `OR` key at the top level would silently replace the others.
    const candidates = await this.prisma.client.feeRule.findMany({
      where: {
        active: true,
        effectiveFrom: { lte: at },
        minEurCents: { lte: grossEurCents },
        AND: [
          { OR: [{ effectiveTo: null }, { effectiveTo: { gt: at } }] },
          { OR: [{ maxEurCents: null }, { maxEurCents: { gt: grossEurCents } }] },
          // A rule either names this corridor or is a wildcard fallback.
          { OR: [{ country: null }, { country }] },
          { OR: [{ operator: null }, { operator }] },
        ],
      },
    });

    const best = [...candidates].sort(FeeService.bySpecificityThenVersion)[0];
    if (!best) {
      throw new NotFoundError(
        `fee rule for ${country}/${operator} at ${grossEurCents.toString()} cents`,
      );
    }

    return {
      feeEurCents: FeeService.computeFee(best, grossEurCents),
      ruleVersion: best.version,
      ruleId: best.id,
    };
  }

  /**
   * fee = fixed + floor(gross * bps / 10000), clamped to the rule's min and max.
   *
   * Basis points as an integer and a floored division: a percentage held as a float
   * would make the fee depend on the platform's rounding mode, and two clients
   * computing the same quote could disagree by a cent.
   */
  static computeFee(rule: FeeRule, grossEurCents: bigint): bigint {
    const variable = (grossEurCents * BigInt(rule.percentBps)) / 10_000n;
    let fee = rule.fixedFeeEurCents + variable;
    if (fee < rule.minFeeEurCents) fee = rule.minFeeEurCents;
    if (rule.maxFeeEurCents !== null && fee > rule.maxFeeEurCents) fee = rule.maxFeeEurCents;
    // A fee can never exceed the amount being sent; that would produce a negative
    // principal and a payout of zero.
    if (fee >= grossEurCents) {
      throw new RangeError(
        `fee rule ${rule.id} would consume the entire amount (${fee.toString()} >= ${grossEurCents.toString()})`,
      );
    }
    return fee;
  }

  /** Most specific first, then highest version. */
  private static bySpecificityThenVersion(a: FeeRule, b: FeeRule): number {
    const score = (r: FeeRule): number => (r.country ? 2 : 0) + (r.operator ? 1 : 0);
    const diff = score(b) - score(a);
    return diff !== 0 ? diff : b.version - a.version;
  }
}
