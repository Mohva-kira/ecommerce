export const PAY_IN_PROVIDER_KIND = {
  STRIPE_CARD: 'STRIPE_CARD',
  /** Open Banking PISP. Phase 2: irrevocable, so no authorize/capture 2PC. */
  STRIPE_PISP: 'STRIPE_PISP',
  /** Deterministic offline stub, driven by MSISDN suffix scenarios. */
  STUB: 'STUB',
} as const;
export type PayInProviderKind = (typeof PAY_IN_PROVIDER_KIND)[keyof typeof PAY_IN_PROVIDER_KIND];

export const PAY_OUT_PROVIDER_KIND = {
  ORANGE_MONEY_DIRECT: 'ORANGE_MONEY_DIRECT',
  HUB2: 'HUB2',
  BIZAO: 'BIZAO',
  STUB: 'STUB',
} as const;
export type PayOutProviderKind =
  (typeof PAY_OUT_PROVIDER_KIND)[keyof typeof PAY_OUT_PROVIDER_KIND];

export const WEBHOOK_SOURCE = {
  STRIPE: 'STRIPE',
  ORANGE_MONEY: 'ORANGE_MONEY',
  HUB2: 'HUB2',
  BIZAO: 'BIZAO',
  STUB: 'STUB',
} as const;
export type WebhookSource = (typeof WEBHOOK_SOURCE)[keyof typeof WEBHOOK_SOURCE];

/**
 * Deterministic stub scenarios, selected by the last two digits of the
 * beneficiary MSISDN. This is what makes success criterion #5 ("simulated payout
 * rejection voids the authorization") a runnable end-to-end test, and gives
 * apps/mobile a fully offline backend.
 */
export const STUB_SCENARIO = {
  /** ...00 — nominal success. */
  SUCCESS: '00',
  /** ...01 — operator rejects deterministically; authorization must be voided. */
  PAYOUT_REJECTED: '01',
  /** ...02 — dispatch times out; must land in PAYOUT_UNKNOWN, never voided. */
  PAYOUT_TIMEOUT: '02',
  /** ...03 — 3D Secure challenge required before authorization. */
  REQUIRES_3DS: '03',
  /** ...04 — payout confirmed but capture fails; must land in CAPTURE_FAILED. */
  CAPTURE_FAILURE: '04',
} as const;
export type StubScenario = (typeof STUB_SCENARIO)[keyof typeof STUB_SCENARIO];
