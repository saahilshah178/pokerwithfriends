import type { HandRecord, PotResult, VariantRules } from '@pwf/shared';
import clsx from 'clsx';
import { ChevronDown, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, Loader2, Pause, Play, Rabbit, Trophy } from 'lucide-react';
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Modal } from '../components/Modal';
import { PlayingCard } from '../components/PlayingCard';
import { VariantRulesCard } from '../components/VariantRules';
import { formatChips, formatSigned } from '../lib/format';
import { usePrefs } from '../store/prefs';
import { useRoom } from '../store/room';
import { useUI } from '../store/ui';
import './panels.css';
import { buildFrames, describeAction, potName, recordRules, streetCards, streetLabel, wentAllIn } from './replay';
import type { ReplayFrame, ReplaySeat, ReplayStreet } from './replay';
import { sendQuietly, timeOfDay } from './ui';

/** Step-through replay of useUI().replayHand. Rendered by RoomPage while useUI().modal === 'replay'. */
export function HandReplayModal() {
  const n = useUI((s) => s.replayHand);
  const closeModal = useUI((s) => s.closeModal);
  const record = useRoom((s) => (n !== null ? s.handRecords[n] : undefined));
  const status = useRoom((s) => s.status);
  const historyOn = useRoom((s) => s.view?.settings.handHistory ?? true);
  const [timedOut, setTimedOut] = useState(false);

  // The host turned hand history off: close the replay.
  useEffect(() => {
    if (!historyOn) closeModal();
  }, [historyOn, closeModal]);

  useEffect(() => {
    if (n === null || record || !historyOn) return;
    setTimedOut(false);
    sendQuietly({ type: 'getHand', n });
    const id = window.setTimeout(() => setTimedOut(true), 8000);
    return () => window.clearTimeout(id);
  }, [n, record, status, historyOn]);

  if (!historyOn) return null;

  const game = record ? recordRules(record) : null;
  return (
    <Modal
      title={n === null ? 'Hand replay' : game && game.id !== 'holdem' ? `Hand #${n} · ${game.name}` : `Hand #${n}`}
      onClose={closeModal}
      size="xl"
    >
      {record ? (
        <Replay key={record.n} record={record} />
      ) : (
        <div className="flex flex-col items-center justify-center gap-3 py-16 text-sm text-muted">
          {timedOut || status !== 'open' ? (
            <>
              <p>{status !== 'open' ? 'Not connected to the table.' : 'This hand could not be loaded.'}</p>
              {status === 'open' && n !== null && (
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => {
                    setTimedOut(false);
                    sendQuietly({ type: 'getHand', n });
                  }}
                >
                  Try again
                </button>
              )}
            </>
          ) : (
            <>
              <Loader2 size={20} className="animate-spin" /> Loading hand…
            </>
          )}
        </div>
      )}
    </Modal>
  );
}

