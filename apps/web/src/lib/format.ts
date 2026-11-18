import { useCallback } from 'react';
import { usePrefs } from '../store/prefs';
import { useRoom } from '../store/room';

const whole = new Intl.NumberFormat('en-US');

/** 1,250 / 12.5K / 3.2M. Exact below 100,000 so stacks stay readable. */
export function formatChips(amount: number, opts: { compact?: boolean } = {}): string {
  if (opts.compact === false || Math.abs(amount) < 100_000) return whole.format(amount);
  const units: [number, string][] = [
    [1_000, 'K'],
    [1_000_000, 'M'],
    [1_000_000_000, 'B'],
  ];
  for (const [size, suffix] of units) {
    const value = amount / size;
    const text = value.toFixed(Math.abs(value) >= 99.95 ? 0 : 1).replace(/\.0$/, '');
    // 999,999 would round to "1000K": move up a unit instead.
    if (Math.abs(Number(text)) < 1000 || suffix === 'B') return `${text}${suffix}`;
  }
  return whole.format(amount);
}

export function formatBB(amount: number, bigBlind: number): string {
  if (bigBlind <= 0) return formatChips(amount);
  const bb = amount / bigBlind;
  return `${bb.toFixed(bb >= 100 || Number.isInteger(bb) ? 0 : 1)} BB`;
}

export function formatSigned(amount: number): string {
  return `${amount > 0 ? '+' : amount < 0 ? '−' : ''}${formatChips(Math.abs(amount))}`;
}

export function formatMoney(amount: number, currency: string): string {
  const sign = amount < 0 ? '−' : '';
  return `${sign}${currency}${Math.abs(amount).toFixed(2)}`;
}

/**
 * Formatter for chip amounts on the table. Honours the "show amounts in big
 * blinds" preference using the blinds of the current level.
 */
export function useChipFormat(): (amount: number) => string {
  const showBB = usePrefs((p) => p.showBB);
  const bigBlind = useRoom((s) => s.view?.hand?.bb ?? s.view?.blinds.bb ?? 0);
  return useCallback(
    (amount: number) => (showBB && bigBlind > 0 ? formatBB(amount, bigBlind) : formatChips(amount)),
    [showBB, bigBlind],
  );
}
