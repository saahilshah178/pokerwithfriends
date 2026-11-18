import type { LogEntry } from '@pwf/shared';
import clsx from 'clsx';
import { ArrowDown, Download, Loader2, ScrollText } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { send } from '../../lib/connection';
import { useRoom } from '../../store/room';
import { CardText } from '../CardText';
import { EmptyState, downloadText, timeOfDay } from '../ui';
import { useStickToBottom } from '../useStickToBottom';

interface Group {
  hand: number | null;
  entries: LogEntry[];
}

/** Consecutive entries of the same hand form one group; entries between hands form their own. */
function groupByHand(log: LogEntry[]): Group[] {
  const groups: Group[] = [];
  for (const entry of log) {
    const last = groups[groups.length - 1];
    if (last && last.hand === entry.hand) last.entries.push(entry);
    else groups.push({ hand: entry.hand, entries: [entry] });
  }
  return groups;
}

const KIND_CLASS: Record<LogEntry['kind'], string> = {
  hand: 'font-semibold text-ink',
  action: 'text-ink/90',
  street: 'font-medium text-info',
  show: 'text-ink',
  win: 'font-semibold text-gold',
  blinds: 'font-medium text-warn',
  host: 'text-info/90',
  system: 'italic text-faint',
};

export function LogTab() {
  const log = useRoom((s) => s.log);
  const code = useRoom((s) => s.view?.code ?? s.code ?? 'room');
  const groups = useMemo(() => groupByHand(log), [log]);
  const lastId = log[log.length - 1]?.id ?? 0;
  const { ref, onScroll, pinned, unseen, scrollToBottom } = useStickToBottom<HTMLDivElement>(lastId);
  const [waiting, setWaiting] = useState(false);
  const fullLog = useRoom((s) => s.fullLog);

  useEffect(() => {
    if (!waiting || !fullLog) return;
    setWaiting(false);
    downloadText(`poker-${code}-log.txt`, formatLog(fullLog, code));
  }, [waiting, fullLog, code]);

  useEffect(() => {
    if (!waiting) return;
    const id = window.setTimeout(() => {
      setWaiting(false);
      useRoom.getState().toast('The full log did not arrive. Try again.', 'error');
    }, 10_000);
    return () => window.clearTimeout(id);
  }, [waiting]);

  const requestFullLog = () => {
    // Drop any older copy so the download is always current.
    useRoom.setState({ fullLog: null });
    if (send({ type: 'getLog' })) setWaiting(true);
  };

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div ref={ref} onScroll={onScroll} className="min-h-0 flex-1 overflow-y-auto pb-2">
        {log.length === 0 ? (
          <EmptyState icon={ScrollText} title="Nothing logged yet" body="Every action at the table shows up here." />
        ) : (
          groups.map((group) => (
            <section key={group.entries[0]?.id}>
              {group.hand !== null && (
                <h4 className="sticky top-0 z-10 flex items-center justify-between border-y border-line bg-surface-2/95 px-3 py-1 text-[11px] font-semibold uppercase tracking-wider text-muted backdrop-blur">
                  <span>Hand #{group.hand}</span>
                  <time className="font-normal normal-case tracking-normal text-faint">
                    {timeOfDay(group.entries[0]?.t ?? 0)}
                  </time>
                </h4>
              )}
              <ol className={clsx('px-3 py-1.5', group.hand !== null && 'border-l-2 border-line/0')}>
                {group.entries.map((entry) => (
                  <li
                    key={entry.id}
                    title={timeOfDay(entry.t, true)}
                    className={clsx(
                      'py-[3px] text-[12.5px] leading-snug',
                      KIND_CLASS[entry.kind],
                      entry.kind === 'win' && 'my-0.5 rounded bg-gold/10 px-2 py-1',
                      entry.kind === 'blinds' && 'my-0.5 rounded bg-warn/10 px-2 py-1',
                      entry.kind === 'street' && 'mt-1',
                    )}
                  >
                    <CardText text={entry.text} />
                  </li>
                ))}
              </ol>
            </section>
          ))
        )}
      </div>
      {!pinned && unseen > 0 && (
        <button
          type="button"
          onClick={() => scrollToBottom(true)}
          className="btn btn-secondary btn-sm absolute bottom-16 left-1/2 -translate-x-1/2 shadow-pop"
        >
          <ArrowDown size={13} /> Latest
        </button>
      )}
      <div className="border-t border-line p-2.5">
        <button type="button" className="btn btn-secondary w-full" onClick={requestFullLog} disabled={waiting}>
          {waiting ? <Loader2 size={15} className="animate-spin" /> : <Download size={15} />}
          {waiting ? 'Preparing log…' : 'Download full log'}
        </button>
      </div>
    </div>
  );
}

function formatLog(entries: LogEntry[], code: string): string {
  const lines = [`Poker with Friends · room ${code} · exported ${new Date().toLocaleString()}`, ''];
  let hand: number | null | undefined;
  for (const entry of entries) {
    if (entry.hand !== hand && entry.hand !== null) lines.push('');
    hand = entry.hand;
    const stamp = new Date(entry.t).toLocaleTimeString([], { hour12: false });
    lines.push(`[${stamp}]${entry.hand !== null ? ` #${entry.hand}` : ''} ${entry.text}`);
  }
  return `${lines.join('\n')}\n`;
}