function Replay({ record }: { record: HandRecord }) {
  const frames = useMemo(() => buildFrames(record), [record]);
  const last = frames.length - 1;
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const frame = frames[index] ?? frames[last]!;
  const listRef = useRef<HTMLOListElement | null>(null);

  useEffect(() => {
    if (!playing) return;
    if (index >= last) {
      setPlaying(false);
      return;
    }
    const id = window.setTimeout(() => setIndex((i) => Math.min(last, i + 1)), 850);
    return () => window.clearTimeout(id);
  }, [playing, index, last]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === 'ArrowRight') setIndex((i) => Math.min(last, i + 1));
      else if (e.key === 'ArrowLeft') setIndex((i) => Math.max(0, i - 1));
      else if (e.key === ' ') {
        e.preventDefault();
        togglePlay();
      } else return;
      e.stopPropagation();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  useEffect(() => {
    listRef.current?.querySelector('[data-current="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [index]);

  const togglePlay = () => {
    if (playing) setPlaying(false);
    else {
      if (index >= last) setIndex(0);
      setPlaying(true);
    }
  };
  const go = (i: number) => {
    setPlaying(false);
    setIndex(Math.max(0, Math.min(last, i)));
  };

  const acting = frame.actionIndex !== null ? record.actions[frame.actionIndex]?.seat : undefined;
  const rules = recordRules(record);
  // Two boards are a run twice unless the game deals two boards anyway.
  const twice = record.boards.length > 1 && rules.boards === 1;

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_260px]">
      <div className="min-w-0">
        <div className="mb-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
          <span>
            Blinds {formatChips(record.sb)}/{formatChips(record.bb)}
            {record.ante > 0 && `, ante ${formatChips(record.ante)}`} · Level {record.level} · {timeOfDay(record.startedAt)}
          </span>
          {twice && <span className="pill py-0 text-[10.5px] text-gold">Run twice</span>}
          {rules.id !== 'holdem' && <GameRules rules={rules} />}
        </div>

        <Board record={record} frame={frame} />

        <ul className="mt-3 divide-y divide-line/60 overflow-hidden rounded-xl border border-line">
          {frame.seats.map((s) => (
            <SeatRow key={s.seat} s={s} record={record} rules={rules} frame={frame} acting={acting === s.seat} />
          ))}
        </ul>

        <Controls
          index={index}
          last={last}
          playing={playing}
          label={frame.final ? 'Result' : streetLabel(frame.street)}
          onGo={go}
          onToggle={togglePlay}
        />

        {frame.final && <Results record={record} />}
      </div>

      <div className="min-w-0">
        <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-faint">Actions</h3>
        <ol ref={listRef} className="max-h-64 overflow-y-auto rounded-xl border border-line bg-bg/40 py-1 text-[13px] lg:max-h-[min(60dvh,560px)]">
          <ActionItem current={index === 0} onClick={() => go(0)}>
            <span className="text-muted">Cards dealt</span>
          </ActionItem>
          {record.actions.map((a, i) => {
            const prev = record.actions[i - 1];
            const name = record.players.find((p) => p.seat === a.seat)?.name ?? `Seat ${a.seat + 1}`;
            const header = !prev || prev.street !== a.street;
            return (
              <Fragment key={i}>
                {header && <StreetHeader record={record} street={a.street} />}
                <ActionItem current={index === i + 1} onClick={() => go(i + 1)}>
                  <span className="min-w-0 leading-snug">
                    <span className="font-medium text-ink">{name}</span>{' '}
                    <span className={clsx(a.type === 'fold' ? 'text-faint' : 'text-muted', wentAllIn(a) && 'text-warn')}>
                      {describeAction(a, formatChips, rules)}
                    </span>
                  </span>
                </ActionItem>
              </Fragment>
            );
          })}
          <ActionItem current={index === last} onClick={() => go(last)}>
            <span className="flex items-center gap-1.5 font-medium text-gold">
              <Trophy size={13} /> Results
            </span>
          </ActionItem>
        </ol>
      </div>
    </div>
  );
}

/** A short "How X is played" toggle with the rules of the hand's game. */
function GameRules({ rules }: { rules: VariantRules }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className="pill py-0 text-[10.5px] text-ink hover:bg-surface-3"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {rules.name}
        <ChevronDown size={12} className={clsx('transition-transform', open && 'rotate-180')} />
      </button>
      {open && <VariantRulesCard id={rules.id} className="w-full rounded-lg border border-line bg-bg/40 p-3" />}
    </>
  );
}

function StreetHeader({ record, street }: { record: HandRecord; street: ReplayStreet }) {
  const boards = streetCards(record.boards, street);
  return (
    <li className="mt-1 flex items-center gap-2 border-t border-line/60 px-3 pb-1 pt-2 text-[10.5px] font-semibold uppercase tracking-wider text-faint first:mt-0 first:border-t-0">
      {streetLabel(street)}
      {boards.map((cards, b) => (
        <span key={b} className={clsx('flex gap-0.5 normal-case tracking-normal', b > 0 && 'border-l border-line pl-1.5')}>
          {cards.map((c) => (
            <PlayingCard key={c} card={c} size="xs" className="!h-[24px] !w-[17px]" />
          ))}
        </span>
      ))}
    </li>
  );
}

function ActionItem({ current, onClick, children }: { current: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <li data-current={current}>
      <button
        type="button"
        onClick={onClick}
        className={clsx(
          'flex w-full items-center gap-2 px-3 py-1 text-left transition',
          current ? 'bg-accent/15 shadow-[inset_2px_0_0_var(--color-accent)]' : 'hover:bg-surface-2',
        )}
      >
        {children}
      </button>
    </li>
  );
}

