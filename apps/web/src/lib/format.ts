import { useCallback } from 'react';
import { usePrefs } from '../store/prefs';
import { useRoom } from '../store/room';

const whole = new Intl.NumberFormat('en-US');

/** 1,250 / 12.5K / 3.2M. Exact below 100,000 so stacks stay readable. */
export function formatChips(amount: number, opts: { compact?: boolean } = {}): string {
  const abs = Math.abs(amount);
  if (opts.compact === false || abs < 100_000) return whole.format(amount);
  if (abs < 1_000_000) return `${trim(amount / 1_000)}K`;
  if (abs < 1_000_000_000) return `${trim(amount / 1_000_000)}M`;
  return `${trim(amount / 1_000_000_000)}B`;
}

function trim(value: number): string {
  return value.toFixed(value >= 100 || value <= -100 ? 0 : 1).replace(/\.0$/, '');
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
