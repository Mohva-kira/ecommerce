/**
 * Development seed contacts — one per STUB pay-out scenario.
 *
 * The STUB provider picks its outcome from the last two digits of the beneficiary
 * MSISDN (`STUB_SCENARIO` in `@corridor/shared`). Reaching all five paths by hand means
 * typing a 10-digit Ivorian number with the right suffix each time, which is how a
 * scenario quietly stops being tested. Seeding one named contact per scenario makes every
 * path one tap away in the recent-contacts carousel.
 *
 * Gated on `__DEV__`, so it cannot ship. The numbers are valid Côte d'Ivoire MSISDNs by
 * `COUNTRY_MSISDN_LENGTH` (10 national digits) and are validated by the same
 * `isValidMsisdnForCountry` the app uses, asserted by a test rather than by eye.
 */
import { PAYOUT_COUNTRY, PAYOUT_OPERATOR, STUB_SCENARIO } from '@corridor/shared';
import type { Beneficiary, StubScenario } from '@corridor/shared';

export interface DevContact {
  readonly scenario: StubScenario;
  readonly beneficiary: Beneficiary;
  /** What the scenario does, shown as the contact's nickname in dev. */
  readonly explanation: string;
}

/** Côte d'Ivoire national numbers are 10 digits; 8 fixed + the 2-digit scenario suffix. */
function ivorianMsisdn(scenarioSuffix: string): string {
  return `+22507010203${scenarioSuffix}`.slice(0, 4 + 10);
}

/** Deterministic ids so a reload does not reshuffle the carousel. UUIDv7-shaped. */
function devId(index: number): string {
  const suffix = index.toString(16).padStart(2, '0');
  return `0192f000-0000-7000-8000-0000000000${suffix}`;
}

const SEED: readonly {
  scenario: StubScenario;
  fullName: string;
  explanation: string;
}[] = [
  { scenario: STUB_SCENARIO.SUCCESS, fullName: 'Awa Kone', explanation: 'Succes nominal' },
  {
    scenario: STUB_SCENARIO.PAYOUT_REJECTED,
    fullName: 'Ibrahim Traore',
    explanation: 'Payout refuse -> autorisation annulee',
  },
  {
    scenario: STUB_SCENARIO.PAYOUT_TIMEOUT,
    fullName: 'Fatou Bamba',
    explanation: 'Timeout -> PAYOUT_UNKNOWN, jamais annule',
  },
  {
    scenario: STUB_SCENARIO.REQUIRES_3DS,
    fullName: 'Yao N Guessan',
    explanation: 'Challenge 3D Secure requis',
  },
  {
    scenario: STUB_SCENARIO.CAPTURE_FAILURE,
    fullName: 'Mariam Cisse',
    explanation: 'Capture en echec -> CAPTURE_FAILED',
  },
];

export function devContacts(): readonly DevContact[] {
  return SEED.map((entry, index) => ({
    scenario: entry.scenario,
    explanation: entry.explanation,
    beneficiary: {
      id: devId(index),
      fullName: entry.fullName,
      msisdnE164: ivorianMsisdn(entry.scenario),
      operator: PAYOUT_OPERATOR.ORANGE_MONEY,
      country: PAYOUT_COUNTRY.CI,
      nickname: `STUB ${entry.scenario} — ${entry.explanation}`,
      lastUsedAt: null,
      useCount: 0,
      isBlocked: false,
      createdAt: '2026-01-01T00:00:00.000Z',
    } as Beneficiary,
  }));
}

/**
 * Merges the seed contacts into a server-provided list, in development only.
 * Server contacts come first: a real contact must never be pushed out of reach by a seed.
 */
export function withDevContacts(serverContacts: readonly Beneficiary[]): readonly Beneficiary[] {
  if (!__DEV__) return serverContacts;
  const known = new Set(serverContacts.map((contact) => contact.msisdnE164));
  const seeds = devContacts()
    .map((entry) => entry.beneficiary)
    .filter((contact) => !known.has(contact.msisdnE164));
  return [...serverContacts, ...seeds];
}
