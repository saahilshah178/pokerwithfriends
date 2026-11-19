import type { RoomView } from '@pwf/shared';
import clsx from 'clsx';
import { AnimatePresence, motion } from 'motion/react';
import { useMemo, useRef } from 'react';
import { useChipFormat } from '../lib/format';
import { usePrefs } from '../store/prefs';
import { boardBlockHeight, Center } from './Board';
import { useFx } from './fx';
import { useElementSize } from './hooks';
import type { SeatBox, TableLayout } from './layout';
import { CARD_WIDTH, cardHeight, computeLayout } from './layout';
import { Overlays } from './Overlays';
import { ChipStack, DealerButton } from './pieces';
import { Seat } from './Seat';
import './table.css';

/** The felt, the seats around it, bets, the board and the overlays. Fills its parent. */
export function Table({ view }: { view: RoomView }) {
  const ref = useRef<HTMLDivElement>(null);
  const { width, height } = useElementSize(ref);
  // Seat positions are fixed for everyone; your seat only changes which box gets the large cards.
  const heroSeat = view.you.seat;
  const layout = useMemo(
    () => (width > 0 && height > 0 ? computeLayout(width, height, view.settings.maxSeats, heroSeat) : null),
    [width, height, view.settings.maxSeats, heroSeat],
  );

  return (
    <div ref={ref} className="relative h-full w-full overflow-hidden select-none">
      {layout && <TableContents view={view} layout={layout} />}
    </div>
  );
}

function TableContents({ view, layout }: { view: RoomView; layout: TableLayout }) {
  const fmt = useChipFormat();
  const hand = view.hand;
  const { felt, compact } = layout;
  const blockH = boardBlockHeight(hand, layout.boardCard, compact);
  const potY = layout.boardY - blockH / 2 - (compact ? 16 : 22);
  const seatBy = new Map<number, SeatBox>(layout.seats.map((s) => [s.seat, s]));
  const rail = compact ? 7 : 12;

  return (
    <>
      <div
        className="pwf-felt"
        style={{ left: felt.x, top: felt.y, width: felt.w, height: felt.h, ['--rail' as string]: `${rail}px` }}
      />

      {/* Bets in front of each seat */}
      {hand?.seats.map((hs) => {
        const box = seatBy.get(hs.seat);
        if (!box || hs.bet <= 0) return null;
        return (
          <Bet
            key={hs.seat}
            x={box.betX}
            y={box.betY}
            amount={hs.bet}
            bb={hand.bb}
            compact={compact}
            fmt={fmt}
            id={`${hand.n}-${hand.street}-${hs.seat}`}
          />
        );
      })}

      {/* Dealer button and blind markers */}
      {hand && <Markers view={view} seatBy={seatBy} compact={compact} />}

      {/* Community cards and pot */}
      {hand && (
        <div
          className="absolute flex justify-center"
          style={{ left: layout.cx - layout.centerW / 2, top: layout.boardY - blockH / 2, width: layout.centerW }}
        >
          <Center view={view} size={layout.boardCard} compact={compact} width={layout.centerW} fmt={fmt} />
        </div>
      )}

      {layout.seats.map((box) => (
        <Seat
          key={box.seat}
          view={view}
          box={box}
          m={box.hero ? layout.hero : layout.seat}
          compact={compact}
          fmt={fmt}
          toCenter={{ dx: layout.cx - box.x, dy: layout.cy - box.y }}
          anchor={{ dx: box.betX - box.x, dy: box.betY - box.y }}
          room={box.hero ? heroRoom(layout, box) : undefined}
        />
      ))}

      <SpectatorEmotes view={view} layout={layout} />
      <Flights layout={layout} seatBy={seatBy} potY={potY} fmt={fmt} bb={hand?.bb ?? view.blinds.bb} />
      <Overlays view={view} layout={layout} />
    </>
  );
}

/**
 * Free width beside the hero's name plate, up to the nearest thing level with
 * it (another seat, a bet or dealer button, the board, the container edge),
 * for the hand-strength tag and the action bubble.
 */
function heroRoom(layout: TableLayout, hero: SeatBox): { left: number; right: number } {
  const plateTop = hero.y + hero.h / 2 - layout.hero.plateH;
  const plateBottom = hero.y + hero.h / 2;
  const plateL = hero.x - hero.w / 2;
  const plateR = hero.x + hero.w / 2;
  let left = plateL;
  let right = layout.width - plateR;
  const block = (l: number, t: number, r: number, b: number) => {
    if (b <= plateTop || t >= plateBottom) return;
    if (r <= plateL) left = Math.min(left, plateL - r);
    else if (l >= plateR) right = Math.min(right, l - plateR);
  };
  const bw = layout.compact ? 52 : 76;
  const bh = layout.compact ? 18 : 24;
  for (const o of layout.seats) {
    // Bets and the dealer button, yours included: they sit beside the plate on a side seat.
    block(o.betX - bw / 2, o.betY - bh / 2, o.betX + bw / 2, o.betY + bh / 2);
    block(o.buttonX - bh / 2, o.buttonY - bh / 2, o.buttonX + bh / 2, o.buttonY + bh / 2);
    if (o === hero) continue;
    block(o.x - o.w / 2, o.y - o.h / 2, o.x + o.w / 2, o.y + o.h / 2);
  }
  // The board and pot.
  const cw = CARD_WIDTH[layout.boardCard];
  const ch = cardHeight(layout.boardCard);
  const boardW = cw * 5 + 20;
  block(layout.cx - boardW / 2, layout.boardY - ch / 2 - (layout.compact ? 30 : 44), layout.cx + boardW / 2, layout.boardY + ch / 2 + 30);
  return { left: Math.max(0, left - 10), right: Math.max(0, right - 10) };
}

