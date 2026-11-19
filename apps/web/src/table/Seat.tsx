import type { BotLevel, Card, HandSeatView, PlayerView, RoomView, SeatRequestView } from '@pwf/shared';
import clsx from 'clsx';
import { Check, Crown, Hourglass, Moon, Plus, WifiOff, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { PlayingCard } from '../components/PlayingCard';
import { usePrefs } from '../store/prefs';
import { useUI } from '../store/ui';
import { useFx } from './fx';
import type { SeatBox, SeatMetrics } from './layout';
import { tableSend, tableSendHost } from './net';
import { Avatar } from './pieces';
import { seatInHand, winningCardSet } from './util';

interface SeatProps {
  view: RoomView;
  box: SeatBox;
  m: SeatMetrics;
  compact: boolean;
  fmt: (n: number) => string;
  /** Offset from the seat to the table centre, for the deal animation. */
  toCenter: { dx: number; dy: number };
  /** Offset from the seat centre to its bet position (in front of the seat). */
  anchor: { dx: number; dy: number };
  /** Your own seat: free width on each side of the name plate, for the tags drawn there. */
  room?: { left: number; right: number };
}

export function Seat(props: SeatProps) {
  const { view, box } = props;
  const id = view.seats[box.seat] ?? null;
  const player = id ? view.players.find((p) => p.id === id) : undefined;
  const style = { left: box.x - box.w / 2, top: box.y - box.h / 2, width: box.w, height: box.h };
  if (!player) {
    return (
      <div className="pwf-seat" style={style}>
        <EmptySeat {...props} />
      </div>
    );
  }
  return <OccupiedSeat {...props} player={player} style={style} />;
}

// ───────── Empty seat ─────────

function EmptySeat({ view, box, m, compact }: SeatProps) {
  const requests = view.seatRequests.filter((r) => r.seat === box.seat);
  const you = view.you;
  const canSit = you.seat === null && !you.seatRequested && view.phase !== 'ended';
  const plateStyle = { height: m.plateH };

  if (requests.length > 0) {
    return <RequestPlate requests={requests} view={view} m={m} compact={compact} />;
  }

  return (
    <>
      {canSit ? (
        <button
          type="button"
          className="pwf-plate pwf-seat-empty justify-center text-xs font-semibold"
          style={plateStyle}
          onClick={() => tableSend({ type: 'sit', seat: box.seat })}
          aria-label={`Sit in seat ${box.seat + 1}`}
        >
          <Plus size={compact ? 13 : 15} className="mr-1" />
          {view.settings.seatApproval && !you.isHost ? 'Request seat' : 'Sit here'}
        </button>
      ) : (
        <div className="pwf-plate pwf-seat-empty justify-center text-[11px] font-medium" style={plateStyle}>
          Seat {box.seat + 1}
        </div>
      )}
      {you.isHost && view.phase !== 'ended' && <AddBot seat={box.seat} m={m} compact={compact} side={box.side} />}
    </>
  );
}

function AddBot({ seat, m, compact, side }: { seat: number; m: SeatMetrics; compact: boolean; side: SeatBox['side'] }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener('pointerdown', close);
    return () => window.removeEventListener('pointerdown', close);
  }, [open]);
  const levels: BotLevel[] = ['easy', 'medium', 'hard'];
  const menuBelow = side === 'top';
  return (
    <div
      ref={ref}
      className="absolute left-1/2 z-20 -translate-x-1/2"
      style={{ bottom: m.plateH + (compact ? 4 : 8) }}
    >
      <button
        type="button"
        className="flex items-center gap-1 rounded-full border border-white/15 bg-black/40 px-2 py-1 text-[11px] font-semibold text-white/70 hover:border-accent hover:text-accent"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
      >
        <Plus size={11} /> Bot
      </button>
      {open && (
        <div
          className={clsx(
            'absolute left-1/2 flex -translate-x-1/2 flex-col gap-0.5 rounded-lg border border-line bg-surface p-1 shadow-pop animate-pop-in',
            menuBelow ? 'top-full mt-1' : 'bottom-full mb-1',
          )}
          role="menu"
        >
          <div className="px-2 pt-1 pb-0.5 text-[10px] font-semibold tracking-wider text-faint uppercase">Add bot</div>
          {levels.map((level) => (
            <button
              key={level}
              type="button"
              role="menuitem"
              className="rounded-md px-3 py-1.5 text-left text-xs font-medium capitalize text-ink hover:bg-surface-3"
              onClick={() => {
                tableSendHost({ cmd: 'addBot', seat, level });
                setOpen(false);
              }}
            >
              {level}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function RequestPlate({
  requests,
  view,
  m,
  compact,
}: {
  requests: SeatRequestView[];
  view: RoomView;
  m: SeatMetrics;
  compact: boolean;
}) {
  const first = requests[0]!;
  const mine = first.playerId === view.you.playerId;
  const btn = compact ? 'h-7 px-2.5' : 'h-8 px-3';
  return (
    <>
      {(view.you.isHost || mine) && (
        <div className="absolute inset-x-0 z-20 flex justify-center gap-1.5" style={{ bottom: m.plateH + (compact ? 5 : 8) }}>
          {view.you.isHost ? (
            <>
              <button
                type="button"
                className={clsx('flex items-center gap-1 rounded-full bg-accent-strong text-xs font-semibold text-accent-ink shadow-md hover:bg-accent', btn)}
                aria-label={`Approve ${first.name}`}
                title={`Let ${first.name} sit here`}
                onClick={() => tableSendHost({ cmd: 'approveSeat', playerId: first.playerId })}
              >
                <Check size={14} strokeWidth={3} />
                {!compact && 'Approve'}
              </button>
              <button
                type="button"
                className={clsx('flex items-center gap-1 rounded-full bg-surface-3 text-xs font-semibold text-muted shadow-md hover:bg-danger hover:text-white', btn)}
                aria-label={`Deny ${first.name}`}
                title="Deny"
                onClick={() => tableSendHost({ cmd: 'denySeat', playerId: first.playerId })}
              >
                <X size={14} strokeWidth={3} />
              </button>
            </>
          ) : (
            <button
              type="button"
              className={clsx('rounded-full bg-surface-3 text-xs font-semibold text-ink shadow-md hover:bg-surface-2', btn)}
              onClick={() => tableSend({ type: 'cancelSit' })}
            >
              Cancel
            </button>
          )}
        </div>
      )}
      <div
        className={clsx('pwf-plate flex-col !items-stretch justify-center leading-tight', compact ? 'px-2.5' : 'px-4')}
        style={{ height: m.plateH, borderStyle: 'dashed', borderColor: 'rgb(246 196 83 / 0.7)' }}
      >
        <div className={clsx('truncate text-center font-semibold text-ink', compact ? 'text-[11px]' : 'text-[13px]')}>{first.name}</div>
        <div className={clsx('truncate text-center text-gold', compact ? 'text-[9px]' : 'text-[11px]')}>
          {mine ? 'Waiting for host' : 'wants to sit'}
          {requests.length > 1 && ` · +${requests.length - 1} more`}
        </div>
      </div>
    </>
  );
}

// ───────── Occupied seat ─────────

function bubbleFor(hs: HandSeatView, fmt: (n: number) => string): { text: string; tone: string } | null {
  const a = hs.lastAction;
  if (!a) return null;
  if (a.allIn && a.type !== 'fold') return { text: `All-in ${fmt(a.amount)}`, tone: 'bg-danger text-white' };
  switch (a.type) {
    case 'fold':
      return { text: 'Fold', tone: 'bg-surface-3 text-muted' };
    case 'check':
      return { text: 'Check', tone: 'bg-surface-2 text-ink border border-line' };
    case 'call':
      return { text: `Call ${fmt(a.amount)}`, tone: 'bg-info text-[#04182a]' };
    case 'bet':
      return { text: `Bet ${fmt(a.amount)}`, tone: 'bg-accent-strong text-accent-ink' };
    case 'raise':
      return { text: `Raise to ${fmt(a.amount)}`, tone: 'bg-accent-strong text-accent-ink' };
    default:
      return null;
  }
}

function OccupiedSeat({
  view,
  box,
  m,
  compact,
  fmt,
  toCenter,
  anchor,
  room,
  player,
  style,
}: SeatProps & { player: PlayerView; style: CSSProperties }) {
  const hand = view.hand;
  const hs = seatInHand(hand, box.seat);
  const animations = usePrefs((p) => p.animations);
  const showHandStrength = usePrefs((p) => p.showHandStrength);
  const dealHand = useFx((s) => s.dealHand);
  const emote = useFx((s) => s.emotes[player.id]);
  const [urgent, setUrgent] = useState(false);

  const acting = hand !== null && hand.stage === 'betting' && hand.toAct === box.seat;
  const deadline = acting ? hand.actionDeadline : null;
  const totalMs = acting ? hand.actionTotalMs : null;
  const complete = hand?.stage === 'complete';
  const showdownish = hand?.stage === 'showdown' || complete;
  const winSet = winningCardSet(hand);
  const won = hs && complete ? hs.won : 0;
  const folded = hs?.folded ?? false;
  const cards = hs?.cards ?? null;
  const bothVisible = cards !== null && cards[0] !== null && cards[1] !== null;
  const isHost = player.id === view.hostId;
  const disconnected = !player.connected && !player.isBot;
  const busted = player.status === 'busted' || (player.stack === 0 && !hs);
  const away = player.status === 'away';
  const liveHand = hand !== null && hand.stage !== 'complete';
  const canRestock =
    view.you.isHost && view.settings.rebuy === 'host' && view.phase !== 'ended' && player.stack === 0 && !(liveHand && hs);

  // Once cards are on their backs (runout, showdown) the hand and its odds replace the action bubble.
  const revealing = showdownish || hand?.stage === 'runout' || hand?.stage === 'ritVote';
  const bubble = hs && !revealing ? bubbleFor(hs, fmt) : null;
  // `handDesc` is for the first board only; after a run-twice, name the hands that actually won.
  const wonWith =
    complete && hand && hand.boards.length > 1 && hand.results
      ? [...new Set(hand.results.filter((r) => r.handDesc && r.winners.some((w) => w.seat === box.seat)).map((r) => r.handDesc!))]
      : [];
  const desc =
    hs?.handDesc && bothVisible && !folded && revealing ? (wonWith.length > 0 ? wonWith.join(' · ') : hs.handDesc) : null;
  const equity = hs?.equity != null && !complete && !folded ? Math.round(hs.equity * 100) : null;
  // Your action bubble goes beside your plate (right, else left), or above it like everyone else's when neither side has room.
  const roomL = room?.left ?? Infinity;
  const roomR = room?.right ?? Infinity;
  const bubbleNeed = compact ? 80 : 110;
  const bubbleSide: 'left' | 'right' | null = !box.hero ? null : roomR >= bubbleNeed ? 'right' : roomL >= bubbleNeed ? 'left' : null;
  // Your hand strength goes on the other side of the plate, or stacked under the bubble when only one side has room.
  const other = bubbleSide === 'right' ? 'left' : 'right';
  const descSide: 'left' | 'right' | null = bubbleSide
    ? (other === 'left' ? roomL : roomR) >= 64
      ? other
      : bubbleSide
    : roomL >= 64
      ? 'left'
      : roomR >= 64
        ? 'right'
        : null;
  // Your seat on a phone's long side has its bet under the plate, right beside the board.
  const underPlate = box.hero && Math.abs(box.nx) > 0.7 && anchor.dy > box.h / 2;
  const stacked = bubbleSide !== null && descSide === bubbleSide && bubble !== null;
  const heroDesc = box.hero && showHandStrength && hs?.handDesc && !revealing && !folded && descSide ? hs.handDesc : null;
  // Beside the plate: the whole plate height, or one half of it each when stacked.
  const besideStyle = (side: 'left' | 'right', half: 'top' | 'bottom' | null): CSSProperties => ({
    ...(side === 'right' ? { left: box.w + 8 } : { right: box.w + 8 }),
    bottom: half === 'top' ? m.plateH / 2 : 0,
    height: half ? m.plateH / 2 : m.plateH,
  });

  const animateDeal = animations && hand !== null && dealHand === hand.n;
  const nameSize = compact ? 'text-[11px]' : box.hero ? 'text-[13px]' : 'text-xs';
  const stackSize = compact ? 'text-[12px]' : box.hero ? 'text-base' : 'text-sm';

  const cardW = { xs: 26, sm: 34, md: 46, lg: 60, xl: 78 }[m.card];
  // Face-up cards of other players sit side by side so both can be read; face-down ones overlap.
  const overlap = box.hero ? Math.round(cardW * 0.12) : bothVisible ? -3 : Math.round(cardW * 0.42);

  return (
    <div
      className="pwf-seat cursor-pointer"
      style={style}
      data-folded={folded}
      data-away={away || busted}
      onClick={() => useUI.getState().focusPlayer(player.id)}
      role="button"
      tabIndex={-1}
      aria-label={`${player.name}, ${fmt(player.stack)} chips`}
    >
      {/* Hole cards */}
      {cards && (
        <div className="absolute inset-x-0 top-0 flex justify-center" style={{ height: m.cardH }}>
          {cards.map((card, i) => {
            const rot = box.hero ? (i === 0 ? -3 : 3) : bothVisible ? 0 : i === 0 ? -6 : 6;
            const highlight = card !== null && winSet?.has(card as Card) === true;
            const dimmed = folded || (winSet !== null && card !== null && !highlight) || (complete && winSet !== null && card === null);
            return (
              <motion.div
                key={`${hand?.n ?? 0}-${i}`}
                style={{ marginLeft: i === 0 ? 0 : -overlap, transformOrigin: 'bottom center', zIndex: i }}
                initial={animateDeal ? { opacity: 0, x: toCenter.dx * 0.8, y: toCenter.dy * 0.8, scale: 0.4, rotate: 0 } : false}
                animate={{ opacity: 1, x: 0, y: 0, scale: 1, rotate: rot }}
                transition={{ duration: 0.32, ease: 'easeOut', delay: animateDeal ? box.slot * 0.05 + i * 0.22 : 0 }}
              >
                <PlayingCard card={card} size={m.card} dimmed={dimmed} highlight={highlight} />
              </motion.div>
            );
          })}
        </div>
      )}

      {/* Result: chips won and the hand, placed in front of the seat where its bet would be */}
      <AnimatePresence>
        {(won > 0 || desc || equity !== null) && (
          <motion.div
            key={`result-${hand?.n}`}
            initial={animations ? { opacity: 0, scale: 0.7 } : false}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0 }}
            className={clsx(
              'pointer-events-none absolute z-30 flex flex-col gap-0.5',
              underPlate ? (box.nx > 0 ? 'items-start' : 'items-end') : 'items-center',
            )}
            // Your own result grows away from your seat, so it never covers your cards. On a phone's side seat
            // it goes under your plate, within the seat's width, to keep clear of the board.
            style={
              underPlate
                ? { top: box.h + (compact ? 10 : 14), ...(box.nx > 0 ? { left: 0 } : { right: 0 }), width: box.w }
                : {
                    left: box.w / 2 + anchor.dx - (box.hero ? box.nx * 10 : 0),
                    // (Not pulled in under a top seat, where the "You" tag hangs below the plate.)
                    top: box.h / 2 + anchor.dy - (box.hero && box.ny < 0.5 ? box.ny * 10 : 0),
                    x: box.hero && Math.abs(box.nx) > 0.7 ? (box.nx > 0 ? '0%' : '-100%') : '-50%',
                    y: box.hero && Math.abs(box.nx) <= 0.7 ? (box.ny < 0 ? '-100%' : '0%') : '-50%',
                  }
            }
          >
            {won > 0 && (
              <div className={clsx('pwf-bubble chips bg-gold text-black', compact ? 'px-2 py-0.5 text-xs' : 'px-2.5 py-0.5 text-sm')}>
                +{fmt(won)}
              </div>
            )}
            {equity !== null && (
              <div
                className={clsx(
                  'pwf-bubble chips border border-white/15 bg-black/80 text-ink',
                  compact ? 'px-1.5 py-0.5 text-[10px]' : 'px-2 py-0.5 text-xs',
                )}
              >
                {equity}%
              </div>
            )}
            {desc && (
              <div
                className={clsx(
                  'pwf-bubble max-w-[200px]',
                  underPlate ? 'text-center leading-tight' : 'truncate',
                  compact ? 'max-w-[150px] px-1.5 py-0.5 text-[10px]' : 'px-2.5 py-0.5 text-[11px]',
                  won > 0 ? 'border border-gold/60 bg-black/80 text-gold' : 'border border-white/10 bg-black/75 text-ink',
                )}
                style={underPlate ? { whiteSpace: 'normal', borderRadius: 10 } : undefined}
              >
                {desc}
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>
      {heroDesc && (
        <div
          className={clsx(
            'pointer-events-none absolute z-20 flex',
            stacked ? 'items-start pt-px' : 'items-center',
            descSide === 'left' ? 'justify-end' : 'justify-start',
          )}
          style={besideStyle(descSide!, stacked ? 'bottom' : null)}
        >
          <div
            className={clsx(
              'pwf-bubble truncate border border-white/10 bg-black/65 font-semibold text-ink',
              compact ? 'max-w-[110px] px-2 py-0.5 text-[10px]' : 'max-w-[220px] px-2.5 py-1 text-xs',
            )}
            style={room ? { maxWidth: Math.min(descSide === 'left' ? room.left : room.right, compact ? 110 : 220) } : undefined}
            title={heroDesc}
          >
            {heroDesc}
          </div>
        </div>
      )}

      {/* Name plate */}
      <div
        className={clsx('pwf-plate z-10', compact ? 'gap-1.5 pl-1 pr-2' : 'gap-2 pl-1.5 pr-3')}
        style={{ height: m.plateH }}
        data-acting={acting}
        data-urgent={acting && urgent}
        data-winner={won > 0}
        data-hero={box.hero}
      >
        {box.hero && (
          <span className={clsx('pwf-you-tag', compact ? 'text-[8px]' : 'text-[9px]')} aria-hidden="true">
            You
          </span>
        )}
        <Avatar
          playerId={player.id}
          name={player.name}
          isBot={player.isBot}
          size={m.avatar}
          deadline={deadline}
          totalMs={totalMs}
          onUrgent={setUrgent}
        />
        <div className="min-w-0 flex-1 leading-tight">
          <div className={clsx('flex min-w-0 items-center gap-1 font-medium text-muted', nameSize)}>
            {isHost && <Crown size={compact ? 10 : 12} className="shrink-0 text-gold" aria-label="Host" />}
            <span className="truncate" title={player.name}>
              {player.name}
            </span>
            {disconnected && <WifiOff size={compact ? 10 : 12} className="shrink-0 text-warn" aria-label="Disconnected" />}
          </div>
          <div className={clsx('chips truncate', stackSize, busted ? 'text-danger' : 'text-ink')}>
            {busted ? (player.place ? `Out · #${player.place}` : 'Busted') : hs?.allIn && player.stack === 0 ? 'All-in' : fmt(player.stack)}
          </div>
        </div>
        {!compact && view.settings.turnTimeSec > 0 && player.timeChips > 0 && !player.isBot && (
          <div className="flex shrink-0 items-center gap-0.5 text-[10px] text-faint" title={`${player.timeChips} time chips`}>
            <Hourglass size={10} />
            {player.timeChips}
          </div>
        )}
      </div>

      {canRestock && (
        <div
          className={clsx(
            'absolute inset-x-0 z-30 flex',
            compact && box.side === 'left' ? 'justify-start' : compact && box.side === 'right' ? 'justify-end' : 'justify-center',
          )}
          style={{ bottom: m.plateH + (compact ? 4 : 8) }}
        >
          <button
            type="button"
            className={clsx(
              'flex items-center gap-1 rounded-full bg-gold font-semibold whitespace-nowrap text-black shadow-md hover:brightness-110',
              compact ? 'h-8 px-2.5 text-[11px]' : 'h-9 px-3.5 text-[13px]',
            )}
            aria-label={`Restock ${player.name} with ${fmt(view.settings.rebuyAmount)}`}
            title={`Give ${player.name} ${fmt(view.settings.rebuyAmount)} chips`}
            onClick={(e) => {
              e.stopPropagation();
              tableSendHost({ cmd: 'restock', playerId: player.id });
            }}
          >
            {!compact && <Plus size={14} strokeWidth={3} />}
            Restock <span className="chips">{fmt(view.settings.rebuyAmount)}</span>
          </button>
        </div>
      )}

      {/* Action bubble or away marker: just above the plate (beside it for your own seat) */}
      <div
        className={clsx(
          'pointer-events-none absolute z-20 flex',
          !bubbleSide ? 'inset-x-0 justify-center' : stacked ? 'items-end pb-px' : 'items-center',
          bubbleSide === 'left' && 'justify-end',
        )}
        style={bubbleSide ? besideStyle(bubbleSide, stacked ? 'top' : null) : { bottom: m.plateH + 2 }}
      >
        <AnimatePresence mode="popLayout">
          {bubble ? (
            <motion.div
              key={`${hand?.n}-${hand?.street}-${bubble.text}`}
              initial={animations ? { opacity: 0, scale: 0.5, y: 4 } : false}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.8 }}
              transition={{ type: 'spring', stiffness: 520, damping: 26 }}
              className={clsx('pwf-bubble chips', compact ? 'px-1.5 py-0.5 text-[10px]' : 'px-2.5 py-0.5 text-xs', bubble.tone)}
            >
              {bubble.text}
            </motion.div>
          ) : away && !hs ? (
            <div className={clsx('pwf-bubble flex items-center gap-1 bg-surface-3 text-muted', compact ? 'px-1.5 py-0.5 text-[10px]' : 'px-2 py-0.5 text-[11px]')}>
              <Moon size={compact ? 9 : 11} /> Away
            </div>
          ) : player.leaving ? (
            <div className={clsx('pwf-bubble bg-surface-3 text-warn', compact ? 'px-1.5 py-0.5 text-[10px]' : 'px-2 py-0.5 text-[11px]')}>Leaving</div>
          ) : player.waitingForBigBlind && !hs ? (
            <div
              className={clsx('pwf-bubble flex items-center gap-1 bg-surface-3 text-muted', compact ? 'px-1.5 py-0.5 text-[10px]' : 'px-2 py-0.5 text-[11px]')}
              title="Dealt in when the big blind reaches this seat"
            >
              <Hourglass size={compact ? 9 : 11} /> Waiting for BB
            </div>
          ) : null}
        </AnimatePresence>
      </div>

      {/* Emote */}
      <AnimatePresence>
        {emote && (
          <motion.div
            key={emote.id}
            initial={animations ? { opacity: 0, scale: 0.3, y: 10 } : false}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.6, y: -10 }}
            transition={{ type: 'spring', stiffness: 420, damping: 20 }}
            className="pointer-events-none absolute left-1/2 z-40 -translate-x-1/2 drop-shadow-[0_4px_10px_rgb(0_0_0/0.6)]"
            // Above the seat, but never above the top of the table area.
            style={{ top: Math.max(compact ? -4 : -10, 2 - (box.y - box.h / 2)), fontSize: compact ? 30 : 40, lineHeight: 1 }}
          >
            {emote.emoji}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
