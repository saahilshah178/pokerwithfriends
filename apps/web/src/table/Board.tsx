import type { Card, HandView, RoomView } from '@pwf/shared';
import clsx from 'clsx';
import { Rabbit } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import type { CardSize } from '../components/PlayingCard';
import { PlayingCard } from '../components/PlayingCard';
import { formatCountdown, useServerNow } from '../lib/time';
import { usePrefs } from '../store/prefs';
import { CARD_WIDTH, cardHeight } from './layout';
import { ChipStack } from './pieces';
import { handLive, resultLines, winningCardsForBoard } from './util';

/** Height of the board block (one or two rows of cards). */
export function boardBlockHeight(hand: HandView | null, size: CardSize, compact: boolean): number {
  const rows = hand && hand.boards.length > 1 ? 2 : 1;
  return rows * cardHeight(size) + (rows - 1) * (compact ? 6 : 10);
}

interface CenterProps {
  view: RoomView;
  size: CardSize;
  compact: boolean;
  width: number;
  fmt: (n: number) => string;
}

/** Community cards with the pot above and the result below. Centred on its own position. */
export function Center({ view, size, compact, width, fmt }: CenterProps) {
  const hand = view.hand;
  if (!hand) return null;
  const twoBoards = hand.boards.length > 1;
  const boards = hand.boards.length > 0 ? hand.boards : [[]];
  const gap = compact ? 6 : 10;

  return (
    <div className="relative flex flex-col items-center" style={{ width, gap }}>
      <Pot view={view} hand={hand} compact={compact} fmt={fmt} />
      {boards.map((cards, b) => (
        <BoardRow
          key={b}
          hand={hand}
          index={b}
          cards={cards}
          rabbit={b === 0 && !twoBoards ? hand.rabbit : null}
          size={size}
          label={twoBoards ? String(b + 1) : null}
          compact={compact}
        />
      ))}
      <Below view={view} hand={hand} compact={compact} fmt={fmt} width={width} />
    </div>
  );
}

function Pot({ view, hand, compact, fmt }: { view: RoomView; hand: HandView; compact: boolean; fmt: (n: number) => string }) {
  if (hand.totalPot <= 0) return null;
  const complete = hand.stage === 'complete';
  const potsShown = hand.pots.length > 1 && !complete;
  return (
    <div className="absolute bottom-full flex flex-col items-center" style={{ marginBottom: compact ? 6 : 10 }}>
      {potsShown && (
        <div className={clsx('mb-1 flex flex-wrap justify-center gap-1', compact ? 'text-[10px]' : 'text-[11px]')}>
          {hand.pots.map((p, i) => (
            <span key={i} className="chips rounded-full bg-black/35 px-2 py-0.5 text-white/80">
              {i === 0 ? 'Main' : `Side ${i}`} {fmt(p.amount)}
            </span>
          ))}
        </div>
      )}
      <div
        className={clsx(
          'flex items-center gap-1.5 rounded-full bg-black/45 font-semibold text-white shadow-md',
          compact ? 'py-0.5 pr-2.5 pl-1 text-xs' : 'py-1 pr-3.5 pl-1.5 text-sm',
          complete && 'opacity-60',
        )}
        data-pot
      >
        <ChipStack amount={hand.totalPot} bb={hand.bb || view.blinds.bb} size={compact ? 13 : 16} />
        <span className="text-white/60">Pot</span>
        <span className="chips">{fmt(hand.totalPot)}</span>
      </div>
    </div>
  );
}