function Board({ record, frame }: { record: HandRecord; frame: ReplayFrame }) {
  const felt = usePrefs((p) => p.felt);
  const bets = frame.seats.reduce((sum, s) => sum + s.bet, 0);
  const twice = frame.boards.length > 1;
  const full = record.boards[0]?.length ?? 0;
  // Five places, more once a Red River hand deals extra cards.
  const slots = Math.max(5, ...record.boards.map((b) => b.length));
  const winning = (board: number) =>
    new Set(record.results.filter((r) => r.board === board).flatMap((r) => r.winningCards));
  return (
    <div data-felt={felt} className="pwf-felt-swatch rounded-2xl px-3 py-4 sm:px-5">
      <div className="flex flex-col items-center gap-2">
        {frame.boards.map((board, b) => {
          const win = frame.final ? winning(b) : null;
          return (
            <div key={b} className="flex items-center gap-1.5">
              {twice && <span className="w-4 text-center text-[10px] font-bold text-white/60">{b + 1}</span>}
              {Array.from({ length: slots }, (_, i) => {
                const card = board[i];
                if (card) {
                  return (
                    <PlayingCard
                      key={i}
                      card={card}
                      size="sm"
                      highlight={win !== null && win.has(card)}
                      dimmed={win !== null && win.size > 0 && !win.has(card)}
                    />
                  );
                }
                const rabbit = frame.final && b === 0 && record.rabbit ? record.rabbit[i - full] : undefined;
                if (rabbit) {
                  return (
                    <div key={i} className="relative" title="Rabbit hunt: would have come">
                      <PlayingCard card={rabbit} size="sm" dimmed />
                      <Rabbit size={12} className="absolute -right-1 -top-1 rounded-full bg-surface p-0.5 text-muted" />
                    </div>
                  );
                }
                return <div key={i} className="h-[48px] w-[34px] rounded-[4px] border border-dashed border-white/15" />;
              })}
            </div>
          );
        })}
        <div className="mt-1 rounded-full bg-black/35 px-3 py-0.5 text-xs font-semibold tabular-nums text-white">
          {frame.final ? 'Total pot' : 'Pot'} {formatChips(frame.pot)}
          {bets > 0 && <span className="font-normal text-white/70"> + {formatChips(bets)} in bets</span>}
        </div>
      </div>
    </div>
  );
}

function SeatRow({
  s,
  record,
  rules,
  frame,
  acting,
}: {
  s: ReplaySeat;
  record: HandRecord;
  rules: VariantRules;
  frame: ReplayFrame;
  acting: boolean;
}) {
  const marker =
    s.seat === record.buttonSeat ? 'D' : s.seat === record.sbSeat ? 'SB' : s.seat === record.bbSeat ? 'BB' : null;
  const won = frame.final
    ? record.results.reduce((sum, r) => sum + r.winners.filter((w) => w.seat === s.seat).reduce((a, w) => a + w.amount, 0), 0)
    : 0;
  const net = s.stack - s.startStack;
  const myId = useRoom((st) => st.view?.you.playerId);
  return (
    <li
      className={clsx(
        'flex items-center gap-2.5 px-3 py-2 transition-colors',
        acting && 'bg-accent/10',
        s.folded && 'opacity-55',
      )}
    >
      <span
        className={clsx(
          'flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[9.5px] font-bold',
          marker === 'D' ? 'bg-ink text-bg' : marker ? 'bg-surface-3 text-muted' : 'text-faint',
        )}
        title={marker === 'D' ? 'Dealer button' : marker === 'SB' ? 'Small blind' : marker === 'BB' ? 'Big blind' : `Seat ${s.seat + 1}`}
      >
        {marker ?? s.seat + 1}
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold">
          {s.name}
          {s.playerId === myId && <span className="ml-1 text-[11px] font-normal text-faint">(you)</span>}
        </p>
        <p className="h-4 truncate text-[11px] text-muted">
          {frame.final ? (
            won > 0 ? (
              <span className="font-semibold text-gold">Won {formatChips(won)}</span>
            ) : s.folded ? (
              'Folded'
            ) : (
              ''
            )
          ) : s.folded ? (
            'Folded'
          ) : s.last ? (
            <span className={clsx(wentAllIn(s.last) && 'text-warn', acting && 'text-ink')}>{describeAction(s.last, formatChips, rules)}</span>
          ) : s.allIn ? (
            <span className="text-warn">All-in</span>
          ) : null}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-0.5">
        {s.cards || !(s.folded || s.mucked || frame.final) ? (
          // Cards that were never shown stay face down until the player folds or mucks them.
          (s.cards ?? Array<null>(s.held).fill(null)).map((c, i) => <PlayingCard key={i} card={c} size="xs" dimmed={s.folded} />)
        ) : (
          <span className="text-[11px] italic text-faint">mucked</span>
        )}
        {s.discarded.length > 0 && (
          <span
            className="ml-1 flex gap-px border-l border-line pl-1.5 opacity-60"
            title={rules.redraw ? 'Traded in' : 'Thrown away'}
            aria-label={`${rules.redraw ? 'Traded in' : 'Thrown away'}: ${s.discarded.join(' ')}`}
          >
            {s.discarded.map((c) => (
              <PlayingCard key={c} card={c} size="xs" dimmed className="!h-[24px] !w-[17px]" />
            ))}
          </span>
        )}
      </div>
      <div className="w-[76px] shrink-0 text-right">
        {s.bet > 0 && !frame.final ? (
          <span className="block text-xs font-semibold tabular-nums text-gold">{formatChips(s.bet)}</span>
        ) : frame.final && net !== 0 ? (
          <span className={clsx('block text-xs font-semibold tabular-nums', net > 0 ? 'text-accent' : 'text-danger')}>
            {formatSigned(net)}
          </span>
        ) : (
          <span className="block h-4" />
        )}
        <span className="chips block text-[13px] text-ink">{formatChips(s.stack)}</span>
      </div>
    </li>
  );
}

