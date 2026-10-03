import { describe, expect, it } from 'vitest';
import { eurCentsToXof, xofRemainder, xofToEurCents } from './convert';
import { EUR_XOF_PARITY_NUMERATOR } from '../constants/currency';

describe('eurCentsToXof', () => {
  it('converts 1 EUR to 655 XOF, flooring the 0.957', () => {
    expect(eurCentsToXof(100n)).toBe(655n);
  });

  it('converts 50 EUR exactly', () => {
    // 5000 * 655957 / 100000 = 32797.85 -> 32797
    expect(eurCentsToXof(5_000n)).toBe(32_797n);
  });

  it('is exact on amounts that divide evenly', () => {
    // 100000 cents = 1000 EUR -> 655957 XOF exactly
    expect(eurCentsToXof(100_000n)).toBe(655_957n);
  });

  it('does not drift on large amounts, where a float would', () => {
    // A double multiplication by 655.957 loses value here; integer math does not.
    const oneBillionCents = 100_000_000_000n;
    expect(eurCentsToXof(oneBillionCents)).toBe(
      (oneBillionCents * EUR_XOF_PARITY_NUMERATOR) / 100_000n,
    );
  });

  it('maps zero to zero', () => {
    expect(eurCentsToXof(0n)).toBe(0n);
  });

  it('rejects negative amounts rather than silently flooring toward zero', () => {
    expect(() => eurCentsToXof(-1n)).toThrow(RangeError);
  });

  it('is monotonic: one more cent never yields less XOF', () => {
    for (let cents = 0n; cents < 500n; cents++) {
      expect(eurCentsToXof(cents + 1n)).toBeGreaterThanOrEqual(eurCentsToXof(cents));
    }
  });
});

describe('xofRemainder', () => {
  it('accounts for exactly the value the floor dropped', () => {
    const cents = 5_000n;
    const { numerator, denominator } = xofRemainder(cents);
    // floor * denominator + numerator == the exact unfloored product
    expect(eurCentsToXof(cents) * denominator + numerator).toBe(
      cents * EUR_XOF_PARITY_NUMERATOR,
    );
  });

  it('is zero when the conversion is exact', () => {
    expect(xofRemainder(100_000n).numerator).toBe(0n);
  });

  it('always stays strictly below the denominator', () => {
    for (let cents = 0n; cents < 300n; cents++) {
      const { numerator, denominator } = xofRemainder(cents);
      expect(numerator).toBeLessThan(denominator);
      expect(numerator).toBeGreaterThanOrEqual(0n);
    }
  });
});

describe('xofToEurCents', () => {
  it('is display-only and does not round-trip exactly', () => {
    // Flooring is not invertible: this documents the behaviour rather than
    // pretending the inverse is lossless.
    const cents = 5_000n;
    expect(xofToEurCents(eurCentsToXof(cents))).toBeLessThanOrEqual(cents);
  });
});
