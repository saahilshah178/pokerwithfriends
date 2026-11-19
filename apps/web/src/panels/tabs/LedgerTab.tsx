import clsx from 'clsx';
import { ArrowRight, Copy, Download, HandCoins, Wallet } from 'lucide-react';
import { useMemo } from 'react';
import { formatChips, formatMoney, formatSigned } from '../../lib/format';
import { useRoom } from '../../store/room';
import { ledgerCsv, ledgerText, ledgerTotals, settleUp, sortLedger } from '../ledger';
import { EmptyState, SectionTitle, copyText, downloadText } from '../ui';

function netClass(n: number): string {
  return n > 0 ? 'text-accent' : n < 0 ? 'text-danger' : 'text-muted';
}

export function LedgerTab() {
  const view = useRoom((s) => s.view);
  const rows = useMemo(() => sortLedger(view?.ledger ?? []), [view?.ledger]);
  if (!view) return null;
  const { settings } = view;
  const money = settings.chipValue > 0;
  const totals = ledgerTotals(rows);
  const anyCashOut = rows.some((r) => r.cashOut > 0);
  const toMoney = (chips: number) => formatMoney(chips * settings.chipValue, settings.currency);

  if (rows.length === 0) {
    return <EmptyState icon={Wallet} title="No buy-ins yet" body="The ledger fills in once players sit down." />;
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto">
        <table className="w-full table-fixed border-collapse text-[12.5px]">
          <colgroup>
            <col />
            <col className="w-[62px]" />
            {anyCashOut && <col className="w-[54px]" />}
            <col className="w-[62px]" />
            <col className={money ? 'w-[74px]' : 'w-[64px]'} />
          </colgroup>
          <thead className="sticky top-0 z-10 bg-surface">
            <tr className="border-b border-line text-[10.5px] uppercase tracking-wider text-faint">
              <th className="py-2 pl-3 text-left font-semibold">Player</th>
              <th className="py-2 text-right font-semibold" title="All chips received: first buy-in, restocks and chips added by the host">
                Buy-in
              </th>
              {anyCashOut && (
                <th className="py-2 text-right font-semibold" title="Chips taken off the table">
                  Out
                </th>
              )}
              <th className="py-2 text-right font-semibold" title="Chips held now">
                Stack
              </th>
              <th className="py-2 pr-3 text-right font-semibold">Net</th>
            </tr>
          </thead>
          <tbody className="tabular-nums">
            {rows.map((r) => (
              <tr key={r.playerId} className="border-b border-line/50">
                <td className="py-2 pl-3">
                  <span className="block truncate font-medium text-ink" title={r.name}>
                    {r.name}
                  </span>
                  {r.rebuys > 0 && (
                    <span className="block text-[10.5px] text-faint">
                      {r.rebuys} restock{r.rebuys === 1 ? '' : 's'}
                    </span>
                  )}
                </td>
                <td className="py-2 text-right text-muted">{formatChips(r.buyIn)}</td>
                {anyCashOut && <td className="py-2 text-right text-muted">{r.cashOut ? formatChips(r.cashOut) : '–'}</td>}
                <td className="py-2 text-right text-ink">{formatChips(r.stack)}</td>
                <td className={clsx('py-2 pr-3 text-right font-semibold', netClass(r.net))}>
                  {formatSigned(r.net)}
                  {money && <span className="block text-[10.5px] font-medium opacity-80">{toMoney(r.net)}</span>}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot className="tabular-nums">
            <tr className="border-t-2 border-line text-ink">
              <td className="py-2 pl-3 text-xs font-semibold uppercase tracking-wider text-muted">Total</td>
              <td className="py-2 text-right font-semibold">{formatChips(totals.buyIn)}</td>
              {anyCashOut && <td className="py-2 text-right font-semibold">{formatChips(totals.cashOut)}</td>}
              <td className="py-2 text-right font-semibold">{formatChips(totals.stack)}</td>
              <td className={clsx('py-2 pr-3 text-right font-semibold', totals.net !== 0 ? 'text-warn' : 'text-muted')}>
                {formatSigned(totals.net)}
              </td>
            </tr>
          </tfoot>
        </table>

        {money ? (
          <SettleUp />
        ) : (
          <p className="mx-3 mt-4 rounded-lg bg-surface-2/60 px-3 py-2.5 text-xs text-muted">
            Play money. The host can set a chip value in the game settings to see real amounts and who owes whom.
          </p>
        )}
        <div className="h-4" />
      </div>
      <div className="flex gap-2 border-t border-line p-2.5">
        <button type="button" className="btn btn-secondary flex-1" onClick={() => void copyText(ledgerText(rows, settings, view.code), 'Ledger copied')}>
          <Copy size={15} /> Copy
        </button>
        <button
          type="button"
          className="btn btn-secondary flex-1"
          onClick={() => downloadText(`poker-${view.code}-ledger.csv`, ledgerCsv(rows, settings), 'text/csv')}
        >
          <Download size={15} /> CSV
        </button>
      </div>
    </div>
  );
}

function SettleUp() {
  const view = useRoom((s) => s.view);
  if (!view) return null;
  const { chipValue, currency } = view.settings;
  const { transfers, imbalanceCents } = settleUp(view.ledger, chipValue);
  return (
    <section className="mx-3 mt-5">
      <SectionTitle>
        <span className="inline-flex items-center gap-1.5">
          <HandCoins size={13} /> Settle up
        </span>
      </SectionTitle>
      <p className="mb-2 text-xs text-muted">
        1 chip = {currency}
        {chipValue.toLocaleString('en-US', { maximumFractionDigits: 6 })}. The fewest payments that square everyone:
      </p>
      {transfers.length === 0 ? (
        <p className="rounded-lg bg-surface-2/60 px-3 py-2.5 text-xs text-muted">Everyone is even. Nobody owes anything.</p>
      ) : (
        <ul className="space-y-1.5">
          {transfers.map((t, i) => (
            <li key={i} className="flex items-center gap-2 rounded-lg border border-line bg-surface-2/60 px-3 py-2 text-sm">
              <span className="min-w-0 flex-1 truncate font-medium text-danger" title={t.from}>
                {t.from}
              </span>
              <ArrowRight size={14} className="shrink-0 text-faint" />
              <span className="min-w-0 flex-1 truncate font-medium text-accent" title={t.to}>
                {t.to}
              </span>
              <span className="chips shrink-0 text-ink">{formatMoney(t.cents / 100, currency)}</span>
            </li>
          ))}
        </ul>
      )}
      {imbalanceCents !== 0 && (
        <p className="mt-2 text-xs text-warn">
          Nets are off by {formatMoney(Math.abs(imbalanceCents) / 100, currency)} (chips still in play), so this is approximate.
        </p>
      )}
    </section>
  );
}
