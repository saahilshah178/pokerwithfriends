import type { BotLevel, Card, ChoiceKind, HandSeatView, PlayerView, RoomView, SeatRequestView } from '@pwf/shared';
import { variantRules } from '@pwf/shared';
import clsx from 'clsx';
import { Check, Crown, Eye, Hourglass, Moon, Plus, WifiOff, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { PlayingCard } from '../components/PlayingCard';
import type { CardSize } from '../components/PlayingCard';
import { usePrefs } from '../store/prefs';
import { useUI } from '../store/ui';
import { useFx } from './fx';
import { useChoicePick } from './choice';
import type { SeatBox, SeatMetrics } from './layout';
import { CARD_WIDTH, heroStep } from './layout';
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

const DECIDING: Record<ChoiceKind, string> = { discard: 'Discarding', expose: 'Choosing', redraw: 'Deciding' };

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
  // Everyone with a decision to make (discard, expose, redraw) decides at once, each on the same clock.
  const choice = hand?.stage === 'choice' ? hand.choice : null;
  const deciding = choice !== null && choice.pending.includes(box.seat);
  const decided = choice !== null && !deciding && !!hs?.cards && !hs.folded;
  const deadline = acting ? hand.actionDeadline : deciding ? choice.deadline : null;
  const totalMs = acting ? hand.actionTotalMs : deciding ? choice.totalMs : null;
  const complete = hand?.stage === 'complete';
  const showdownish = hand?.stage === 'showdown' || complete;
  const winSet = winningCardSet(hand);
  const won = hs && complete ? hs.won : 0;
  const folded = hs?.folded ?? false;
  const cards = hs?.cards ?? null;
  const allVisible = cards !== null && cards.every((c) => c !== null);
  const exposed = !box.hero && !allVisible && cards !== null && cards.some((c) => c !== null);
  const handW = cards ? CARD_WIDTH[m.card] * (1 + (cards.length - 1) * opponentStep(cards.length, 'some', CARD_WIDTH[m.card], box.w)) : 0;
  const doubleBoard = hand !== null && variantRules(hand.variant).boards > 1;
  const isHost = player.id === view.hostId;
  const disconnected = !player.connected && !player.isBot;
  const busted = player.status === 'busted' || (player.stack === 0 && !hs);
  const away = player.status === 'away';
  const liveHand = hand !== null && hand.stage !== 'complete';
  const canRestock =
    view.you.isHost && view.settings.rebuy === 'host' && view.phase !== 'ended' && player.stack === 0 && !(liveHand && hs);

  // Once cards are on their backs (runout, showdown) the hand and its odds replace the action bubble.
  const revealing = showdownish || hand?.stage === 'runout' || hand?.stage === 'ritVote';
  const bubble = hs && !revealing && !choice ? bubbleFor(hs, fmt) : null;
  // After a run-twice `handDesc` is for the first board only, so name the hands that actually won.
  // (In Double Board it already names the hand on each board.)
  const wonWith =
    complete && hand && hand.boards.length > 1 && !doubleBoard && hand.results
      ? [...new Set(hand.results.filter((r) => r.handDesc && r.winners.some((w) => w.seat === box.seat)).map((r) => r.handDesc!))]
      : [];
  const desc =
    hs?.handDesc && allVisible && !folded && revealing ? (wonWith.length > 0 ? wonWith.join(' · ') : hs.handDesc) : null;
  const pick = useChoicePick((s) => (box.hero && hand && choice && s.hand === hand.n && s.kind === choice.kind ? s : null));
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
  // At the top or bottom of the felt the bubble points at the board: both boards share one row so it stays clear of the pot.
  const descRow = doubleBoard && Math.abs(box.nx) < 0.5;
  const stacked = bubbleSide !== null && descSide === bubbleSide && bubble !== null;
  const heroDesc = box.hero && showHandStrength && hs?.handDesc && !revealing && !folded && descSide ? hs.handDesc : null;
  // Beside the plate: the whole plate height, or one half of it each when stacked.
  const besideStyle = (side: 'left' | 'right', half: 'top' | 'bottom' | null): CSSProperties => ({
    ...(side === 'right' ? { left: box.w + 8 } : { right: box.w + 8 }),
    bottom: half === 'top' ? m.plateH / 2 : 0,
    height: half ? m.plateH / 2 : m.plateH,
  });

  const animateDeal = animations && hand !== null && dealHand === hand.n;
  const redeal = useFx((s) => s.redeals[box.seat] ?? 0);
  // A seat at the bottom of the table has its bet just above its cards.
  const betAbove = anchor.dy < 0 && Math.abs(anchor.dx) < box.w / 2 + 30;
  const nameSize = compact ? 'text-[11px]' : box.hero ? 'text-[13px]' : 'text-xs';
  const stackSize = compact ? 'text-[12px]' : box.hero ? 'text-base' : 'text-sm';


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
      <HoleCards
        cards={cards ?? []}
        hero={box.hero}
        size={m.card}
        height={m.cardH}
        boxW={box.w}
        handN={hand?.n ?? 0}
        redeal={redeal}
        dealing={animateDeal}
        slot={box.slot}
        toCenter={toCenter}
        folded={folded}
        complete={complete}
        winSet={winSet}
        shown={box.hero ? view.you.shownCards : []}
        marks={new Map((pick?.cards ?? []).map((i) => [i, pick!.kind === 'expose' ? 'expose' : 'discard'] as const))}
        liftRoom={betAbove ? Math.max(0, -box.h / 2 - (anchor.dy + (compact ? 9 : 12)) - 2) : Infinity}
      />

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
                style={descRow ? { maxWidth: 280 } : underPlate || doubleBoard ? { whiteSpace: 'normal', borderRadius: 10 } : undefined}
              >
                <HandDesc text={desc} perBoard={doubleBoard} inline={descRow} />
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
            <HandDesc text={heroDesc} perBoard={doubleBoard} />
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
          !bubbleSide ? (exposed ? '' : 'inset-x-0 justify-center') : stacked ? 'items-end pb-px' : 'items-center',
          bubbleSide === 'left' && 'justify-end',
        )}
        style={
          bubbleSide
            ? besideStyle(bubbleSide, stacked ? 'top' : null)
            : exposed
              ? // Beside a forced face-up card (Face-Up Hold'em) rather than over it, on the side towards the table's middle.
                { bottom: m.plateH + 2, ...(box.nx < -0.3 ? { right: box.w / 2 + handW / 2 + 3 } : { left: box.w / 2 + handW / 2 + 3 }) }
              : { bottom: m.plateH + 2 }
        }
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
          ) : deciding ? (
            <motion.div
              key={`deciding-${hand?.n}`}
              initial={animations ? { opacity: 0, scale: 0.5, y: 4 } : false}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.8 }}
              className={clsx(
                'pwf-bubble flex items-center gap-1 border border-white/15 bg-black/75 text-ink',
                compact ? 'px-1.5 py-0.5 text-[10px]' : 'px-2.5 py-0.5 text-xs',
              )}
            >
              <Hourglass size={compact ? 9 : 11} className="pwf-urgent-text text-gold" />
              {DECIDING[choice.kind]}…
            </motion.div>
          ) : decided ? (
            <motion.div
              key={`decided-${hand?.n}`}
              initial={animations ? { opacity: 0, scale: 0.5 } : false}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.8 }}
              className={clsx('pwf-bubble flex items-center gap-1 bg-surface-3 text-muted', compact ? 'px-1.5 py-0.5 text-[10px]' : 'px-2 py-0.5 text-[11px]')}
            >
              <Check size={compact ? 9 : 11} strokeWidth={3} /> Ready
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

