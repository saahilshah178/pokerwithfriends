import type { LegalActions, RoomView } from '@pwf/shared';
import clsx from 'clsx';
import { Check, ChevronUp, Coffee, Eye, Hourglass, LogOut, Rabbit, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { create } from 'zustand';
import { Modal } from '../components/Modal';
import { PlayingCard } from '../components/PlayingCard';
import type { CardSize } from '../components/PlayingCard';
import { formatChips, useChipFormat } from '../lib/format';
import { formatCountdown, useServerNow } from '../lib/time';
import { usePrefs } from '../store/prefs';
import { useUI } from '../store/ui';
import { act, useActionPending } from './actions';
import { choiceWaitText, plural, sendChoice, toggleCard, useChoicePick } from './choice';
import { tableSend } from './net';
import { availablePreActions, pendingCallAmount, usePreAction } from './preActions';
import type { PreActionKind } from './preActions';
import { usePopover } from './TopBar';
import { raisePresets, seatInHand } from './util';

/**
 * Hand during which you asked to leave your seat. The server keeps you seated
 * until that hand ends (folding for you when your turn comes) and does not say
 * so in the view, so this browser remembers it to show what is going on.
 */
const useLeavingHand = create<{ hand: number | null }>(() => ({ hand: null }));

const EMOJIS = ['👍', '😂', '😮', '😭', '😡', '🔥', '🙏', '🤔', '💀', '🐟', '👏', '🍀'];

/** True when a keyboard event comes from somewhere the player is typing. */
function typing(e: KeyboardEvent): boolean {
  const el = e.target as HTMLElement | null;
  if (!el) return false;
  return el.isContentEditable || el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT';
}

/** `wide`: a compact bar with room for a single row of controls (a phone held sideways). */
export function ActionBar({ view, compact, wide = false }: { view: RoomView; compact: boolean; wide?: boolean }) {
  const seated = view.you.seat !== null;
  return (
    <footer
      className="relative z-20 shrink-0 border-t border-line/70 bg-surface/90 backdrop-blur"
      style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
    >
      <div className={clsx('mx-auto flex w-full max-w-6xl', compact ? 'flex-col gap-2 px-2 pt-2 pb-2' : 'items-end gap-4 px-4 py-3')}>
        {seated ? <SeatedControls view={view} compact={compact} wide={wide} /> : <SpectatorControls view={view} compact={compact} />}
      </div>
    </footer>
  );
}

// ───────── Spectators ─────────

function SpectatorControls({ view, compact }: { view: RoomView; compact: boolean }) {
  const free = view.seats.some((s) => s === null);
  const myRequest = view.seatRequests.find((r) => r.playerId === view.you.playerId);
  return (
    <>
      <div className={clsx('flex items-center gap-2', compact && 'justify-between')}>
        <EmotePicker compact={compact} />
      </div>
      <div className={clsx('flex flex-1 items-center gap-3', compact ? 'min-h-[52px] justify-center text-center' : 'min-h-[52px] justify-end')}>
        {view.you.seatRequested ? (
          <>
            <div className="text-sm text-muted">
              <span className="font-semibold text-gold">Seat {myRequest ? myRequest.seat + 1 : ''} requested.</span> Waiting for the host to
              approve.
            </div>
            <button type="button" className="btn btn-secondary" onClick={() => tableSend({ type: 'cancelSit' })}>
              Cancel
            </button>
          </>
        ) : view.phase === 'ended' ? (
          <div className="text-sm text-muted">The game is over.</div>
        ) : free ? (
          <div className="text-sm text-muted">
            You're watching. <span className="font-semibold text-ink">Pick an empty seat</span> to join the game.
          </div>
        ) : (
          <div className="text-sm text-muted">The table is full. You're watching.</div>
        )}
      </div>
    </>
  );
}

// ───────── Seated players ─────────

function SeatedControls({ view, compact, wide }: { view: RoomView; compact: boolean; wide: boolean }) {
  const you = view.you;
  const hand = view.hand;
  const pre = availablePreActions(view);
  const leavingHand = useLeavingHand((s) => s.hand);
  // The server's flag also covers being removed by the host, and survives a reload.
  const serverLeaving = view.players.find((p) => p.id === you.playerId)?.leaving ?? false;
  const leaving = hand !== null && hand.stage !== 'complete' && (leavingHand === hand.n || serverLeaving);

  let main: ReactNode;
  if (leaving) main = <IdleStatus view={view} compact={compact} text="You'll leave your seat when this hand ends" />;
  else if (you.mustVoteRit && hand?.ritVote) main = <RitPrompt deadline={hand.ritVote.deadline} compact={compact} />;
  else if (you.mustChoose && hand?.stage === 'choice') main = <ChoiceControls view={view} compact={compact} wide={wide} />;
  else if (you.legal && hand) main = <TurnControls view={view} legal={you.legal} compact={compact} />;
  else if (you.canShow || you.canRabbit) main = <AfterHand view={view} compact={compact} />;
  else if (pre.length > 0) main = <PreActions view={view} kinds={pre} compact={compact} />;
  else main = <IdleStatus view={view} compact={compact} />;

  return (
    <>
      {!leaving && <SecondaryControls view={view} compact={compact} />}
      <div className={clsx('flex min-h-[52px] min-w-0 flex-1 items-end', compact ? 'justify-center' : 'justify-end')}>{main}</div>
    </>
  );
}

function SecondaryControls({ view, compact }: { view: RoomView; compact: boolean }) {
  const you = view.you;
  const me = view.players.find((p) => p.id === you.playerId);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const away = me?.status === 'away';
  const hs = seatInHand(view.hand, you.seat);
  const inHand = !!hs?.cards && !hs.folded && view.hand?.stage !== 'complete';
  const busted = me?.status === 'busted';
  const showSitOut = !busted && view.phase !== 'ended';

  return (
    <div className={clsx('flex shrink-0 items-center gap-1.5', compact ? 'justify-between' : 'pb-1')}>
      <EmotePicker compact={compact} />
      <div className="flex items-center gap-1.5">
        {showSitOut && (
        <button
          type="button"
          className={clsx('btn btn-sm', away ? 'btn-primary' : 'btn-secondary')}
          onClick={() => tableSend({ type: 'away', away: !away })}
          title={away ? 'Deal me in again' : 'Skip hands until you come back'}
        >
          {away ? (
            "I'm back"
          ) : (
            <>
              <Coffee size={13} /> Sit out
            </>
          )}
        </button>
        )}
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setConfirmLeave(true)} title="Leave your seat and watch">
          <LogOut size={13} /> {compact ? 'Leave' : 'Leave seat'}
        </button>
      </div>
      {confirmLeave && (
        <Modal
          title="Leave your seat?"
          size="sm"
          onClose={() => setConfirmLeave(false)}
          footer={
            <>
              <button type="button" className="btn btn-secondary" onClick={() => setConfirmLeave(false)}>
                Stay
              </button>
              <button
                type="button"
                className="btn btn-danger"
                onClick={() => {
                  if (tableSend({ type: 'stand' }) && view.hand && view.hand.stage !== 'complete' && hs) {
                    useLeavingHand.setState({ hand: view.hand.n });
                    usePreAction.getState().set(null);
                  }
                  setConfirmLeave(false);
                }}
              >
                Leave seat
              </button>
            </>
          }
        >
          <p className="text-sm text-muted">
            {inHand ? 'Your current hand will be folded. ' : ''}You'll keep watching and can sit down again later.
          </p>
        </Modal>
      )}
    </div>
  );
}

