export const CURRENCY = { EUR: 'EUR', XOF: 'XOF' } as const;
export type Currency = (typeof CURRENCY)[keyof typeof CURRENCY];
export const CURRENCY_VALUES = Object.values(CURRENCY) as readonly Currency[];
