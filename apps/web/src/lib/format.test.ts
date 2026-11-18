import { describe, expect, it } from 'vitest';
import { formatBB, formatChips, formatSigned } from './format';

describe('formatChips', () => {
  it('is exact below 100,000 and compact above', () => {
    expect(formatChips(0)).toBe('0');
    expect(formatChips(1250)).toBe('1,250');
    expect(formatChips(99_999)).toBe('99,999');
    expect(formatChips(100_000)).toBe('100K');
    expect(formatChips(125_500)).toBe('126K');
    expect(formatChips(3_250_000)).toBe('3.3M');
    expect(formatChips(2_500_000_000)).toBe('2.5B');
  });

  it('never shows a thousand of a unit', () => {
    expect(formatChips(999_999)).toBe('1M');
    expect(formatChips(999_499)).toBe('999K');
    expect(formatChips(999_999_999)).toBe('1B');
  });

  it('can be forced exact', () => {
    expect(formatChips(1_234_567, { compact: false })).toBe('1,234,567');
  });
});

describe('other formats', () => {
  it('formats big blinds and signed amounts', () => {
    expect(formatBB(250, 20)).toBe('12.5 BB');
    expect(formatBB(400, 20)).toBe('20 BB');
    expect(formatSigned(-1500)).toBe('−1,500');
    expect(formatSigned(300)).toBe('+300');
  });
});
