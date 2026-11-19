import type { RoomView } from '@pwf/shared';
import clsx from 'clsx';
import { Check, Copy, Pause, Play, RotateCcw, Trophy, Users } from 'lucide-react';
import { motion } from 'motion/react';
import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { roomLink } from '../lib/config';
import { formatChips, formatSigned } from '../lib/format';
import { useRoom } from '../store/room';
import type { TableLayout } from './layout';
import { tableSendHost } from './net';
import { playableCount, seatedCount, tableStatus } from './util';

export async function copyText(text: string, done: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    useRoom.getState().toast(done, 'success');
    return true;
  } catch {
    useRoom.getState().toast('Could not copy. Select the text and copy it yourself.', 'error');
    return false;
  }
}

export function CopyLinkButton({ code, compact, className }: { code: string; compact?: boolean; className?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className={clsx('btn btn-secondary', compact && 'btn-sm', className)}
      onClick={async () => {
        if (await copyText(roomLink(code), 'Invite link copied')) {
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1800);
        }
      }}
    >
      {copied ? <Check size={14} /> : <Copy size={14} />}
      {copied ? 'Copied' : 'Copy invite link'}
    </button>
  );
}

/** How long a finished hand's result stays uncovered before the waiting message appears. */
const RESULT_READ_MS = 6000;

/** Messages over the felt: lobby, paused, waiting for players, game over. */
export function Overlays({ view, layout }: { view: RoomView; layout: TableLayout }) {
  const status = tableStatus(view);

  // A hand that has just finished stays on the felt. Let people read the result
  // before the "waiting" message covers the board.
  const finishedHand = view.hand !== null && view.hand.stage === 'complete' ? view.hand.n : null;
  const holdBack = status === 'waiting' && finishedHand !== null;
  const [resultSeen, setResultSeen] = useState(false);
  useEffect(() => {
    setResultSeen(false);
    if (!holdBack) return;
    const id = window.setTimeout(() => setResultSeen(true), RESULT_READ_MS);
    return () => window.clearTimeout(id);
  }, [holdBack, finishedHand]);

  if (status === 'ended') return <GameOver view={view} />;

  const handInProgress = view.hand !== null && view.hand.stage !== 'complete';
  let card: ReactNode = null;
  if (status === 'lobby') card = <Lobby view={view} compact={layout.compact} />;
  else if (status === 'paused' && !handInProgress) card = <Paused view={view} compact={layout.compact} />;
  else if (status === 'waiting' && (!holdBack || resultSeen)) card = <Waiting view={view} compact={layout.compact} />;
  if (!card) return null;

  const width = Math.min(layout.compact ? 230 : 340, Math.max(layout.centerW, 190));
  return (
    <div
      className="pointer-events-none absolute z-20 flex items-center justify-center"
      style={{ left: layout.cx - width / 2, top: layout.boardY - 110, width, height: 220 }}
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.96 }}
        animate={{ opacity: 1, scale: 1 }}
        className={clsx(
          'pointer-events-auto w-full rounded-2xl border border-white/10 bg-black/80 text-center shadow-pop backdrop-blur-md',
          layout.compact ? 'px-3 py-3' : 'px-5 py-4',
        )}
      >
        {card}
      </motion.div>
    </div>
  );
}

function Lobby({ view, compact }: { view: RoomView; compact: boolean }) {
  const seated = seatedCount(view);
  const ready = playableCount(view) >= 2;
  if (view.you.isHost) {
    return (
      <div className="flex flex-col items-center gap-2.5">
        <div>
          <div className={clsx('font-semibold text-white', compact ? 'text-sm' : 'text-base')}>Ready when you are</div>
          <div className="mt-0.5 flex items-center justify-center gap-1 text-xs text-white/60">
            <Users size={12} /> {seated} seated{!ready && ' · need at least 2'}
          </div>
        </div>
        <button
          type="button"
          className={clsx('btn btn-primary w-full', !compact && 'btn-lg')}
          disabled={!ready}
          onClick={() => tableSendHost({ cmd: 'start' })}
        >
          <Play size={16} fill="currentColor" /> Start game
        </button>
        <CopyLinkButton code={view.code} compact className="w-full" />
      </div>
    );
  }
  const host = view.players.find((p) => p.id === view.hostId);
  return (
    <div className="flex flex-col items-center gap-1">
      <div className={clsx('font-semibold text-white', compact ? 'text-sm' : 'text-base')}>
        Waiting for {host?.name ?? 'the host'} to start
      </div>
      <div className="text-xs text-white/60">
        {view.you.seat === null
          ? view.you.seatRequested
            ? 'Your seat request is with the host'
            : 'Pick an empty seat to join the game'
          : `${seated} seated · you're in`}
      </div>
    </div>
  );
}