// ───────── Hole cards ─────────

/**
 * Gap between neighbouring hole cards of another player, as a fraction of the
 * card width. Face-down cards only need to show how many there are; face-up
 * ones (a showdown) keep each card's corner readable, side by side when there
 * is room.
 */
function opponentStep(count: number, faceUp: 'none' | 'some' | 'all', cardW: number, boxW: number): number {
  const down = count <= 2 ? 0.58 : count === 3 ? 0.42 : count === 4 ? 0.34 : 0.3;
  if (faceUp === 'none' || count < 2) return down;
  // A forced face-up card (Face-Up Hold'em) is drawn on top of the backs, so it only needs a little more room.
  if (faceUp === 'some') return Math.max(down, 0.62);
  const sideBySide = 1 + 3 / cardW;
  return Math.min(sideBySide, Math.max(0.55, (boxW + 16 - cardW) / ((count - 1) * cardW)));
}

/** Your pick in a discard or expose decision, shown on the cards at your seat too. */
export type CardMark = 'discard' | 'expose';

interface HoleCardsProps {
  cards: (Card | null)[];
  hero: boolean;
  size: CardSize;
  height: number;
  boxW: number;
  handN: number;
  /** Changes when the seat swaps its cards for new ones (Hollywood), so they are dealt again. */
  redeal: number;
  /** The hand was just dealt: cards fly in from the middle, seat by seat. */
  dealing: boolean;
  slot: number;
  toCenter: { dx: number; dy: number };
  folded: boolean;
  complete: boolean;
  winSet: Set<Card> | null;
  /** Your own cards the table can see (Face-Up Hold'em, or shown after the hand). */
  shown: boolean[];
  marks: Map<number, CardMark>;
  /** How far a card may rise above the seat before it reaches the seat's own bet. */
  liftRoom: number;
}

/**
 * Any number of hole cards, fanned around the seat's centre. Cards are placed
 * by offset rather than by flow so that when one is thrown away the others
 * slide together while it flies to the middle of the table.
 */
