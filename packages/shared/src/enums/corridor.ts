/**
 * Pay-out corridor. project-overview.md scopes the launch to Orange Money in
 * Côte d'Ivoire and Senegal; the other UEMOA countries and operators are
 * declared so the routing table can grow without a schema migration, but are
 * gated off by `SUPPORTED_CORRIDORS` below.
 */
export const PAYOUT_OPERATOR = {
  ORANGE_MONEY: 'ORANGE_MONEY',
  MTN_MOMO: 'MTN_MOMO',
  WAVE: 'WAVE',
  MOOV: 'MOOV',
} as const;
export type PayoutOperator = (typeof PAYOUT_OPERATOR)[keyof typeof PAYOUT_OPERATOR];

export const PAYOUT_COUNTRY = {
  CI: 'CI',
  SN: 'SN',
  BF: 'BF',
  ML: 'ML',
  TG: 'TG',
  BJ: 'BJ',
  NE: 'NE',
  GW: 'GW',
} as const;
export type PayoutCountry = (typeof PAYOUT_COUNTRY)[keyof typeof PAYOUT_COUNTRY];

/** International dialling prefix per destination country. */
export const COUNTRY_DIAL_PREFIX: Readonly<Record<PayoutCountry, string>> = {
  CI: '+225',
  SN: '+221',
  BF: '+226',
  ML: '+223',
  TG: '+228',
  BJ: '+229',
  NE: '+227',
  GW: '+245',
};

/** National significant number length (digits after the dial prefix). */
export const COUNTRY_MSISDN_LENGTH: Readonly<Record<PayoutCountry, number>> = {
  CI: 10,
  SN: 9,
  BF: 8,
  ML: 8,
  TG: 8,
  BJ: 10,
  NE: 8,
  GW: 7,
};

/** Corridors live in phase 1. Anything else is rejected at quote time. */
export const SUPPORTED_CORRIDORS: ReadonlySet<`${PayoutCountry}:${PayoutOperator}`> = new Set([
  'CI:ORANGE_MONEY',
  'SN:ORANGE_MONEY',
]);

export function isCorridorSupported(
  country: PayoutCountry,
  operator: PayoutOperator,
): boolean {
  return SUPPORTED_CORRIDORS.has(`${country}:${operator}`);
}
