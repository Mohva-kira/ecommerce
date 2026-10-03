export const SCREENING_TYPE = { SENDER: 'SENDER', BENEFICIARY: 'BENEFICIARY' } as const;
export type ScreeningType = (typeof SCREENING_TYPE)[keyof typeof SCREENING_TYPE];

/**
 * Screening outcome. ERROR is treated by the compliance service exactly like
 * POTENTIAL_MATCH — fail-closed. A sanctions provider being unreachable must
 * never silently allow a transfer (code-standards.md "Fail-Safe").
 */
export const SCREENING_DECISION = {
  CLEAR: 'CLEAR',
  POTENTIAL_MATCH: 'POTENTIAL_MATCH',
  CONFIRMED_MATCH: 'CONFIRMED_MATCH',
  ERROR: 'ERROR',
} as const;
export type ScreeningDecision = (typeof SCREENING_DECISION)[keyof typeof SCREENING_DECISION];

export const SCREENING_LIST = {
  UN: 'UN',
  OFAC: 'OFAC',
  EU_CFSP: 'EU_CFSP',
  BCEAO: 'BCEAO',
  INTERNAL_BLOCKLIST: 'INTERNAL_BLOCKLIST',
  PEP: 'PEP',
} as const;
export type ScreeningList = (typeof SCREENING_LIST)[keyof typeof SCREENING_LIST];

/**
 * The ceiling window.
 *
 * OPEN QUESTION (context/progress-tracker.md): architecture.md invariant #4 says
 * "cumul glissant mensuel" (rolling), while project-overview.md says
 * "200 000 FCFA/mois" (per month). These are materially different rules — 200k on
 * 20 January then 200k on 1 February is blocked by one and allowed by the other.
 * ROLLING_30D is the default because it is the stricter reading and invariant #4
 * is the normative document. Switchable by config, no migration needed.
 */
export const COMPLIANCE_WINDOW = {
  ROLLING_30D: 'ROLLING_30D',
  CALENDAR_MONTH: 'CALENDAR_MONTH',
} as const;
export type ComplianceWindow = (typeof COMPLIANCE_WINDOW)[keyof typeof COMPLIANCE_WINDOW];
