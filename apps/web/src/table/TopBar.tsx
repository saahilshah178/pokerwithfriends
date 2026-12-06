import { SETTINGS_LIMITS, variantRules } from '@pwf/shared';
import type { RoomView, VariantId } from '@pwf/shared';
import clsx from 'clsx';
import {
  ArrowLeft,
  BookOpen,
  CircleStop,
  Ellipsis,
  LogOut,
  MessageSquare,
  Pause,
  Play,
  RotateCcw,
  Settings,
  Share2,
  SlidersHorizontal,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { useEffect, useRef, useState } from 'react';
import type { ReactNode, RefObject } from 'react';
import { Modal } from '../components/Modal';
import { VariantPicker } from '../components/VariantPicker';
import { VariantCue, VariantRulesCard } from '../components/VariantRules';
import { roomLink } from '../lib/config';
import { formatChips } from '../lib/format';
import { navigate } from '../lib/router';
import { formatCountdown, useServerNow } from '../lib/time';
import { handsText, isPlainHoldem } from '../lib/variants';
import { NumberInput } from '../panels/ui';
import { usePrefs } from '../store/prefs';
import { useRoom } from '../store/room';
import { useUI } from '../store/ui';
import { tableSendHost } from './net';
import { CopyLinkButton, copyText } from './Overlays';
import { playableCount, tableStatus } from './util';

/** Closes a popover when clicking outside it or pressing Escape. */
export function usePopover(): [boolean, (open: boolean) => void, RefObject<HTMLDivElement | null>] {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('pointerdown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);
  return [open, setOpen, ref];
}

export function TopBar({ view, compact }: { view: RoomView; compact: boolean }) {
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [rules, setRules] = useState(false);
  const game = gameStatus(view);
  return (
    <header
      className={clsx(
        'relative z-30 flex shrink-0 items-center gap-1.5 border-b border-line/70 bg-surface/80 backdrop-blur',
        compact ? 'h-12 px-2' : 'h-14 px-3',
      )}
    >
      <ShareButton code={view.code} compact={compact} />
      <BlindsIndicator view={view} compact={compact} />
      {/* On a phone, plain Hold'em is not worth the room for players; its rules are in the menu. */}
      {!(compact && game.plain && !view.you.isHost) && <GameIndicator view={view} compact={compact} />}
      {!compact && <StatusPill view={view} />}
      <div className="min-w-0 flex-1" />
      {!compact && view.you.isHost && <HostControls view={view} onEnd={() => setConfirmEnd(true)} />}
      {!compact && (
        <>
          <IconButton label="Game settings" onClick={() => useUI.getState().openModal('settings')}>
            <Settings size={18} />
          </IconButton>
          <IconButton label="Preferences" onClick={() => useUI.getState().openModal('prefs')}>
            <SlidersHorizontal size={18} />
          </IconButton>
        </>
      )}
      <SoundButton />
      <PanelButton />
      {compact ? (
        <MoreMenu view={view} onEnd={() => setConfirmEnd(true)} onRules={() => setRules(true)} />
      ) : (
        <IconButton label="Leave table" onClick={() => navigate('/')}>
          <LogOut size={18} />
        </IconButton>
      )}
      {rules && (
        <Modal title={variantRules(game.current).name} size="sm" onClose={() => setRules(false)}>
          <GameInfo view={view} />
        </Modal>
      )}
      {confirmEnd && (
        <Modal
          title="End the game?"
          size="sm"
          onClose={() => setConfirmEnd(false)}
          footer={
            <>
              <button type="button" className="btn btn-secondary" onClick={() => setConfirmEnd(false)}>
                Keep playing
              </button>
              <button
                type="button"
                className="btn btn-danger"
                onClick={() => {
                  tableSendHost({ cmd: 'endGame' });
                  setConfirmEnd(false);
                }}
              >
                End game
              </button>
            </>
          }
        >
          <p className="text-sm text-muted">
            The current hand is finished first, then everyone sees the final standings. You can start a new game afterwards.
          </p>
        </Modal>
      )}
    </header>
  );
}

function IconButton({
  label,
  onClick,
  children,
  active,
  className,
}: {
  label: string;
  onClick: () => void;
  children: ReactNode;
  active?: boolean;
  className?: string;
}) {
  return (
    <button
      type="button"
      className={clsx('btn-icon relative shrink-0', active && 'bg-surface-2 text-ink', className)}
      onClick={onClick}
      aria-label={label}
      title={label}
    >
      {children}
    </button>
  );
}

function SoundButton() {
  const sound = usePrefs((p) => p.sound);
  return (
    <IconButton label={sound ? 'Mute sounds' : 'Unmute sounds'} onClick={() => usePrefs.getState().set({ sound: !sound })}>
      {sound ? <Volume2 size={18} /> : <VolumeX size={18} className="text-danger" />}
    </IconButton>
  );
}

function PanelButton() {
  const unread = useRoom((s) => s.unreadChat);
  const open = useUI((s) => s.panelOpen);
  return (
    <IconButton label={open ? 'Hide side panel' : 'Show chat and side panel'} active={open} onClick={() => useUI.getState().togglePanel()}>
      <MessageSquare size={18} />
      {unread > 0 && (
        <span className="chips absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-danger px-1 text-[10px] leading-none text-white">
          {unread > 99 ? '99+' : unread}
        </span>
      )}
    </IconButton>
  );
}

// ───────── Share ─────────

function ShareButton({ code, compact }: { code: string; compact: boolean }) {
  const [open, setOpen, ref] = usePopover();
  const link = roomLink(code);
  return (
    <div ref={ref} className="relative shrink-0">
      <button
        type="button"
        className={clsx(
          'flex items-center gap-1.5 rounded-lg border border-line bg-surface-2 font-mono font-semibold tracking-wider text-ink hover:bg-surface-3',
          compact ? 'h-8 px-2 text-xs' : 'h-9 px-2.5 text-sm',
        )}
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-label={`Room ${code}. Share`}
        title="Invite friends"
      >
        {code}
        <Share2 size={compact ? 13 : 14} className="text-muted" />
      </button>
      {open && (
        <div className="absolute top-full left-0 z-50 mt-2 w-72 rounded-xl border border-line bg-surface p-4 shadow-pop animate-pop-in">
          <div className="text-xs font-medium text-muted">Room code</div>
          <button
            type="button"
            className="mt-0.5 font-mono text-3xl font-bold tracking-[0.2em] text-ink hover:text-accent"
            onClick={() => copyText(code, 'Room code copied')}
            title="Copy code"
          >
            {code}
          </button>
          <div className="mt-3 flex justify-center rounded-lg bg-white p-3">
            <QRCodeSVG value={link} size={168} level="M" />
          </div>
          <div className="mt-3 truncate rounded-md bg-bg px-2 py-1.5 font-mono text-[11px] text-muted" title={link}>
            {link}
          </div>
          <CopyLinkButton code={code} className="mt-2 w-full" />
        </div>
      )}
    </div>
  );
}

// ───────── Blinds ─────────

function BlindsIndicator({ view, compact }: { view: RoomView; compact: boolean }) {
  const b = view.blinds;
  const live = b.levelEndsAt !== null;
  const now = useServerNow(live ? 500 : null);
  const [open, setOpen, ref] = usePopover();
  const scheduled = b.next !== null && b.remaining !== null;
  const blinds = `${formatChips(b.sb)}/${formatChips(b.bb)}`;

  let untilNext: string | null = null;
  let urgent = false;
  if (scheduled && b.remaining) {
    if (b.remaining.unit === 'ms') {
      const ms = live ? b.levelEndsAt! - now : b.remaining.value;
      untilNext = formatCountdown(ms);
      urgent = live && ms < 60_000;
    } else {
      const n = b.remaining.value;
      const unit = b.remaining.unit === 'hands' ? (n === 1 ? 'hand' : 'hands') : n === 1 ? 'orbit' : 'orbits';
      // 0 left: the level is used up and the next deal raises the blinds.
      untilNext = n <= 0 ? 'next hand' : `${n} ${unit}`;
      urgent = n <= 1;
    }
  }

  return (
    <div ref={ref} className="relative min-w-0 shrink-0">
      <button
        type="button"
        className={clsx(
          'flex min-w-0 items-center gap-2 rounded-lg text-left hover:bg-surface-2',
          compact ? 'h-8 px-1.5' : 'h-9 px-2',
        )}
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        title="Blinds"
      >
        <div className="min-w-0 leading-tight">
          <div className={clsx('chips truncate text-ink', compact ? 'text-[13px]' : 'text-sm')}>
            {blinds}
            {b.ante > 0 && <span className="font-medium text-muted"> ({formatChips(b.ante)})</span>}
          </div>
          <div className={clsx('truncate text-[10px] font-medium', urgent ? 'text-warn' : 'text-faint')}>
            {scheduled ? (
              <>
                Lv {b.level} · <span className="chips">{untilNext}</span>
                {!live && b.remaining?.unit === 'ms' && ' ⏸'}
              </>
            ) : (
              'Blinds'
            )}
          </div>
        </div>
      </button>
      {open && (
        <div className="absolute top-full left-0 z-50 mt-2 w-64 rounded-xl border border-line bg-surface p-3 text-sm shadow-pop animate-pop-in">
          <Row label={`Level ${b.level}`} value={`${formatChips(b.sb)} / ${formatChips(b.bb)}`} />
          {b.ante > 0 && <Row label="Ante" value={formatChips(b.ante)} />}
          {b.next ? (
            <>
              <div className="my-2 border-t border-line" />
              <Row
                label="Next level"
                value={`${formatChips(b.next.sb)} / ${formatChips(b.next.bb)}${b.next.ante ? ` (${formatChips(b.next.ante)})` : ''}`}
              />
              {untilNext && <Row label={b.remaining?.unit === 'ms' ? (live ? 'Time left' : 'Time left (paused)') : 'Left'} value={untilNext} />}
            </>
          ) : (
            <p className="mt-2 text-xs text-muted">Blinds stay fixed. The host can turn on a schedule in game settings.</p>
          )}
        </div>
      )}
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-3 py-0.5">
      <span className="text-muted">{label}</span>
      <span className="chips text-ink">{value}</span>
    </div>
  );
}

// ───────── Game ─────────

/** The game of the current hand (the next one before any deal), what follows it, and whether anything but Hold'em is set. */
function gameStatus(view: RoomView) {
  const current = view.hand?.variant ?? view.variant.next;
  const { next, handsLeft } = view.variant;
  const plain = current === 'holdem' && next === 'holdem' && handsLeft === null && isPlainHoldem(view.settings.variants);
  const limit = (view.hand?.betLimit ?? view.settings.betLimit) === 'potLimit' ? 'Pot limit' : 'No limit';
  return { current, next, handsLeft, plain, limit };
}

/** "Omaha / 6 hands left": the game being played. Opens its rules, and for the host the quick game change. */
function GameIndicator({ view, compact }: { view: RoomView; compact: boolean }) {
  const [open, setOpen, ref] = usePopover();
  // The host's popover has two pages: the game being played, and choosing another one.
  const [changing, setChanging] = useState(false);
  useEffect(() => {
    if (!open) setChanging(false);
  }, [open]);
  const { current, next, handsLeft, plain, limit } = gameStatus(view);
  const detail = next !== current ? `Next: ${variantRules(next).name}` : handsLeft !== null ? `${handsText(handsLeft)} left` : limit;
  const name = variantRules(current).name;
  return (
    // On a phone the popover spans the top bar, so it is placed against the header rather than this button.
    <div ref={ref} className={clsx('min-w-0', !compact && 'relative')}>
      <button
        type="button"
        className={clsx(
          'flex min-w-0 max-w-full items-center gap-2 overflow-hidden rounded-lg text-left',
          compact ? 'h-8 px-1.5' : 'h-9 px-2',
          plain ? 'hover:bg-surface-2' : 'border border-line bg-surface-2/70 hover:bg-surface-3',
        )}
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-label={`${name} · ${detail}. Game rules${view.you.isHost ? ' and change game' : ''}`}
        title="Game"
      >
        {!compact && !plain && <VariantCue id={current} />}
        <div className="min-w-0 leading-tight">
          <div className={clsx('truncate font-semibold', compact ? 'text-[13px]' : 'text-sm', plain ? 'text-muted' : 'text-ink')}>
            {name}
          </div>
          <div className={clsx('truncate text-[10px] font-medium', handsLeft !== null && handsLeft <= 1 ? 'text-warn' : 'text-faint')}>
            {detail}
          </div>
        </div>
      </button>
      {open && (
        <div
          className={clsx(
            'absolute top-full z-50 mt-2 rounded-xl border border-line bg-surface p-3 shadow-pop animate-pop-in',
            compact ? 'inset-x-2' : changing ? 'left-0 w-[26rem]' : 'left-0 w-[22rem]',
          )}
        >
          {changing && view.you.isHost ? (
            <ChangeGame view={view} onBack={() => setChanging(false)} onDone={() => setOpen(false)} />
          ) : (
            <>
              <GameInfo view={view} />
              {view.you.isHost ? (
                <HostGameActions view={view} onChange={() => setChanging(true)} onDone={() => setOpen(false)} />
              ) : (
                <p className="mt-3 border-t border-line pt-2.5 text-xs text-faint">Only the host can change the game.</p>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

/** What is played now and next, and the rules of every game in play. */
function GameInfo({ view }: { view: RoomView }) {
  const { current, next, handsLeft, limit } = gameStatus(view);
  const games = [...new Set<VariantId>([current, next, ...view.settings.variants])];
  const [shown, setShown] = useState<VariantId>(current);
  const r = variantRules(shown);
  return (
    <div className="text-sm">
      <Row label={view.hand ? 'This hand' : 'First hand'} value={`${variantRules(current).name}, ${limit.toLowerCase()}`} />
      {next !== current && <Row label="Next hand" value={variantRules(next).name} />}
      {!!handsLeft && <Row label="Before Hold’em" value={`${handsText(handsLeft)} left`} />}
      {view.settings.variants.length > 1 && (
        <p className="mt-1 text-xs text-muted">Dealt in turn: {view.settings.variants.map((id) => variantRules(id).name).join(', ')}.</p>
      )}

      {games.length > 1 && (
        <div className="mt-3 flex flex-wrap gap-1" role="tablist" aria-label="Rules of">
          {games.map((id) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={id === shown}
              className={clsx('btn btn-sm', id === shown ? 'btn-secondary' : 'btn-ghost')}
              onClick={() => setShown(id)}
            >
              {variantRules(id).name}
            </button>
          ))}
        </div>
      )}
      <div className="mt-3 max-h-[min(44dvh,22rem)] overflow-y-auto rounded-lg border border-line bg-bg/40 p-3">
        <VariantRulesCard id={r.id} />
      </div>
    </div>
  );
}

/** Send a game change; true when it went out. Going back to Hold'em by hand does what the end of a run does: no-limit again. */
function sendGames(variants: VariantId[], variantHands: number, done: string): boolean {
  const patch = isPlainHoldem(variants) ? { variants, variantHands, betLimit: 'noLimit' as const } : { variants, variantHands };
  if (!tableSendHost({ cmd: 'updateSettings', patch })) return false;
  useRoom.getState().toast(done, 'success');
  return true;
}

/** Under the rules of the current game: the host's way to another game. */
function HostGameActions({ view, onChange, onDone }: { view: RoomView; onChange: () => void; onDone: () => void }) {
  return (
    <div className="mt-3 border-t border-line pt-3">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn btn-primary btn-sm" onClick={onChange}>
          Change game
        </button>
        {!isPlainHoldem(view.settings.variants) && (
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => sendGames(['holdem'], 0, 'Back to Texas Hold’em from the next deal.') && onDone()}
          >
            Back to Hold’em now
          </button>
        )}
        <button
          type="button"
          className="ml-auto text-xs font-medium text-muted underline decoration-line underline-offset-2 hover:text-ink"
          onClick={() => {
            onDone();
            useUI.getState().openModal('settings');
          }}
        >
          All game settings
        </button>
      </div>
      <p className="mt-2 text-xs text-faint">Play the next few hands as another game. Each one comes with its rules.</p>
    </div>
  );
}

/** The host's shortcut: play the next N hands as another game. Every game is listed with how it is played. */
function ChangeGame({ view, onBack, onDone }: { view: RoomView; onBack: () => void; onDone: () => void }) {
  const s = view.settings;
  const [variant, setVariant] = useState<VariantId>(s.variants.find((id) => id !== 'holdem') ?? 'omaha');
  const [hands, setHands] = useState(s.variantHands || 10);
  const valid = Number.isInteger(hands) && hands >= 1 && hands <= SETTINGS_LIMITS.variantHands.max;
  const name = variantRules(variant).name;
  return (
    <div>
      <div className="flex items-center gap-1.5">
        <button type="button" className="btn btn-ghost btn-sm h-7 w-7 !p-0" onClick={onBack} aria-label="Back to the current game">
          <ArrowLeft size={15} />
        </button>
        <p className="text-sm font-semibold text-ink">Change game</p>
      </div>
      <div className="mt-2 flex items-center gap-2 text-sm text-muted">
        Play the next
        <NumberInput className="w-[4.5rem]" value={hands} onChange={setHands} invalid={!valid} ariaLabel="Number of hands" />
        hands as
      </div>
      <p className="mt-1.5 text-xs text-faint">Every game says how it is played. Scroll for more.</p>
      <VariantPicker
        className="mt-2"
        listClassName="max-h-[min(46dvh,25rem)]"
        modes={false}
        hide={['holdem']}
        value={[variant]}
        onChange={(v) => v[0] && setVariant(v[0])}
      />
      <button
        type="button"
        className="btn btn-primary mt-2.5 w-full"
        disabled={!valid}
        onClick={() => sendGames([variant], hands, `${name} for the next ${handsText(hands)}, from the next deal.`) && onDone()}
      >
        Play {valid ? handsText(hands) : 'hands'} of {name}
      </button>
      <p className="mt-1.5 text-xs text-faint">Starts with the next hand, then the table goes back to Texas Hold’em.</p>
    </div>
  );
}

// ───────── Status ─────────

export function statusInfo(view: RoomView): { text: string; tone: string; dot: string } {
  const status = tableStatus(view);
  switch (status) {
    case 'lobby':
      return { text: 'Lobby', tone: 'text-info', dot: 'bg-info' };
    case 'paused':
      return { text: 'Paused', tone: 'text-warn', dot: 'bg-warn' };
    case 'waiting':
      return { text: 'Waiting for players', tone: 'text-warn', dot: 'bg-warn' };
    case 'ended':
      return { text: 'Game over', tone: 'text-muted', dot: 'bg-faint' };
    default:
      if (view.endAfterHand) return { text: 'Ending after this hand', tone: 'text-warn', dot: 'bg-warn' };
      if (view.stopAfterHand) return { text: 'Pausing after this hand', tone: 'text-warn', dot: 'bg-warn' };
      return {
        text: view.hand ? `Hand #${view.hand.n}` : 'Running',
        tone: 'text-accent',
        dot: 'bg-accent',
      };
  }
}

function StatusPill({ view }: { view: RoomView }) {
  const info = statusInfo(view);
  return (
    <span className={clsx('pill shrink-0 whitespace-nowrap', info.tone)}>
      <span className={clsx('h-1.5 w-1.5 rounded-full', info.dot)} />
      {info.text}
    </span>
  );
}

// ───────── Host controls ─────────

function HostControls({ view, onEnd }: { view: RoomView; onEnd: () => void }) {
  const phase = view.phase;
  return (
    <div className="mr-1 flex shrink-0 items-center gap-1.5 border-r border-line pr-2.5">
      {phase === 'lobby' && (
        <button
          type="button"
          className="btn btn-primary btn-sm"
          disabled={playableCount(view) < 2}
          onClick={() => tableSendHost({ cmd: 'start' })}
        >
          <Play size={13} fill="currentColor" /> Start game
        </button>
      )}
      {phase === 'running' && (
        <>
          <label className="flex cursor-pointer items-center gap-1.5 text-xs text-muted select-none hover:text-ink" title="Pause automatically when the current hand ends">
            <input
              type="checkbox"
              className="accent-[var(--color-accent-strong)]"
              checked={view.stopAfterHand}
              onChange={(e) => tableSendHost({ cmd: 'stopAfterHand', value: e.target.checked })}
            />
            Pause after hand
          </label>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => tableSendHost({ cmd: 'pause' })}>
            <Pause size={13} fill="currentColor" /> Pause
          </button>
        </>
      )}
      {phase === 'paused' && (
        <button type="button" className="btn btn-primary btn-sm" onClick={() => tableSendHost({ cmd: 'resume' })}>
          <Play size={13} fill="currentColor" /> Resume
        </button>
      )}
      {(phase === 'running' || phase === 'paused') && (
        <button type="button" className="btn btn-ghost btn-sm hover:!text-danger" onClick={onEnd} disabled={view.endAfterHand}>
          <CircleStop size={13} /> {view.endAfterHand ? 'Ending…' : 'End'}
        </button>
      )}
      {phase === 'ended' && (
        <button type="button" className="btn btn-primary btn-sm" onClick={() => tableSendHost({ cmd: 'newGame' })}>
          <RotateCcw size={13} /> New game
        </button>
      )}
    </div>
  );
}

function MoreMenu({ view, onEnd, onRules }: { view: RoomView; onEnd: () => void; onRules: () => void }) {
  const [open, setOpen, ref] = usePopover();
  const info = statusInfo(view);
  const phase = view.phase;
  const host = view.you.isHost;
  const item = 'flex w-full items-center gap-2.5 rounded-lg px-3 py-2.5 text-left text-sm text-ink hover:bg-surface-2 disabled:opacity-45';
  const run = (fn: () => void) => () => {
    fn();
    setOpen(false);
  };
  return (
    <div ref={ref} className="relative">
      <IconButton label="More" onClick={() => setOpen(!open)} active={open}>
        <Ellipsis size={18} />
        <span className={clsx('absolute top-1.5 right-1.5 h-1.5 w-1.5 rounded-full', info.dot)} />
      </IconButton>
      {open && (
        <div className="absolute top-full right-0 z-50 mt-2 w-64 rounded-xl border border-line bg-surface p-1.5 shadow-pop animate-pop-in">
          <div className={clsx('flex items-center gap-2 px-3 pt-1.5 pb-2 text-xs font-medium', info.tone)}>
            <span className={clsx('h-1.5 w-1.5 rounded-full', info.dot)} />
            {info.text}
          </div>
          {host && (
            <div className="border-y border-line py-1">
              {phase === 'lobby' && (
                <button type="button" className={item} disabled={playableCount(view) < 2} onClick={run(() => tableSendHost({ cmd: 'start' }))}>
                  <Play size={16} /> Start game
                </button>
              )}
              {phase === 'running' && (
                <>
                  <button type="button" className={item} onClick={run(() => tableSendHost({ cmd: 'pause' }))}>
                    <Pause size={16} /> Pause now
                  </button>
                  <button
                    type="button"
                    className={item}
                    onClick={run(() => tableSendHost({ cmd: 'stopAfterHand', value: !view.stopAfterHand }))}
                  >
                    <span
                      className={clsx(
                        'flex h-4 w-4 items-center justify-center rounded border text-[10px]',
                        view.stopAfterHand ? 'border-accent bg-accent text-accent-ink' : 'border-muted',
                      )}
                    >
                      {view.stopAfterHand && '✓'}
                    </span>
                    Pause after this hand
                  </button>
                </>
              )}
              {phase === 'paused' && (
                <button type="button" className={item} onClick={run(() => tableSendHost({ cmd: 'resume' }))}>
                  <Play size={16} /> Resume
                </button>
              )}
              {(phase === 'running' || phase === 'paused') && (
                <button type="button" className={clsx(item, '!text-danger')} onClick={run(onEnd)}>
                  <CircleStop size={16} /> End game…
                </button>
              )}
              {phase === 'ended' && (
                <button type="button" className={item} onClick={run(() => tableSendHost({ cmd: 'newGame' }))}>
                  <RotateCcw size={16} /> New game
                </button>
              )}
            </div>
          )}
          <div className="pt-1">
            <button type="button" className={item} onClick={run(onRules)}>
              <BookOpen size={16} /> How to play {variantRules(gameStatus(view).current).name}
            </button>
            <button type="button" className={item} onClick={run(() => useUI.getState().openModal('settings'))}>
              <Settings size={16} /> Game settings
            </button>
            <button type="button" className={item} onClick={run(() => useUI.getState().openModal('prefs'))}>
              <SlidersHorizontal size={16} /> Preferences
            </button>
            <button type="button" className={item} onClick={run(() => navigate('/'))}>
              <LogOut size={16} /> Leave table
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