function HoleCards(p: HoleCardsProps) {
  const animations = usePrefs((s) => s.animations);
  const n = p.cards.length;
  const w = CARD_WIDTH[p.size];
  const faceUp = p.cards.every((c) => c !== null) ? 'all' : p.cards.some((c) => c !== null) ? 'some' : 'none';
  const step = w * (p.hero ? heroStep(n) : opponentStep(n, faceUp, w, p.boxW));
  const mid = (n - 1) / 2;
  // Cards that arrive after this hand's first render are a redraw, not the deal: no seat-by-seat delay.
  const rendered = useRef<number | null>(null);
  const firstRender = rendered.current !== p.handN;
  useEffect(() => {
    rendered.current = p.handN;
  }, [p.handN]);

  return (
    <div className="pointer-events-none absolute inset-x-0 top-0" style={{ height: p.height }}>
      <AnimatePresence initial={p.dealing && animations}>
        {p.cards.map((card, i) => {
          const off = i - mid;
          const up = card !== null;
          const fanned = p.hero || faceUp !== 'all';
          const rot = !fanned ? 0 : p.hero ? off * (n <= 2 ? 6 : 4) : off * (n <= 2 ? 12 : 6);
          // A gentle arc: outer cards sit a little lower.
          const arc = !fanned || n <= 2 ? 0 : off * off * (p.hero ? 1.6 : 1);
          // Another player's forced face-up card stands up out of the hand, clear of the action bubble.
          const lift = !p.hero && faceUp === 'some' && up ? Math.round(Math.min(p.height * 0.3, p.liftRoom)) : 0;
          const mark = p.marks.get(i);
          const highlight = up && p.winSet?.has(card) === true;
          const dimmed =
            p.folded || mark === 'discard' || (p.winSet !== null && up && !highlight) || (p.complete && p.winSet !== null && !up);
          // Your own cards keep their identity by value, so the right one leaves on a discard; others by position.
          const key = `${p.handN}-${p.redeal}-${p.hero && up ? card : i}`;
          return (
            <motion.div
              key={key}
              className="absolute top-0"
              style={{
                left: '50%',
                marginLeft: -w / 2,
                transformOrigin: 'bottom center',
                zIndex: !p.hero && faceUp === 'some' && up ? n + i : i,
              }}
              initial={animations ? { opacity: 0, x: p.toCenter.dx * 0.8, y: p.toCenter.dy * 0.8, scale: 0.4, rotate: 0 } : false}
              animate={{ opacity: 1, x: off * step, y: arc - lift + (mark === 'discard' ? 8 : mark === 'expose' ? -8 : 0), scale: 1, rotate: lift ? 0 : rot }}
              exit={
                animations
                  ? { opacity: 0, x: p.toCenter.dx * 0.45, y: p.toCenter.dy * 0.45, scale: 0.5, rotate: rot * 3, transition: { duration: 0.45, ease: 'easeIn' } }
                  : { opacity: 0, transition: { duration: 0 } }
              }
              transition={{
                duration: 0.32,
                ease: 'easeOut',
                delay: !firstRender ? 0.25 + i * 0.1 : p.dealing ? p.slot * 0.05 + i * (n > 2 ? 0.14 : 0.22) : 0,
              }}
            >
              <FlipCard card={card} size={p.size} dimmed={dimmed} highlight={highlight || mark === 'expose'} />
              {/* Which of your cards the table can see, unless it sees them all. */}
              {p.hero && p.shown[i] && !p.shown.every(Boolean) && (
                <span
                  className="absolute top-1 right-1 flex h-[18px] w-[18px] items-center justify-center rounded-full bg-gold text-black shadow"
                  title="Everyone can see this card"
                  aria-label="Face up for everyone"
                >
                  <Eye size={11} strokeWidth={2.5} />
                </span>
              )}
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
}

/** A card that turns over when it goes from face down to face up (a show, or a forced face-up card). */
function FlipCard({ card, size, dimmed, highlight }: { card: Card | null; size: CardSize; dimmed: boolean; highlight: boolean }) {
  const animations = usePrefs((s) => s.animations);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
  }, []);
  return (
    <motion.div
      key={card ?? 'down'}
      initial={animations && mounted.current && card !== null ? { rotateY: 90, scale: 1.1 } : false}
      animate={{ rotateY: 0, scale: 1 }}
      transition={{ duration: 0.3, ease: 'easeOut' }}
      style={{ transformPerspective: 600 }}
    >
      <PlayingCard card={card} size={size} dimmed={dimmed} highlight={highlight} />
    </motion.div>
  );
}

/** A hand description; in Double Board ("Flush · Two Pair") one line per board, numbered like the boards. */
function HandDesc({ text, perBoard, inline = false }: { text: string; perBoard: boolean; inline?: boolean }) {
  const parts = perBoard ? text.split(' · ') : [text];
  if (parts.length < 2) return <>{text}</>;
  return (
    <span className={clsx('flex py-px', inline ? 'items-center gap-2' : 'flex-col gap-px')}>
      {parts.map((part, b) => (
        <span key={b} className="flex items-center gap-1 truncate">
          <span className="flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full bg-white/15 text-[9px] leading-none">{b + 1}</span>
          <span className="truncate">{part}</span>
        </span>
      ))}
    </span>
  );
}