function Controls({
  index,
  last,
  playing,
  label,
  onGo,
  onToggle,
}: {
  index: number;
  last: number;
  playing: boolean;
  label: string;
  onGo: (i: number) => void;
  onToggle: () => void;
}) {
  return (
    <div className="mt-3 flex items-center gap-1">
      <button type="button" className="btn-icon" onClick={() => onGo(0)} disabled={index === 0} aria-label="Back to start">
        <ChevronsLeft size={18} />
      </button>
      <button type="button" className="btn-icon" onClick={() => onGo(index - 1)} disabled={index === 0} aria-label="Previous action">
        <ChevronLeft size={18} />
      </button>
      <button type="button" className="btn btn-primary h-9 w-11 p-0" onClick={onToggle} aria-label={playing ? 'Pause' : 'Play'}>
        {playing ? <Pause size={16} /> : <Play size={16} />}
      </button>
      <button type="button" className="btn-icon" onClick={() => onGo(index + 1)} disabled={index === last} aria-label="Next action">
        <ChevronRight size={18} />
      </button>
      <button type="button" className="btn-icon" onClick={() => onGo(last)} disabled={index === last} aria-label="Jump to end">
        <ChevronsRight size={18} />
      </button>
      <div className="ml-2 min-w-0 flex-1">
        <div className="flex justify-between text-[11px] text-muted">
          <span className="font-medium text-ink">{label}</span>
          <span className="tabular-nums">
            {index} / {last}
          </span>
        </div>
        <div className="mt-1 h-1 overflow-hidden rounded-full bg-surface-3">
          <div className="h-full rounded-full bg-accent transition-[width]" style={{ width: `${(index / Math.max(1, last)) * 100}%` }} />
        </div>
      </div>
    </div>
  );
}

function Results({ record }: { record: HandRecord }) {
  const nameAt = (seat: number) => record.players.find((p) => p.seat === seat)?.name ?? `Seat ${seat + 1}`;
  const potCount = new Set(record.results.map((r) => r.potIndex)).size;
  const twice = record.boards.length > 1;
  const byBoard = twice ? [0, 1].map((b) => record.results.filter((r) => r.board === b)) : [record.results];
  return (
    <section className="mt-4 rounded-xl border border-gold/30 bg-gold/[0.06] p-3">
      <h3 className="mb-2 flex items-center gap-1.5 text-sm font-semibold text-gold">
        <Trophy size={15} /> Result
      </h3>
      <div className="space-y-3">
        {byBoard.map((results, b) => (
          <div key={b}>
            {twice && <p className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-faint">Board {b + 1}</p>}
            <ul className="space-y-2">
              {results.map((r, i) => (
                <ResultLine key={i} r={r} potLabel={potName(r.potIndex, potCount)} nameAt={nameAt} />
              ))}
            </ul>
          </div>
        ))}
      </div>
      {record.rabbit && record.rabbit.length > 0 && (
        <div className="mt-3 flex items-center gap-2 border-t border-gold/20 pt-2.5 text-xs text-muted">
          <Rabbit size={14} className="shrink-0" /> Rabbit hunt:
          <span className="flex gap-0.5">
            {record.rabbit.map((c) => (
              <PlayingCard key={c} card={c} size="xs" />
            ))}
          </span>
        </div>
      )}
    </section>
  );
}

function ResultLine({ r, potLabel, nameAt }: { r: PotResult; potLabel: string; nameAt: (seat: number) => string }) {
  const winners = r.winners.map((w) => nameAt(w.seat));
  return (
    <li className="text-sm">
      <div className="flex items-baseline justify-between gap-2">
        <p className="min-w-0">
          <span className="font-semibold text-ink">{winners.join(' and ') || 'Nobody'}</span>{' '}
          <span className="text-muted">
            {r.winners.length > 1 ? 'split' : 'wins'} {potLabel.toLowerCase()}
          </span>
        </p>
        <span className="chips shrink-0 text-gold">{formatChips(r.amount)}</span>
      </div>
      {r.winners.length > 1 && (
        <p className="text-xs text-muted">{r.winners.map((w) => `${nameAt(w.seat)} ${formatChips(w.amount)}`).join(' · ')}</p>
      )}
      <p className="text-xs text-muted">{r.handDesc ? `with ${r.handDesc}` : 'Everyone else folded'}</p>
    </li>
  );
}
