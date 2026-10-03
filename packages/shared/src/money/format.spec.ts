import { describe, expect, it } from 'vitest';
import { formatMoney, parseMajorUnits } from './format';

describe('formatMoney', () => {
  it('renders EUR with two decimals', () => {
    expect(formatMoney(5_000n, 'EUR')).toContain('50,00');
  });

  it('renders XOF with no decimals, because the franc has no subunit', () => {
    const out = formatMoney(32_797n, 'XOF');
    expect(out).toContain('FCFA');
    expect(out).not.toContain(',');
  });

  it('pads the minor part', () => {
    expect(formatMoney(5_005n, 'EUR')).toContain('50,05');
  });

  it('stays exact above 2^53, where Number would lose precision', () => {
    const huge = 9_007_199_254_740_993n; // 2^53 + 1 minor units
    expect(formatMoney(huge, 'XOF')).toContain('993');
  });

  it('handles negative amounts', () => {
    expect(formatMoney(-5_000n, 'EUR')).toMatch(/^-/);
  });
});

describe('parseMajorUnits', () => {
  it('parses a plain integer', () => {
    expect(parseMajorUnits('50', 'EUR')).toBe(5_000n);
  });

  it('accepts both comma and dot as the decimal separator', () => {
    expect(parseMajorUnits('50,25', 'EUR')).toBe(5_025n);
    expect(parseMajorUnits('50.25', 'EUR')).toBe(5_025n);
  });

  it('strips grouping whitespace', () => {
    expect(parseMajorUnits('1 234', 'EUR')).toBe(123_400n);
  });

  it('rejects more decimals than the currency has', () => {
    expect(parseMajorUnits('50,255', 'EUR')).toBeNull();
    expect(parseMajorUnits('50,5', 'XOF')).toBeNull();
  });

  it('returns null on garbage instead of guessing', () => {
    for (const input of ['', 'abc', '-50', '5e3', '50,', '.5']) {
      expect(parseMajorUnits(input, 'EUR')).toBeNull();
    }
  });
});