function EmotePicker({ compact }: { compact: boolean }) {
  const [open, setOpen, ref] = usePopover();
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        className={clsx('btn btn-ghost btn-sm text-base', compact ? '!px-2' : '')}
        onClick={() => setOpen(!open)}
        aria-label="Send a reaction"
        title="Reactions"
        aria-expanded={open}
      >
        <span aria-hidden="true">😀</span>
      </button>
      {open && (
        <div className="absolute bottom-full left-0 z-50 mb-2 grid w-max grid-cols-6 gap-1 rounded-xl border border-line bg-surface p-1.5 shadow-pop animate-pop-in">
          {EMOJIS.map((emoji) => (
            <button
              key={emoji}
              type="button"
              className="flex h-10 w-10 items-center justify-center rounded-lg text-2xl transition hover:scale-110 hover:bg-surface-2"
              onClick={() => {
                tableSend({ type: 'emote', emoji });
                setOpen(false);
              }}
            >
              {emoji}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function IdleStatus({ view, compact, text: fixed }: { view: RoomView; compact: boolean; text?: string }) {
  const me = view.players.find((p) => p.id === view.you.playerId);
  const hs = seatInHand(view.hand, view.you.seat);
  const live = view.hand !== null && view.hand.stage !== 'complete';
  let text = '';
  const waiting = choiceWaitText(view);
  if (fixed) text = fixed;
  else if (waiting) text = waiting;
  else if (view.phase === 'lobby') text = 'Waiting for the game to start';
  else if (view.phase === 'ended') text = 'Game over';
  else if (me?.status === 'busted' || (me && me.stack === 0 && !hs))
    text =
      view.settings.rebuy === 'host'
        ? view.you.isHost
          ? "You're out of chips. Use Restock at your seat to play on."
          : "You're out of chips. The host can restock you."
        : me.place
          ? `You are out of the game · finished #${me.place}`
          : 'You are out of the game';
  else if (me?.status === 'away') text = "You're sitting out";
  else if (me?.waitingForBigBlind && !(hs && live)) text = "You'll be dealt in when the big blind reaches you";
  else if (hs && live && hs.folded) text = 'You folded';
  else if (hs && live && hs.allIn) text = "You're all-in";
  else if (hs && live) text = 'Waiting for others';
  else if (live) text = "You'll be dealt in next hand";
  else if (view.phase === 'paused') text = 'The game is paused';
  else text = 'Waiting for the next hand';
  return <div className={clsx('flex min-h-[52px] items-center text-sm text-muted', compact && 'justify-center')}>{text}</div>;
}

// ───────── Pre-actions ─────────

function PreActions({ view, kinds, compact }: { view: RoomView; kinds: PreActionKind[]; compact: boolean }) {
  const fmt = useChipFormat();
  const choice = usePreAction((s) => s.choice);
  const owed = pendingCallAmount(view);
  const label: Record<PreActionKind, string> = {
    checkFold: 'Check / Fold',
    check: 'Check',
    call: `Call ${fmt(owed)}`,
    callAny: 'Call any',
    fold: 'Fold',
  };
  return (
    <div className={clsx('flex gap-2', compact ? 'w-full' : '')}>
      {kinds.map((kind) => {
        const on = choice?.kind === kind;
        return (
          <button
            key={kind}
            type="button"
            aria-pressed={on}
            className={clsx('pwf-toggle', compact && 'flex-1 justify-center px-2 text-xs')}
            onClick={() =>
              usePreAction.getState().set(on ? null : { kind, hand: view.hand!.n, amount: kind === 'call' ? owed : 0 })
            }
          >
            <span className="box">{on && <Check size={12} strokeWidth={3.5} />}</span>
            <span className="chips truncate">{label[kind]}</span>
          </button>
        );
      })}
    </div>
  );
}

// ───────── Your turn ─────────

function TurnControls({ view, legal, compact }: { view: RoomView; legal: LegalActions; compact: boolean }) {
  const fmt = useChipFormat();
  const hand = view.hand!;
  const hs = seatInHand(hand, view.you.seat);
  const me = view.players.find((p) => p.id === view.you.playerId);
  const myBet = hs?.bet ?? 0;
  const stack = me?.stack ?? 0;
  const pending = useActionPending();
  const hotkeys = usePrefs((p) => p.hotkeys);
  const modalOpen = useUI((s) => s.modal !== null);

  const { minRaiseTo: min, maxRaiseTo: max, canRaise } = legal;
  // Only one raise size left: all-in, or in pot-limit possibly the pot.
  const onlyAllIn = canRaise && min >= max;
  const maxWord = legal.maxIsAllIn ? 'All-in' : 'Pot';
  const [raiseTo, setRaiseTo] = useState(min);
  const [text, setText] = useState(String(min));
  const [raiseOpen, setRaiseOpen] = useState(false);
  const [confirmFold, setConfirmFold] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  // A new decision starts from the minimum raise.
  const turnKey = `${hand.n}:${hand.seq}`;
  useEffect(() => {
    setRaiseTo(min);
    setText(String(min));
    setConfirmFold(false);
    setRaiseOpen(false);
  }, [turnKey, min]);

  const clamp = useCallback((n: number) => Math.min(max, Math.max(min, Math.round(n))), [min, max]);
  const setAmount = (n: number) => {
    const v = clamp(n);
    setRaiseTo(v);
    setText(String(v));
  };

  const timeChipOk = view.settings.turnTimeSec > 0 && hand.actionDeadline !== null && (me?.timeChips ?? 0) > 0;
  const callAllIn = !legal.canCheck && legal.callAmount >= stack;
  const isBet = hand.currentBet === 0;
  const raiseLabel = raiseTo >= max ? `${maxWord} ${fmt(max)}` : isBet ? `Bet ${fmt(raiseTo)}` : `Raise to ${fmt(raiseTo)}`;

  const doFold = () => {
    if (legal.canCheck && !confirmFold) {
      setConfirmFold(true);
      return;
    }
    act('fold');
  };
  const doCall = () => act(legal.canCheck ? 'check' : 'call');
  const doRaise = () => {
    if (!canRaise) return;
    if (compact && !raiseOpen && !onlyAllIn) {
      setRaiseOpen(true);
      return;
    }
    act('raise', onlyAllIn ? max : clamp(raiseTo));
  };
  const doTimeChip = () => {
    if (timeChipOk) tableSend({ type: 'timeChip' });
  };

  // Hotkeys: F fold, C check/call, R raise input, Enter confirm raise, T time chip.
  const handlers = useRef({ doFold, doCall, doRaise, doTimeChip });
  handlers.current = { doFold, doCall, doRaise, doTimeChip };
  useEffect(() => {
    if (!hotkeys || modalOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.repeat || typing(e)) return;
      const key = e.key.toLowerCase();
      const h = handlers.current;
      if (key === 'f') h.doFold();
      else if (key === 'c') h.doCall();
      else if (key === 't') h.doTimeChip();
      else if (key === 'r' && canRaise) {
        if (onlyAllIn) return;
        setRaiseOpen(true);
        window.setTimeout(() => {
          inputRef.current?.focus();
          inputRef.current?.select();
        }, 0);
      } else if (key === 'enter' && canRaise && (e.target === document.body || e.target === null)) h.doRaise();
      else if (key === 'escape') {
        setConfirmFold(false);
        setRaiseOpen(false);
      } else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [hotkeys, modalOpen, canRaise, onlyAllIn]);

  const presets = canRaise && !onlyAllIn ? raisePresets(hand, legal, myBet) : [];
  const fill = max > min ? ((raiseTo - min) / (max - min)) * 100 : 100;
  const showRaisePanel = canRaise && !onlyAllIn && (!compact || raiseOpen);
  const kbd = hotkeys && !compact;

  if (confirmFold) {
    return (
      <div className={clsx('flex items-center gap-2', compact ? 'w-full flex-col' : '')}>
        <div className="text-sm text-muted">Checking is free. Fold anyway?</div>
        <div className={clsx('flex gap-2', compact && 'w-full')}>
          <button type="button" className={clsx('pwf-act pwf-act-fold', compact && 'flex-1')} onClick={() => act('fold')} disabled={pending}>
            Fold anyway
          </button>
          <button type="button" className={clsx('pwf-act pwf-act-call', compact ? 'flex-1' : 'min-w-36')} onClick={() => act('check')} disabled={pending} autoFocus>
            Check
          </button>
        </div>
      </div>
    );
  }

  const raisePanel = showRaisePanel && (
    <div
      className={clsx(
        compact
          ? 'absolute inset-x-0 bottom-full flex flex-col gap-2 rounded-t-2xl border-t border-line bg-surface px-3 pt-3 pb-2 shadow-pop animate-pop-in'
          : 'flex w-full items-center gap-3',
      )}
    >
      {compact && (
        <div className="-mt-1 flex items-center justify-between">
          <span className="text-xs font-semibold text-muted">{isBet ? 'Bet' : 'Raise to'}</span>
          <button
            type="button"
            className="btn-icon h-8 w-8"
            onClick={() => {
              // Closing the sheet cancels the raise, so the button below does not keep an all-in style.
              setRaiseOpen(false);
              setAmount(min);
            }}
            aria-label="Close raise"
          >
            <X size={16} />
          </button>
        </div>
      )}
      <div className={clsx('flex gap-1', compact ? 'flex-wrap' : 'shrink-0')}>
        {presets.map((p) => (
          <button
            key={p.label}
            type="button"
            className={clsx(
              'btn btn-sm !px-2',
              compact && 'flex-1',
              raiseTo === p.amount ? 'btn-primary' : 'btn-secondary',
              compact && 'min-h-9 min-w-[3.4rem]',
            )}
            onClick={() => setAmount(p.amount)}
            title={formatChips(p.amount)}
          >
            {p.label}
          </button>
        ))}
      </div>
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <button type="button" className="btn btn-secondary btn-sm h-9 w-9 shrink-0 !p-0" onClick={() => setAmount(raiseTo - (hand.bb || 1))} aria-label="Smaller">
          −
        </button>
        <input
          type="range"
          className="pwf-range min-w-0 flex-1"
          min={min}
          max={max}
          step={1}
          value={raiseTo}
          style={{ ['--fill' as string]: `${fill}%` }}
          onChange={(e) => {
            const raw = Number(e.target.value);
            const unit = hand.bb >= 10 ? hand.sb : 1;
            setAmount(raw >= max ? max : Math.round(raw / unit) * unit);
          }}
          aria-label="Raise amount"
        />
        <button type="button" className="btn btn-secondary btn-sm h-9 w-9 shrink-0 !p-0" onClick={() => setAmount(raiseTo + (hand.bb || 1))} aria-label="Bigger">
          +
        </button>
        <input
          ref={inputRef}
          className="input chips h-9 w-24 shrink-0 !px-2 text-right"
          inputMode="numeric"
          value={text}
          onChange={(e) => {
            const digits = e.target.value.replace(/[^0-9]/g, '');
            setText(digits);
            const n = Number(digits);
            if (digits && n >= min && n <= max) setRaiseTo(n);
          }}
          onBlur={() => setAmount(Number(text) || min)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              const v = clamp(Number(text) || min);
              setAmount(v);
              act('raise', v);
            } else if (e.key === 'Escape') {
              setAmount(raiseTo);
              (e.target as HTMLInputElement).blur();
            }
          }}
          aria-label="Raise to"
        />
      </div>
    </div>
  );

  return (
    <div className={clsx('relative flex', compact ? 'w-full flex-col gap-3' : 'flex-col items-stretch gap-2')}>
      {raisePanel}
      <div className={clsx('flex gap-2', compact ? 'w-full' : 'justify-end')}>
        {timeChipOk && !(compact && raiseOpen) && (
          <button
            type="button"
            className={clsx('pwf-act border border-line bg-surface-2 !text-xs text-muted hover:text-ink', compact ? '!px-2' : '')}
            onClick={doTimeChip}
            title="Use a time chip (T)"
          >
            <span className="flex items-center gap-1">
              <Hourglass size={13} />+{view.settings.timeChipSec}s
            </span>
            <span className="text-[10px] font-medium text-faint">{me?.timeChips} left</span>
          </button>
        )}
        <button type="button" className={clsx('pwf-act pwf-act-fold', compact ? 'flex-1' : 'min-w-28')} onClick={doFold} disabled={pending}>
          Fold
          {kbd && <span className="kbd">F</span>}
        </button>
        <button
          type="button"
          className={clsx('pwf-act', callAllIn ? 'pwf-act-allin' : 'pwf-act-call', compact ? 'flex-[1.3]' : 'min-w-36')}
          onClick={doCall}
          disabled={pending}
        >
          <span className="chips">{legal.canCheck ? 'Check' : callAllIn ? `All-in ${fmt(legal.callAmount)}` : `Call ${fmt(legal.callAmount)}`}</span>
          {kbd && <span className="kbd">C</span>}
        </button>
        {canRaise && (
          <button
            type="button"
            className={clsx(
              'pwf-act',
              legal.maxIsAllIn && (onlyAllIn || raiseTo >= max) ? 'pwf-act-allin' : 'pwf-act-raise',
              compact ? 'flex-[1.3]' : 'min-w-40',
            )}
            onClick={doRaise}
            disabled={pending}
          >
            <span className="chips flex items-center gap-1">
              {onlyAllIn ? `${maxWord} ${fmt(max)}` : compact && !raiseOpen ? (
                <>
                  {isBet ? 'Bet' : 'Raise'} <ChevronUp size={15} />
                </>
              ) : (
                raiseLabel
              )}
            </span>
            {kbd && !onlyAllIn && <span className="kbd">R · ↵</span>}
          </button>
        )}
      </div>
    </div>
  );
}

// ───────── Run it twice ─────────

function RitPrompt({ deadline, compact }: { deadline: number; compact: boolean }) {
  const now = useServerNow(250);
  const left = deadline - now;
  return (
    <div className={clsx('flex items-center gap-3', compact && 'w-full flex-col gap-2')}>
      <div className="text-center">
        <div className="text-sm font-semibold text-ink">Run it twice?</div>
        <div className={clsx('chips text-xs', left < 5000 ? 'text-danger' : 'text-muted')}>{formatCountdown(left)} to decide</div>
      </div>
      <div className={clsx('flex gap-2', compact && 'w-full')}>
        <button type="button" className={clsx('pwf-act pwf-act-fold', compact ? 'flex-1' : 'min-w-32')} onClick={() => tableSend({ type: 'ritVote', agree: false })}>
          Run once
        </button>
        <button type="button" className={clsx('pwf-act pwf-act-raise', compact ? 'flex-1' : 'min-w-36')} onClick={() => tableSend({ type: 'ritVote', agree: true })}>
          Run it twice
        </button>
      </div>
    </div>
  );
}

// ───────── After the hand ─────────

function AfterHand({ view, compact }: { view: RoomView; compact: boolean }) {
  const you = view.you;
  const cards = seatInHand(view.hand, you.seat)?.cards ?? [];
  // Only the cards the table has not seen yet.
  const hidden = cards.map((_, i) => i).filter((i) => !you.shownCards[i]);
  const ordinal = ['first', 'second', 'third', 'fourth', 'fifth'];
  return (
    <div className={clsx('flex items-center gap-2', compact && 'w-full flex-wrap justify-center')}>
      {you.canShow && hidden.length > 0 && (
        <>
          <button
            type="button"
            className={clsx('pwf-act pwf-act-call', compact ? 'min-w-0 flex-[1.4]' : 'min-w-36')}
            onClick={() => tableSend({ type: 'show', cards: 'all' })}
          >
            <span className="flex items-center gap-1.5">
              <Eye size={15} /> {hidden.length < cards.length ? 'Show the rest' : 'Show cards'}
            </span>
          </button>
          {hidden.length > 1 && (
            <div className="flex shrink-0 gap-1" role="group" aria-label="Show one card">
              {hidden.map((i) => (
                <button
                  key={i}
                  type="button"
                  className={clsx('pwf-act pwf-act-fold', cards.length > 2 || compact ? '!px-1' : '!px-2')}
                  onClick={() => tableSend({ type: 'show', cards: i })}
                  title={`Show only your ${ordinal[i] ?? `card ${i + 1}`}${ordinal[i] ? ' card' : ''}`}
                  aria-label={`Show ${ordinal[i] ?? `card ${i + 1}`}${ordinal[i] ? ' card' : ''}`}
                >
                  <span className="flex items-center gap-1.5">
                    <PlayingCard card={cards[i] ?? null} size="xs" />
                    {!compact && cards.length <= 2 && <span className="text-xs">Show</span>}
                  </span>
                </button>
              ))}
            </div>
          )}
        </>
      )}
      {you.canRabbit && (
        <button type="button" className={clsx('pwf-act pwf-act-fold', compact ? 'flex-1' : 'min-w-32')} onClick={() => tableSend({ type: 'rabbit' })}>
          <span className="flex items-center gap-1.5">
            <Rabbit size={15} /> {compact ? 'Rabbit' : 'Rabbit hunt'}
          </span>
        </button>
      )}
    </div>
  );
}

// ───────── Choice step: discard, expose, redraw ─────────


function ChoiceClock({ deadline }: { deadline: number | null }) {
  const now = useServerNow(deadline === null ? null : 250);
  if (deadline === null) return null;
  const left = deadline - now;
  return (
    <span className={clsx('chips text-xs', left < 5000 ? 'pwf-urgent-text text-danger' : 'text-muted')}>{formatCountdown(left)} to decide</span>
  );
}

function ChoiceControls({ view, compact, wide }: { view: RoomView; compact: boolean; wide: boolean }) {
  const fmt = useChipFormat();
  const hand = view.hand!;
  const ask = view.you.mustChoose!;
  const choice = hand.choice;
  const cards = seatInHand(hand, view.you.seat)?.cards ?? [];
  const hotkeys = usePrefs((p) => p.hotkeys);
  const modalOpen = useUI((s) => s.modal !== null);
  const pick = useChoicePick((s) => (s.hand === hand.n && s.kind === ask.kind ? s : null));
  const picked = pick?.cards ?? [];
  const sent = pick?.sent ?? false;
  const ready = picked.length === ask.count;
  const deadline = choice?.deadline ?? null;

  const toggle = (i: number) => toggleCard(hand.n, ask.kind, ask.count, i);
  const confirm = () => {
    if (ready) sendChoice(hand.n, ask.kind, ask.count);
  };

  // Hotkeys: 1–5 mark a card, Enter confirms.
  const handlers = useRef({ toggle, confirm });
  handlers.current = { toggle, confirm };
  useEffect(() => {
    if (!hotkeys || modalOpen || ask.kind === 'redraw') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.repeat || typing(e)) return;
      const n = Number(e.key);
      if (Number.isInteger(n) && n >= 1 && n <= cards.length) handlers.current.toggle(n - 1);
      // Enter confirms from anywhere but another button (including from a card you just marked).
      else if (e.key === 'Enter' && !(e.target instanceof HTMLElement && e.target.closest('button:not(.pwf-pick)'))) handlers.current.confirm();
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [hotkeys, modalOpen, ask.kind, cards.length]);

  const title =
    ask.kind === 'discard' ? `Discard ${plural(ask.count, 'card')}` : ask.kind === 'expose' ? `Show ${ask.count === 1 ? 'one card' : plural(ask.count, 'card')}` : 'Keep or trade in?';
  const hint =
    ask.kind === 'discard'
      ? `Tap the ${ask.count === 1 ? 'card' : 'cards'} to throw away`
      : ask.kind === 'expose'
        ? `Everyone will see the ${ask.count === 1 ? 'card' : 'cards'} you pick`
        : ask.cost > 0
          ? `New cards cost ${fmt(ask.cost)}`
          : 'New cards are free';
  // A phone held upright stacks title, cards and button; anything wider keeps them on one row.
  const stacked = compact && !wide;
  const header = (
    <div className={clsx('flex min-w-0 flex-col leading-tight', stacked ? 'items-center text-center' : compact ? 'shrink items-start' : 'items-end text-right')}>
      <div className="text-sm font-semibold text-ink">
        {title}
        {stacked && (
          <>
            {' · '}
            <ChoiceClock deadline={deadline} />
          </>
        )}
      </div>
      {!stacked && (
        <div className="flex flex-wrap items-center gap-x-2 text-xs text-muted">
          {!compact && <span>{hint}</span>}
          <ChoiceClock deadline={deadline} />
        </div>
      )}
      {stacked && <div className="text-xs text-muted">{hint}</div>}
    </div>
  );

  if (ask.kind === 'redraw') {
    const all = cards.length === 2 ? 'both' : 'all';
    return (
      <div className={clsx('flex items-center', stacked ? 'w-full flex-col gap-2' : compact ? 'w-full gap-2' : 'gap-3')}>
        {header}
        <div className="flex shrink-0 gap-1" aria-hidden="true">
          {cards.map((c, i) => (
            <PlayingCard key={i} card={c} size={compact ? 'sm' : 'md'} />
          ))}
        </div>
        <div className={clsx('flex gap-2', stacked ? 'w-full' : compact && 'min-w-0 flex-1')}>
          <button
            type="button"
            className={clsx('pwf-act pwf-act-call', compact ? 'flex-1' : 'min-w-36')}
            onClick={() => sendChoice(hand.n, 'redraw', 0, false)}
            disabled={sent}
          >
            Keep my cards
          </button>
          <button
            type="button"
            className={clsx('pwf-act pwf-act-raise', compact ? 'flex-[1.3]' : 'min-w-44')}
            onClick={() => sendChoice(hand.n, 'redraw', 0, true)}
            disabled={sent}
          >
            <span>Trade in {all} for new cards</span>
            {ask.cost > 0 && <span className="chips text-[11px] font-semibold opacity-80">costs {fmt(ask.cost)}</span>}
          </button>
        </div>
      </div>
    );
  }

  // Large enough to tap comfortably on an upright phone; on a phone held sideways no taller than the buttons.
  const size: CardSize = stacked ? (cards.length > 4 ? 'md' : 'lg') : compact ? 'sm' : 'md';
  const verb = ask.kind === 'discard' ? 'Discard' : 'Show';
  const left = ask.count - picked.length;
  const confirmLabel = ask.kind === 'discard' ? `Discard ${plural(ask.count, 'card')}` : 'Turn face up';
  const status = sent ? 'Sent' : left === 0 ? null : left === ask.count ? (ask.count === 1 ? 'Pick a card' : `Pick ${ask.count} cards`) : `Pick ${left} more`;
  return (
    <div className={clsx('flex items-center', stacked ? 'w-full flex-col gap-2' : compact ? 'w-full gap-3' : 'gap-4')}>
      {header}
      <div className="flex shrink-0 justify-center gap-1.5" role="group" aria-label={title}>
        {cards.map((c, i) => {
          const on = picked.includes(i);
          return (
            <button
              key={`${i}-${c}`}
              type="button"
              className={clsx('pwf-pick relative rounded-lg', on && (ask.kind === 'discard' ? 'pwf-pick-discard' : 'pwf-pick-expose'))}
              aria-pressed={on}
              aria-label={`${verb} card ${i + 1}`}
              title={hotkeys && !compact ? `${verb} this card (${i + 1})` : undefined}
              onClick={() => toggle(i)}
              disabled={sent}
            >
              <PlayingCard card={c} size={size} />
              {on && (
                <span className="pwf-pick-badge" aria-hidden="true">
                  {ask.kind === 'discard' ? <X size={13} strokeWidth={3.5} /> : <Eye size={13} strokeWidth={2.5} />}
                </span>
              )}
              {hotkeys && !compact && <span className="pwf-pick-key">{i + 1}</span>}
            </button>
          );
        })}
      </div>
      <button
        type="button"
        className={clsx(
          'pwf-act',
          ask.kind === 'discard' ? 'pwf-act-raise' : 'pwf-act-call',
          stacked ? 'w-full' : compact ? 'min-w-0 flex-1' : 'min-w-40',
        )}
        onClick={confirm}
        disabled={!ready || sent}
      >
        <span className="flex items-center gap-1.5">
          {sent && <Check size={15} strokeWidth={3} />}
          {confirmLabel}
        </span>
        {status ? (
          <span className="text-[11px] font-semibold opacity-80">{status}</span>
        ) : (
          hotkeys && !compact && <span className="kbd">↵</span>
        )}
      </button>
    </div>
  );
}