function BoardRow({
  hand,
  index,
  cards,
  rabbit,
  size,
  label,
  compact,
}: {
  hand: HandView;
  index: number;
  cards: Card[];
  rabbit: Card[] | null;
  size: CardSize;
  label: string | null;
  compact: boolean;
}) {
  const animations = usePrefs((p) => p.animations);
  const seen = useRef(cards.length);
  const base = seen.current;
  useEffect(() => {
    seen.current = cards.length;
  }, [cards.length]);

  const winners = winningCardsForBoard(hand, index);
  const live = handLive(hand);
  const gap = size === 'xs' ? 3 : compact ? 4 : 6;
  const w = CARD_WIDTH[size];
  const h = cardHeight(size);
  const rabbitCards = rabbit ?? [];
  const slots = 5 - cards.length - rabbitCards.length;

  return (
    <div className="relative flex items-center" style={{ gap }}>
      {label && (
        <span
          className="absolute top-1/2 flex -translate-y-1/2 items-center justify-center rounded-full bg-black/45 text-[10px] font-bold text-white/70"
          style={{ right: `calc(100% + ${compact ? 4 : 8}px)`, width: compact ? 16 : 20, height: compact ? 16 : 20 }}
          title={`Board ${label}`}
        >
          {label}
        </span>
      )}
      <AnimatePresence initial={false}>
        {cards.map((card, i) => {
          const highlight = winners?.has(card) === true;
          return (
            <motion.div
              key={`${hand.n}-${i}-${card}`}
              initial={animations ? { opacity: 0, rotateY: 90, y: -8, scale: 0.9 } : false}
              animate={{ opacity: 1, rotateY: 0, y: 0, scale: 1 }}
              exit={{ opacity: 0, transition: { duration: 0.15 } }}
              transition={{ duration: 0.28, ease: 'easeOut', delay: Math.max(0, i - base) * 0.12 }}
              style={{ transformPerspective: 600 }}
            >
              <PlayingCard card={card} size={size} highlight={highlight} dimmed={winners !== null && !highlight} />
            </motion.div>
          );
        })}
        {rabbitCards.map((card, i) => (
          <motion.div
            key={`rabbit-${hand.n}-${i}-${card}`}
            className="relative"
            initial={animations ? { opacity: 0, y: -8 } : false}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.25, delay: i * 0.12 }}
            title="Rabbit hunt: would have come"
          >
            <PlayingCard card={card} size={size} className="pwf-rabbit" />
            {i === 0 && (
              <span className="absolute -top-2 -right-2 flex h-5 w-5 items-center justify-center rounded-full bg-surface-3 text-ink shadow">
                <Rabbit size={12} />
              </span>
            )}
          </motion.div>
        ))}
      </AnimatePresence>
      {live &&
        Array.from({ length: Math.max(0, slots) }, (_, i) => (
          <div
            key={`slot-${i}`}
            className="shrink-0 border border-white/10 bg-black/10"
            style={{ width: w, height: h, borderRadius: Math.max(3, w * 0.12) }}
          />
        ))}
    </div>
  );
}

function Below({
  view,
  hand,
  compact,
  fmt,
  width,
}: {
  view: RoomView;
  hand: HandView;
  compact: boolean;
  fmt: (n: number) => string;
  width: number;
}) {
  const ticking = hand.stage === 'ritVote' || (hand.stage === 'complete' && view.nextHandAt !== null);
  const now = useServerNow(ticking ? 250 : null);
  const text = compact ? 'text-[11px]' : 'text-[13px]';
  let content: ReactNode = null;

  if (hand.stage === 'ritVote' && hand.ritVote) {
    const nameAt = (seat: number) => {
      const id = hand.seats.find((s) => s.seat === seat)?.playerId;
      return view.players.find((p) => p.id === id)?.name ?? `Seat ${seat + 1}`;
    };
    content = (
      <div className={clsx('flex flex-col items-center gap-1', text)}>
        <div className="font-semibold text-white">
          Run it twice? <span className="chips text-white/60">{formatCountdown(hand.ritVote.deadline - now)}</span>
        </div>
        <div className="flex flex-wrap justify-center gap-1">
          {hand.ritVote.votes.map((v) => (
            <span
              key={v.seat}
              className={clsx(
                'rounded-full px-2 py-0.5 text-[11px] font-medium',
                v.agree === null ? 'bg-black/35 text-white/70' : v.agree ? 'bg-accent-strong/80 text-accent-ink' : 'bg-danger/80 text-white',
              )}
            >
              {nameAt(v.seat)} {v.agree === null ? '…' : v.agree ? '✓' : '✗'}
            </span>
          ))}
        </div>
      </div>
    );
  } else if (hand.stage === 'complete') {
    const lines = resultLines(view, fmt);
    const shown = lines.slice(0, compact ? 2 : 3);
    const more = lines.length - shown.length;
    content = (
      <div className={clsx('flex max-w-full min-w-0 flex-col items-center gap-0.5 text-center', text)}>
        {shown.map((line, i) => (
          <div
            key={i}
            className={clsx('max-w-full font-semibold text-gold drop-shadow-[0_1px_2px_rgb(0_0_0/0.8)]', compact && 'line-clamp-2')}
            title={line}
          >
            {line}
          </div>
        ))}
        {more > 0 && <div className="text-white/60">+{more} more</div>}
        {view.nextHandAt !== null && view.phase === 'running' && (
          <div className="chips mt-0.5 text-[11px] text-white/55">Next hand in {Math.max(0, Math.ceil((view.nextHandAt - now) / 1000))}s</div>
        )}
      </div>
    );
  }

  if (!content) return null;
  return (
    <div className="absolute top-full flex justify-center" style={{ marginTop: compact ? 6 : 10, width: compact ? width : Math.max(width, 200) }}>
      {content}
    </div>
  );
}
