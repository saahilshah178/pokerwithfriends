import type { PlayerStats } from '@pwf/shared';
import clsx from 'clsx';
import { ChartColumn } from 'lucide-react';
import { formatChips } from '../../lib/format';
import { useRoom } from '../../store/room';
import { EmptyState } from '../ui';

function pct(part: number, whole: number): string {
  if (whole <= 0) return '–';
  return `${Math.round((part / whole) * 100)}%`;
}

function aggression(s: PlayerStats): string {
  const aggressive = s.bets + s.raises;
  if (s.calls <= 0) return aggressive > 0 ? '∞' : '–';
  return (aggressive / s.calls).toFixed(1);
}

interface Column {
  key: string;
  label: string;
  help: string;
  value: (s: PlayerStats) => string;
}

const COLUMNS: Column[] = [
  { key: 'hands', label: 'Hands', help: 'Hands dealt in.', value: (s) => String(s.hands) },
  {
    key: 'vpip',
    label: 'VPIP',
    help: 'Voluntarily put chips in preflop: % of hands where they called or raised (blinds alone do not count).',
    value: (s) => pct(s.vpip, s.hands),
  },
  { key: 'pfr', label: 'PFR', help: 'Preflop raise: % of hands where they raised before the flop.', value: (s) => pct(s.pfr, s.hands) },
  {
    key: 'af',
    label: 'AF',
    help: 'Aggression factor: (bets + raises) ÷ calls. Above 2 is aggressive, below 1 is passive.',
    value: aggression,
  },
  {
    key: 'wtsd',
    label: 'WTSD',
    help: 'Went to showdown: % of hands that reached showdown, out of hands where they saw the flop.',
    value: (s) => pct(s.wentToShowdown, s.sawFlop),
  },
  {
    key: 'wsd',
    label: 'W$SD',
    help: 'Won at showdown: % of showdowns where they won at least part of a pot.',
    value: (s) => pct(s.wonAtShowdown, s.wentToShowdown),
  },
  { key: 'won', label: 'Won', help: 'Hands won, with or without a showdown.', value: (s) => String(s.handsWon) },
  { key: 'big', label: 'Best pot', help: 'Largest pot won.', value: (s) => (s.biggestPot > 0 ? formatChips(s.biggestPot) : '–') },
];

export function StatsTab() {
  const view = useRoom((s) => s.view);
  if (!view) return null;
  const nameOf = (id: string) =>
    view.players.find((p) => p.id === id)?.name ?? view.ledger.find((r) => r.playerId === id)?.name ?? 'Former player';
  const rows = Object.entries(view.stats)
    .filter(([, s]) => s.hands > 0)
    .sort(([, a], [, b]) => b.hands - a.hands || b.handsWon - a.handsWon);

  if (rows.length === 0) {
    return <EmptyState icon={ChartColumn} title="No stats yet" body="Stats appear once the first hand has been played." />;
  }

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[440px] border-collapse text-[12px] tabular-nums">
          <thead>
            <tr className="border-b border-line text-[10px] uppercase tracking-wider text-faint">
              <th className="sticky left-0 z-10 bg-surface py-2 pl-3 pr-2 text-left font-semibold">Player</th>
              {COLUMNS.map((c) => (
                <th key={c.key} title={c.help} className="cursor-help whitespace-nowrap px-1.5 py-2 text-right font-semibold last:pr-3">
                  {c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map(([id, s]) => (
              <tr key={id} className={clsx('border-b border-line/50', id === view.you.playerId && 'bg-surface-2')}>
                <td className={clsx('sticky left-0 z-10 max-w-[96px] py-2 pl-3 pr-2', id === view.you.playerId ? 'bg-surface-2' : 'bg-surface')}>
                  <span className="block truncate font-medium text-ink" title={nameOf(id)}>
                    {nameOf(id)}
                  </span>
                </td>
                {COLUMNS.map((c) => (
                  <td key={c.key} className="whitespace-nowrap px-1.5 py-2 text-right text-ink/90 last:pr-3">
                    {c.value(s)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <dl className="mx-3 mt-4 space-y-1.5 rounded-lg bg-surface-2/50 p-3 text-[11.5px] leading-snug">
        {COLUMNS.slice(1, 6).map((c) => (
          <div key={c.key} className="flex gap-2">
            <dt className="w-10 shrink-0 font-semibold text-ink">{c.label}</dt>
            <dd className="text-muted">{c.help}</dd>
          </div>
        ))}
        <p className="pt-1 text-faint">Percentages are of the player's own hands. A dash means not enough data yet.</p>
      </dl>
      <div className="h-4" />
    </div>
  );
}
