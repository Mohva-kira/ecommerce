/**
 * The ceiling window.
 *
 * The specs contradict each other and the difference is material:
 * `architecture.md` invariant #4 says "cumul glissant mensuel" (rolling), while
 * `project-overview.md` says "200 000 FCFA/mois" (per month). 200 000 on 20 January
 * then 200 000 on 1 February is blocked by the first rule and allowed by the second.
 *
 * Rather than pick silently, both are implemented behind one interface and selected
 * by `COMPLIANCE_CEILING_WINDOW`. The default is ROLLING_30D: it is the stricter
 * reading, `architecture.md` is the normative document, and fail-safe favours the
 * stricter rule. The decision is logged in progress-tracker.md Open Question 1 for
 * the compliance owner to settle against the BCEAO instruction text.
 *
 * `Transaction.countsTowardCeilingAt` is stored explicitly so switching the strategy
 * is a config change plus a backfill, not a schema migration.
 */
import { Inject, Injectable } from '@nestjs/common';
import type { ComplianceWindow } from '@prisma/client';
import { CEILING_ROLLING_WINDOW_DAYS } from '@corridor/shared';
import { APP_CONFIG, type AppConfig } from '../../config';

export interface CeilingWindow {
  readonly start: Date;
  readonly end: Date;
  readonly kind: ComplianceWindow;
}

export interface CeilingWindowStrategy {
  readonly kind: ComplianceWindow;
  windowFor(now: Date): CeilingWindow;
}

/** The stricter reading: no stacking across a month boundary. */
export class Rolling30DStrategy implements CeilingWindowStrategy {
  readonly kind: ComplianceWindow = 'ROLLING_30D';

  windowFor(now: Date): CeilingWindow {
    const end = new Date(now.getTime());
    const start = new Date(end.getTime() - CEILING_ROLLING_WINDOW_DAYS * 24 * 60 * 60 * 1_000);
    return { start, end, kind: this.kind };
  }
}

/**
 * The calendar-month reading, matching how a user reads a bank statement.
 *
 * A calendar month is meaningless without a timezone, so the boundary is computed in
 * the configured `COMPLIANCE_TZ` rather than in the server's local time - otherwise
 * the same transfer would or would not count depending on where the container runs.
 */
export class CalendarMonthStrategy implements CeilingWindowStrategy {
  readonly kind: ComplianceWindow = 'CALENDAR_MONTH';

  constructor(private readonly timezone: string) {}

  windowFor(now: Date): CeilingWindow {
    const { year, month } = this.civilDateIn(now);
    // Built from UTC parts then shifted by the zone's offset at that instant, which
    // handles zones whose offset differs from UTC without pulling in a date library.
    const startUtc = Date.UTC(year, month - 1, 1, 0, 0, 0, 0);
    const endUtc = Date.UTC(month === 12 ? year + 1 : year, month === 12 ? 0 : month, 1, 0, 0, 0, 0);
    const offsetMs = this.offsetMsAt(new Date(startUtc));
    return {
      start: new Date(startUtc - offsetMs),
      end: new Date(endUtc - offsetMs),
      kind: this.kind,
    };
  }

  /** The civil year and month at `instant` in the configured zone. */
  private civilDateIn(instant: Date): { year: number; month: number } {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: this.timezone,
      year: 'numeric',
      month: 'numeric',
    }).formatToParts(instant);
    const year = Number(parts.find((p) => p.type === 'year')?.value ?? '0');
    const month = Number(parts.find((p) => p.type === 'month')?.value ?? '0');
    return { year, month };
  }

  /** The zone's UTC offset in milliseconds at a given instant. */
  private offsetMsAt(instant: Date): number {
    const formatted = new Intl.DateTimeFormat('en-US', {
      timeZone: this.timezone,
      hour12: false,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }).formatToParts(instant);
    const get = (type: string): number =>
      Number(formatted.find((p) => p.type === type)?.value ?? '0');
    const asUtc = Date.UTC(
      get('year'),
      get('month') - 1,
      get('day'),
      get('hour') % 24,
      get('minute'),
      get('second'),
    );
    return asUtc - instant.getTime();
  }
}

@Injectable()
export class CeilingWindowService {
  private readonly strategy: CeilingWindowStrategy;

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    this.strategy =
      config.compliance.ceilingWindow === 'CALENDAR_MONTH'
        ? new CalendarMonthStrategy(config.compliance.timezone)
        : new Rolling30DStrategy();
  }

  get kind(): ComplianceWindow {
    return this.strategy.kind;
  }

  current(now: Date = new Date()): CeilingWindow {
    return this.strategy.windowFor(now);
  }
}
