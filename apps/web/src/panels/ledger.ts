import type { LedgerRow, RoomSettings } from '@pwf/shared';
import { formatChips, formatMoney, formatSigned } from '../lib/format';

export interface Transfer {
  from: string;
  to: string;
  /** In cents (or the currency's smallest unit). */
  cents: number;
}

/**
 * A short list of payments that squares everyone's net: the biggest loser pays
 * the biggest winner until one of them is even, and so on. Produces at most
 * n − 1 transfers. Works in whole cents so rounding never leaves a remainder
 * hanging; any imbalance (nets that do not sum to zero) is returned separately.
 */
export function settleUp(rows: LedgerRow[], chipValue: number): { transfers: Transfer[]; imbalanceCents: number } {
  const balances = rows
    .map((r) => ({ name: r.name, cents: Math.round(r.net * chipValue * 100) }))
    .filter((b) => b.cents !== 0);
  const creditors = balances.filter((b) => b.cents > 0).sort((a, b) => b.cents - a.cents);
  const debtors = balances
    .filter((b) => b.cents < 0)
    .map((b) => ({ name: b.name, cents: -b.cents }))
    .sort((a, b) => b.cents - a.cents);

  const transfers: Transfer[] = [];
  let i = 0;
  let j = 0;
  while (i < debtors.length && j < creditors.length) {
    const debtor = debtors[i]!;
    const creditor = creditors[j]!;
    const cents = Math.min(debtor.cents, creditor.cents);
    if (cents > 0) transfers.push({ from: debtor.name, to: creditor.name, cents });
    debtor.cents -= cents;
    creditor.cents -= cents;
    if (debtor.cents === 0) i++;
    if (creditor.cents === 0) j++;
  }
  const left =
    creditors.slice(j).reduce((sum, c) => sum + c.cents, 0) - debtors.slice(i).reduce((sum, d) => sum + d.cents, 0);
  return { transfers, imbalanceCents: left };
}

export function ledgerTotals(rows: LedgerRow[]) {
  return rows.reduce(
    (t, r) => ({ buyIn: t.buyIn + r.buyIn, cashOut: t.cashOut + r.cashOut, stack: t.stack + r.stack, net: t.net + r.net }),
    { buyIn: 0, cashOut: 0, stack: 0, net: 0 },
  );
}

/** Rows sorted best result first. */
export function sortLedger(rows: LedgerRow[]): LedgerRow[] {
  return [...rows].sort((a, b) => b.net - a.net || a.name.localeCompare(b.name));
}

export function ledgerText(rows: LedgerRow[], settings: RoomSettings, code: string): string {
  const money = settings.chipValue > 0;
  const lines = [`Poker with Friends · room ${code} · ledger`, ''];
  for (const r of sortLedger(rows)) {
    const net = money
      ? `${formatSigned(r.net)} (${formatMoney(r.net * settings.chipValue, settings.currency)})`
      : formatSigned(r.net);
    lines.push(
      `${r.name}: in ${formatChips(r.buyIn, { compact: false })}, out ${formatChips(r.cashOut, { compact: false })}, stack ${formatChips(r.stack, { compact: false })}, net ${net}`,
    );
  }
  if (money) {
    const { transfers } = settleUp(rows, settings.chipValue);
    lines.push('', 'Settle up:');
    if (transfers.length === 0) lines.push('Everyone is even.');
    for (const t of transfers) lines.push(`${t.from} pays ${t.to} ${formatMoney(t.cents / 100, settings.currency)}`);
  }
  return lines.join('\n');
}

function csvCell(value: string | number): string {
  const s = String(value);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function ledgerCsv(rows: LedgerRow[], settings: RoomSettings): string {
  const money = settings.chipValue > 0;
  const header = ['Player', 'Buy-in', 'Cash-out', 'Stack', 'Net', 'Restocks'];
  if (money) header.push(`Net (${settings.currency})`);
  const lines = [header.map(csvCell).join(',')];
  for (const r of sortLedger(rows)) {
    const cells: (string | number)[] = [r.name, r.buyIn, r.cashOut, r.stack, r.net, r.rebuys];
    if (money) cells.push((r.net * settings.chipValue).toFixed(2));
    lines.push(cells.map(csvCell).join(','));
  }
  return `${lines.join('\n')}\n`;
}
