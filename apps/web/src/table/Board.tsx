import type { Card, HandView, RoomView } from '@pwf/shared';
import { RED_RIVER_MAX_EXTRA, variantRules } from '@pwf/shared';
import clsx from 'clsx';
import { Rabbit } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import type { CardSize } from '../components/PlayingCard';
import { PlayingCard } from '../components/PlayingCard';
import { formatCountdown, useServerNow } from '../lib/time';
import { usePrefs } from '../store/prefs';
import { boardGap, CARD_WIDTH, cardHeight, extraGap, fitBoard } from './layout';
import { ChipStack } from './pieces';
import { plural } from './choice';
import { handLive, resultLines, winningCardsForBoard } from './util';

/** Hearts and diamonds: a red last card brings another one in Red River. */
const isRed = (card: Card | undefined) => card !== undefined && (card[1] === 'h' || card[1] === 'd');

/** The boards to draw: Double Board shows both from the deal, before any card is out. */
function boardsOf(hand: HandView): Card[][] {
  const count = Math.max(hand.boards.length, variantRules(hand.variant).boards, 1);
  return Array.from({ length: count }, (_, b) => hand.boards[b] ?? []);
}

/**
 * In Red River, a red last card means another one is coming (up to eight in
 * all), so the board keeps a slot open for it while the hand is live.
 */
function redSlotOpen(hand: HandView, cards: Card[]): boolean {
  return (
    variantRules(hand.variant).redRiver &&
    handLive(hand) &&
    cards.length >= 5 &&
    cards.length < 5 + RED_RIVER_MAX_EXTRA &&
    isRed(cards[cards.length - 1])
  );
}

/** Cards and slots one board row shows: at least five, more with a red river. */
function slotCount(hand: HandView, cards: Card[], rabbit: Card[] | null): number {
  return Math.max(5, cards.length + (rabbit?.length ?? 0) + (redSlotOpen(hand, cards) ? 1 : 0));
}

/** Height of the board block: one row per board, plus one when a red river's extra cards wrap. */
export function boardBlockHeight(hand: HandView | null, size: CardSize, compact: boolean, width: number): number {
  if (!hand) return cardHeight(size);
  const boards = boardsOf(hand);
  const wraps = boards.some((cards, b) => fitBoard(size, slotCount(hand, cards, b === 0 ? hand.rabbit : null), width, compact).wrap);
  const rows = boards.length + (wraps ? 1 : 0);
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
  const boards = boardsOf(hand);
  const twoBoards = boards.length > 1;
  // Double Board deals two boards on purpose; otherwise a second board means the hand was run twice.
  const word = variantRules(hand.variant).boards > 1 ? 'Board' : 'Run';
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
          width={width}
          label={twoBoards ? { text: String(b + 1), title: `${word} ${b + 1}` } : null}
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
  size: baseSize,
  width,
  label,
  compact,
}: {
  hand: HandView;
  index: number;
  cards: Card[];
  rabbit: Card[] | null;
  size: CardSize;
  width: number;
  label: { text: string; title: string } | null;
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
  const rabbitCards = rabbit ?? [];
  const redSlot = redSlotOpen(hand, cards);
  const fit = fitBoard(baseSize, slotCount(hand, cards, rabbit), width, compact);
  const size = fit.size;
  const gap = boardGap(size, compact);
  const w = CARD_WIDTH[size];
  const h = cardHeight(size);
  const radius = Math.max(3, w * 0.12);
  const slots = live ? Math.max(0, 5 - cards.length - rabbitCards.length) : 0;

  // Everything in the row, in order: dealt cards, rabbit cards, empty slots, the red river's open slot.
  const items: { key: string; node: ReactNode }[] = [];
  cards.forEach((card, i) => {
    const highlight = winners?.has(card) === true;
    items.push({
      key: `${hand.n}-${i}-${card}`,
      node: (
        <motion.div
          initial={animations ? { opacity: 0, rotateY: 90, y: -8, scale: 0.9 } : false}
          animate={{ opacity: 1, rotateY: 0, y: 0, scale: 1 }}
          exit={{ opacity: 0, transition: { duration: 0.15 } }}
          transition={{ duration: 0.28, ease: 'easeOut', delay: Math.max(0, i - base) * 0.12 }}
          style={{ transformPerspective: 600 }}
        >
          <PlayingCard card={card} size={size} highlight={highlight} dimmed={winners !== null && !highlight} />
        </motion.div>
      ),
    });
  });
  rabbitCards.forEach((card, i) => {
    items.push({
      key: `rabbit-${hand.n}-${i}-${card}`,
      node: (
        <motion.div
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
      ),
    });
  });
  for (let i = 0; i < slots; i++) {
    items.push({
      key: `slot-${i}`,
      node: <div className="border border-white/10 bg-black/10" style={{ width: w, height: h, borderRadius: radius }} />,
    });
  }
  if (redSlot) {
    items.push({
      key: `red-slot-${cards.length}`,
      node: (
        <div
          className="pwf-red-slot flex items-center justify-center font-bold"
          style={{ width: w, height: h, borderRadius: radius, fontSize: Math.max(10, w * 0.3) }}
          title="The last card is red: another one is coming"
        >
          +1
        </div>
      ),
    });
  }

  const row = (list: typeof items) => (
    <AnimatePresence initial={false}>
      {list.map((it) => (
        <div key={it.key} className="shrink-0">
          {it.node}
        </div>
      ))}
    </AnimatePresence>
  );
  // A red river's extra cards: set apart after the first five, or on a row of their own when space is short.
  const extras = items.slice(5);
  const extraGroup = extras.length > 0 && (
    <div
      className="pwf-red-extras relative flex items-center"
      style={{ gap, marginLeft: fit.wrap ? 0 : extraGap(size, compact) - gap }}
      title="Red river: extra cards"
    >
      {row(extras)}
    </div>
  );

  return (
    <div className="flex flex-col items-center" style={{ gap }}>
      <div className="relative flex items-center" style={{ gap }}>
        {label && (
          <span
            className="absolute top-1/2 flex -translate-y-1/2 items-center justify-center rounded-full bg-black/45 text-[10px] font-bold text-white/70"
            style={{ right: `calc(100% + ${compact ? 4 : 8}px)`, width: compact ? 16 : 20, height: compact ? 16 : 20 }}
            title={label.title}
            aria-label={label.title}
          >
            {label.text}
          </span>
        )}
        {row(items.slice(0, 5))}
        {!fit.wrap && extraGroup}
      </div>
      {fit.wrap && extraGroup}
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
  const ticking = hand.stage === 'ritVote' || hand.stage === 'choice' || (hand.stage === 'complete' && view.nextHandAt !== null);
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
  } else if (hand.stage === 'choice' && hand.choice) {
    // Everyone decides at once; say what about, and how long is left, for the whole table.
    const c = hand.choice;
    const what =
      c.kind === 'discard'
        ? `Everyone discards ${plural(c.count, 'card')}`
        : c.kind === 'expose'
          ? `Everyone turns ${c.count === 1 ? 'a card' : plural(c.count, 'card')} face up`
          : 'Keep or trade in?';
    content = (
      <div className={clsx('flex flex-col items-center gap-0.5 text-center', text)}>
        <div className="font-semibold text-white drop-shadow-[0_1px_2px_rgb(0_0_0/0.8)]">{what}</div>
        <div className="chips text-[11px] text-white/60">
          {c.pending.length > 0 ? `${plural(c.pending.length, 'player')} deciding` : 'Revealing'}
          {c.deadline !== null && ` · ${formatCountdown(c.deadline - now)}`}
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