function Paused({ view, compact }: { view: RoomView; compact: boolean }) {
  return (
    <div className="flex flex-col items-center gap-2">
      <div className="flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-white">
        <Pause size={18} fill="currentColor" />
      </div>
      <div className={clsx('font-semibold text-white', compact ? 'text-sm' : 'text-base')}>Game paused</div>
      {view.you.isHost ? (
        <button type="button" className="btn btn-primary w-full" onClick={() => tableSendHost({ cmd: 'resume' })}>
          <Play size={15} fill="currentColor" /> Resume
        </button>
      ) : (
        <div className="text-xs text-white/60">The host will resume shortly</div>
      )}
    </div>
  );
}

function Waiting({ view, compact }: { view: RoomView; compact: boolean }) {
  const title = clsx('font-semibold text-white', compact ? 'text-sm' : 'text-base');
  // Out of chips with restocks on: the game is waiting on the host, not on new players.
  const busted = view.settings.rebuy === 'host' ? view.players.filter((p) => p.seat !== null && p.stack === 0) : [];
  if (busted.length > 0) {
    const names = listNames(busted.map((p) => (p.id === view.you.playerId ? 'You' : p.name)));
    const onlyMe = busted.length === 1 && busted[0]!.id === view.you.playerId;
    const verb = busted.length === 1 && !onlyMe ? 'is' : 'are';
    return (
      <div className="flex flex-col items-center gap-1.5">
        <div className={title}>{view.you.isHost ? 'Restock to keep playing' : 'Waiting for the host'}</div>
        <div className="text-xs text-white/60">
          {names} {verb} out of chips.{' '}
          {view.you.isHost
            ? `Use the Restock button at ${onlyMe ? 'your' : 'their'} seat, or invite another player.`
            : `The host can restock ${onlyMe ? 'you' : 'them'}.`}
        </div>
      </div>
    );
  }
  return (
    <div className="flex flex-col items-center gap-1.5">
      <div className={title}>Waiting for players</div>
      <div className="text-xs text-white/60">
        The next hand starts when two players can play.
        {view.you.isHost && ' Invite a friend or add a bot to an empty seat.'}
      </div>
      {view.you.isHost && <CopyLinkButton code={view.code} compact className="mt-1 w-full" />}
    </div>
  );
}

function listNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

function GameOver({ view }: { view: RoomView }) {
  const standings = view.result?.standings ?? [];
  const medal = ['text-gold', 'text-[#c9d3df]', 'text-[#d39a62]'];
  return (
    <div className="absolute inset-0 z-40 flex items-center justify-center bg-black/45 p-3 backdrop-blur-[2px]">
      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        className="panel flex max-h-full w-full max-w-md flex-col shadow-pop"
      >
        <div className="flex flex-col items-center gap-1 border-b border-line px-5 pt-5 pb-4 text-center">
          <Trophy className="text-gold" size={30} />
          <h2 className="text-lg font-semibold">Game over</h2>
          {standings[0] && (
            <p className="text-sm text-muted">
              <span className="font-semibold text-ink">{standings[0].name}</span> takes it with{' '}
              <span className="chips text-ink">{formatChips(standings[0].stack)}</span>
            </p>
          )}
        </div>
        <ol className="min-h-0 flex-1 overflow-y-auto px-3 py-2">
          {standings.map((s) => (
            <li
              key={s.playerId}
              className={clsx(
                'flex items-center gap-3 rounded-lg px-2 py-2 text-sm',
                s.playerId === view.you.playerId && 'bg-surface-2',
              )}
            >
              <span className={clsx('chips w-6 text-center text-base', medal[s.place - 1] ?? 'text-faint')}>{s.place}</span>
              <span className="min-w-0 flex-1 truncate font-medium">{s.name}</span>
              <span className="chips text-muted">{formatChips(s.stack)}</span>
              <span className={clsx('chips w-20 text-right', s.net > 0 ? 'text-accent' : s.net < 0 ? 'text-danger' : 'text-muted')}>
                {formatSigned(s.net)}
              </span>
            </li>
          ))}
          {standings.length === 0 && <li className="px-2 py-4 text-center text-sm text-muted">No results recorded.</li>}
        </ol>
        <div className="flex items-center justify-end gap-2 border-t border-line px-4 py-3">
          {view.you.isHost ? (
            <button type="button" className="btn btn-primary" onClick={() => tableSendHost({ cmd: 'newGame' })}>
              <RotateCcw size={15} /> New game
            </button>
          ) : (
            <span className="text-xs text-muted">Waiting for the host to start a new game</span>
          )}
        </div>
      </motion.div>
    </div>
  );
}