function Bet({
  x,
  y,
  amount,
  bb,
  compact,
  fmt,
  id,
}: {
  x: number;
  y: number;
  amount: number;
  bb: number;
  compact: boolean;
  fmt: (n: number) => string;
  id: string;
}) {
  const animations = usePrefs((p) => p.animations);
  return (
    <motion.div
      key={id}
      className="pointer-events-none absolute z-[5]"
      style={{ left: x, top: y, translateX: '-50%', translateY: '-50%' }}
      initial={animations ? { opacity: 0, scale: 0.6 } : false}
      animate={{ opacity: 1, scale: 1 }}
      transition={{ duration: 0.18 }}
    >
      <div className={clsx('pwf-bet chips', compact ? 'text-[11px]' : 'text-[13px]')}>
        <ChipStack amount={amount} bb={bb} size={compact ? 12 : 15} />
        {fmt(amount)}
      </div>
    </motion.div>
  );
}

function Markers({ view, seatBy, compact }: { view: RoomView; seatBy: Map<number, SeatBox>; compact: boolean }) {
  const hand = view.hand!;
  const items: { seat: number; label: string }[] = [{ seat: hand.buttonSeat, label: 'D' }];
  if (hand.sbSeat !== null && hand.sbSeat !== hand.buttonSeat) items.push({ seat: hand.sbSeat, label: 'SB' });
  if (hand.bbSeat !== null) items.push({ seat: hand.bbSeat, label: 'BB' });
  const size = compact ? 18 : 24;
  return (
    <>
      {items.map((it) => {
        const box = seatBy.get(it.seat);
        if (!box) return null;
        return (
          <div
            key={it.label}
            className="pwf-seat pointer-events-none z-[6]"
            style={{ left: box.buttonX - size / 2, top: box.buttonY - size / 2 }}
          >
            <DealerButton size={it.label === 'D' ? size : size - 2} label={it.label} kind={it.label === 'D' ? 'dealer' : 'blind'} />
          </div>
        );
      })}
    </>
  );
}

function Flights({
  layout,
  seatBy,
  potY,
  fmt,
  bb,
}: {
  layout: TableLayout;
  seatBy: Map<number, SeatBox>;
  potY: number;
  fmt: (n: number) => string;
  bb: number;
}) {
  const flights = useFx((s) => s.flights);
  const point = (where: number | 'pot', end: 'from' | 'to') => {
    if (where === 'pot') return { x: layout.potX, y: potY };
    const box = seatBy.get(where);
    if (!box) return { x: layout.cx, y: layout.cy };
    return end === 'from' ? { x: box.betX, y: box.betY } : { x: box.x, y: box.y };
  };
  return (
    <div className="pointer-events-none absolute inset-0 z-30">
      <AnimatePresence>
        {flights.map((f) => {
          const a = point(f.from, 'from');
          const b = point(f.to, 'to');
          const toSeat = f.to !== 'pot';
          return (
            <motion.div
              key={f.id}
              className="absolute top-0 left-0"
              initial={{ x: a.x, y: a.y, opacity: 1, scale: 1 }}
              animate={{ x: b.x, y: b.y, opacity: toSeat ? [1, 1, 0] : [1, 1, 0.2], scale: toSeat ? [1, 1.1, 0.9] : 0.8 }}
              transition={{ duration: toSeat ? 0.75 : 0.45, delay: f.delay, ease: [0.3, 0.7, 0.3, 1] }}
            >
              <div className={clsx('flex -translate-x-1/2 -translate-y-1/2 items-center gap-1', toSeat && 'pwf-bet chips text-[12px] text-gold')}>
                <ChipStack amount={f.amount} bb={bb} size={layout.compact ? 12 : 15} />
                {toSeat && <span>+{fmt(f.amount)}</span>}
              </div>
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
}

function SpectatorEmotes({ view, layout }: { view: RoomView; layout: TableLayout }) {
  const emotes = useFx((s) => s.emotes);
  const spectators = Object.entries(emotes).filter(([id]) => {
    const p = view.players.find((x) => x.id === id);
    return !p || p.seat === null;
  });
  if (spectators.length === 0) return null;
  return (
    <div
      className="pointer-events-none absolute z-30 flex -translate-x-1/2 gap-2"
      style={{ left: layout.cx, top: layout.felt.y + (layout.compact ? 64 : 90) }}
    >
      {spectators.map(([id, e]) => (
        <motion.div
          key={e.id}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          className="flex items-center gap-1.5 rounded-full bg-black/55 py-0.5 pr-2.5 pl-1 text-xs text-white/80"
        >
          <span className="text-xl leading-none">{e.emoji}</span>
          {view.players.find((p) => p.id === id)?.name ?? 'Spectator'}
        </motion.div>
      ))}
    </div>
  );
}
