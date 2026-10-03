import { describe, expect, it } from 'vitest';
import {
  fromMinorUnits,
  isValidMsisdnForCountry,
  toMinorUnits,
  uuidV7Schema,
} from './primitives';

describe('minor-unit transport', () => {
  it('round-trips a BigInt through a string without loss', () => {
    const amount = 9_007_199_254_740_993n;
    expect(fromMinorUnits(toMinorUnits(amount))).toBe(amount);
  });

  it('rejects malformed values rather than coercing them', () => {
    for (const bad of ['', '-1', '1.5', '01', 'abc', '1e3']) {
      expect(() => fromMinorUnits(bad)).toThrow(TypeError);
    }
  });
});

describe('uuidV7Schema', () => {
  it('accepts a v7 uuid', () => {
    expect(uuidV7Schema.safeParse('018f3a2b-4c5d-7e6f-8a9b-0c1d2e3f4a5b').success).toBe(true);
  });

  it('rejects a v4 uuid, since invariant #1 requires v7 specifically', () => {
    expect(uuidV7Schema.safeParse('f47ac10b-58cc-4372-a567-0e02b2c3d479').success).toBe(false);
  });
});

describe('isValidMsisdnForCountry', () => {
  it('accepts a 10-digit Ivorian number', () => {
    expect(isValidMsisdnForCountry('+2250701020304', 'CI')).toBe(true);
  });

  it('accepts a 9-digit Senegalese number', () => {
    expect(isValidMsisdnForCountry('+221771234567', 'SN')).toBe(true);
  });

  it('rejects a number whose prefix belongs to another country', () => {
    // The legacy app hardcoded +223 (Mali) while the launch corridors are CI/SN.
    expect(isValidMsisdnForCountry('+22370102030', 'CI')).toBe(false);
  });

  it('rejects a number of the wrong national length', () => {
    expect(isValidMsisdnForCountry('+225070102030', 'CI')).toBe(false);
  });
});
