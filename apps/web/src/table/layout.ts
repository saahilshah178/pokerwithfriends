import type { CardSize } from '../components/PlayingCard';

/**
 * Geometry of the table for a given container size.
 *
 * Seats sit on a capsule ("stadium") path, the felt is the same capsule, and
 * seats are spread evenly along its perimeter: seat 1 at bottom centre, then
 * clockwise in seat order (the direction of play). Positions are the same for
 * every viewer, seated or not; only the size of your own seat changes. The
 * capsule is wide on landscape containers and tall on portrait ones, so the
 * same code serves desktop and phones. All coordinates are pixels relative to
 * the container's top-left.
 */

export interface SeatBox {
  /** Seat number. */
  seat: number;
  /** Position around the table: the seat number, 0 = bottom centre for every viewer. */
  slot: number;
  /** Centre of the seat box. */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Unit vector pointing from the seat into the table. */
  nx: number;
  ny: number;
  /** Where this seat's bet chips sit. */
  betX: number;
  betY: number;
  /** Where the dealer button sits when this seat has it. */
  buttonX: number;
  buttonY: number;
  /** Which side of the table the seat is on, for placing popovers and bubbles. */
  side: 'top' | 'bottom' | 'left' | 'right';
  /** The viewer's own seat. */
  hero: boolean;
}

export interface SeatMetrics {
  w: number;
  h: number;
  plateH: number;
  card: CardSize;
  cardH: number;
  avatar: number;
}

export interface TableLayout {
  width: number;
  height: number;
  compact: boolean;
  portrait: boolean;
  felt: { x: number; y: number; w: number; h: number };
  cx: number;
  cy: number;
  seats: SeatBox[];
  seat: SeatMetrics;
  /** Metrics of your own seat (the regular ones for a spectator). */
  hero: SeatMetrics;
  /** Card size for the community cards. */
  boardCard: CardSize;
  /** Width of the longest board this hand can have (eight cards in Red River). */
  boardW: number;
  /** Width available to the centre content (board, pot, result line). */
  centerW: number;
  /** Vertical centre of the board row. */
  boardY: number;
  /** Where the pot chips are drawn (bets fly here on collect). */
  potX: number;
  potY: number;
}

export const CARD_WIDTH: Record<CardSize, number> = { xs: 26, sm: 34, md: 46, lg: 60, xl: 78 };
export const cardHeight = (size: CardSize) => Math.round(CARD_WIDTH[size] * 1.4);

function metrics(compact: boolean, big: boolean): SeatMetrics {
  if (compact) {
    const card: CardSize = 'sm';
    const cardH = cardHeight(card);
    return { w: 92, plateH: 38, h: 38 + cardH - 16, card, cardH, avatar: 26 };
  }
  const card: CardSize = big ? 'md' : 'sm';
  const cardH = cardHeight(card);
  return { w: big ? 150 : 132, plateH: big ? 52 : 46, h: (big ? 52 : 46) + cardH - (big ? 22 : 18), card, cardH, avatar: big ? 38 : 32 };
}

/** Card sizes to try for your own seat, largest first. Every one is bigger than an opponent's. */
function heroSizes(compact: boolean, big: boolean, short: boolean): CardSize[] {
  if (short) return compact ? ['md'] : ['lg', 'md'];
  if (compact) return ['lg', 'md'];
  return big ? ['xl', 'lg'] : ['lg', 'md'];
}

/**
 * Your own hole cards overlap less the fewer there are, but always leave the
 * rank and suit in each card's corner (including a "10") uncovered.
 */
export function heroStep(count: number): number {
  return count <= 2 ? 0.88 : count === 3 ? 0.72 : 0.58;
}

/** Width of your fanned hole cards. */
export function heroSpan(card: CardSize, count: number): number {
  return CARD_WIDTH[card] * (1 + Math.max(0, count - 1) * heroStep(count));
}

function heroMetrics(compact: boolean, card: CardSize, seat: SeatMetrics, holeCards: number): SeatMetrics {
  const cardH = cardHeight(card);
  const large = card === 'xl' || card === 'lg';
  // Three to five cards need a wider box (with room for the fan's tilt), so that the fit test below sees them.
  const span = Math.round(heroSpan(card, holeCards)) + (compact && holeCards <= 2 ? 4 : 12);
  if (compact) {
    const plateH = 42;
    // The narrower box keeps a phone's side seat out of the board's column.
    const w = Math.max(card === 'lg' ? 132 : seat.w + 4, span);
    return { w, plateH, h: plateH + cardH - (large ? 22 : 18), card, cardH, avatar: 30 };
  }
  const plateH = large ? 56 : 52;
  const w = Math.max(large ? 176 : Math.max(seat.w, 156), span);
  return { w, plateH, h: plateH + cardH - (large ? 30 : 22), card, cardH, avatar: large ? 42 : 38 };
}

// ───────── Board ─────────

const SMALLER: Record<CardSize, CardSize> = { xl: 'lg', lg: 'md', md: 'sm', sm: 'xs', xs: 'xs' };

export const boardGap = (size: CardSize, compact: boolean) => (size === 'xs' ? 3 : compact ? 4 : 6);
/** Extra space before the sixth card of a Red River board, so the extra cards read as extras. */
export const extraGap = (size: CardSize, compact: boolean) => boardGap(size, compact) + Math.round(CARD_WIDTH[size] * 0.28);

function boardWidth(size: CardSize, count: number, compact: boolean): number {
  const n = Math.max(5, count);
  return CARD_WIDTH[size] * n + boardGap(size, compact) * (n - 1) + (n > 5 ? extraGap(size, compact) - boardGap(size, compact) : 0);
}

export interface BoardFit {
  size: CardSize;
  width: number;
  /** The extra cards go on a second row, under the first five. */
  wrap: boolean;
}

/**
 * How a board of `count` cards fits in `maxW`: in one row, with smaller cards
 * if need be (one size down at most, never below 'sm'), or else with the extra
 * cards on a row of their own. A five-card board always keeps `base`.
 */
export function fitBoard(base: CardSize, count: number, maxW: number, compact: boolean): BoardFit {
  const room = Math.max(maxW, boardWidth(base, 5, compact));
  const sizes = base === 'xs' || base === 'sm' ? [base] : [base, SMALLER[base]];
  for (const size of sizes) {
    const width = boardWidth(size, count, compact);
    if (width <= room) return { size, width, wrap: false };
  }
  return { size: base, width: boardWidth(base, 5, compact), wrap: true };
}

interface PathPoint {
  x: number;
  y: number;
  nx: number;
  ny: number;
}

/** Point at arc length `s` on a capsule centred at the origin, starting bottom centre, going clockwise on screen. */
function capsulePoint(w: number, h: number, s: number): PathPoint {
  if (w >= h) {
    const r = h / 2;
    const L = w - h;
    const P = 2 * L + 2 * Math.PI * r;
    let t = ((s % P) + P) % P;
    // Bottom straight, from centre towards the left.
    if (t <= L / 2) return { x: -t, y: r, nx: 0, ny: -1 };
    t -= L / 2;
    // Left semicircle, bottom → top.
    if (t <= Math.PI * r) {
      const a = Math.PI / 2 + t / r; // 90° (bottom) → 270° (top)
      const x = -L / 2 + r * Math.cos(a);
      const y = r * Math.sin(a);
      return { x, y, nx: -Math.cos(a), ny: -Math.sin(a) };
    }
    t -= Math.PI * r;
    // Top straight, left → right.
    if (t <= L) return { x: -L / 2 + t, y: -r, nx: 0, ny: 1 };
    t -= L;
    // Right semicircle, top → bottom.
    if (t <= Math.PI * r) {
      const a = -Math.PI / 2 + t / r; // 270° → 90° through 0°
      const x = L / 2 + r * Math.cos(a);
      const y = r * Math.sin(a);
      return { x, y, nx: -Math.cos(a), ny: -Math.sin(a) };
    }
    t -= Math.PI * r;
    return { x: L / 2 - t, y: r, nx: 0, ny: -1 };
  }
  const r = w / 2;
  const L = h - w;
  const P = 2 * L + 2 * Math.PI * r;
  let t = ((s % P) + P) % P;
  // Bottom semicircle, first quarter: bottom centre → left.
  const quarter = (Math.PI * r) / 2;
  if (t <= quarter) {
    const a = Math.PI / 2 + t / r;
    return { x: r * Math.cos(a), y: L / 2 + r * Math.sin(a), nx: -Math.cos(a), ny: -Math.sin(a) };
  }
  t -= quarter;
  // Left straight, bottom → top.
  if (t <= L) return { x: -r, y: L / 2 - t, nx: 1, ny: 0 };
  t -= L;
  // Top semicircle, left → right.
  if (t <= Math.PI * r) {
    const a = Math.PI + t / r;
    return { x: r * Math.cos(a), y: -L / 2 + r * Math.sin(a), nx: -Math.cos(a), ny: -Math.sin(a) };
  }
  t -= Math.PI * r;
  // Right straight, top → bottom.
  if (t <= L) return { x: r, y: -L / 2 + t, nx: -1, ny: 0 };
  t -= L;
  const a = t / r;
  return { x: r * Math.cos(a), y: L / 2 + r * Math.sin(a), nx: -Math.cos(a), ny: -Math.sin(a) };
}

function capsulePerimeter(w: number, h: number): number {
  const r = Math.min(w, h) / 2;
  const L = Math.abs(w - h);
  return 2 * L + 2 * Math.PI * r;
}

/** Support function of an axis-aligned box: how far its edge is from its centre along (nx, ny). */
function extent(w: number, h: number, nx: number, ny: number): number {
  return Math.abs(nx) * (w / 2) + Math.abs(ny) * (h / 2);
}

export function computeLayout(
  width: number,
  height: number,
  maxSeats: number,
  /** The viewer's own seat, or null for a spectator. Seat positions never depend on it. */
  heroSeat: number | null,
  /** Hole cards dealt to you this hand, and the most community cards one board can get (8 in Red River). */
  hand: { holeCards: number; boardCards: number } = { holeCards: 2, boardCards: 5 },
): TableLayout {
  const W = Math.max(280, width);
  const H = Math.max(200, height);
  const compact = W < 720 || H < 500;
  const big = !compact && W >= 900 && H >= 620;
  const seat = metrics(compact, big);
  // Very short containers (a phone held sideways) cannot fit the large hero cards.
  const short = H < 320;
  const margin = compact ? 4 : 12;

  // The seat path: seat centres lie on it, and the felt is drawn on it.
  let pw = W - seat.w - margin * 2;
  let ph = H - seat.h - margin * 2;
  const portrait = ph > pw;
  // Keep the table from becoming a thin stick on extreme aspect ratios.
  if (!portrait && pw > ph * (short ? 6 : 2.3)) pw = ph * (short ? 6 : 2.3);
  if (portrait && ph > pw * 2.6) ph = pw * 2.6;
  const cx = W / 2;
  const cy = H / 2;

  const n = Math.max(2, maxSeats);
  const step = capsulePerimeter(pw, ph) / n;
  // Fixed positions, the same for every viewer: seat 1 at bottom centre, then clockwise.
  const points = Array.from({ length: n }, (_, s) => capsulePoint(pw, ph, s * step));

  const place = (s: number, m: SeatMetrics, isHero: boolean, bottomPad = 0): SeatBox => {
    const pt = points[s]!;
    let x = cx + pt.x;
    // A taller box keeps its name plate where a regular seat's plate is; its cards grow towards the table.
    let y = cy + pt.y + seat.h / 2 - m.h / 2;
    // Keep every seat fully inside the container.
    x = Math.min(W - margin - m.w / 2, Math.max(margin + m.w / 2, x));
    y = Math.min(H - margin - bottomPad - m.h / 2, Math.max(margin + m.h / 2, y));
    const side: SeatBox['side'] =
      Math.abs(pt.ny) >= Math.abs(pt.nx) ? (pt.ny < 0 ? 'bottom' : 'top') : pt.nx > 0 ? 'left' : 'right';

    // Bets go just inside the seat, towards the middle of the table.
    let bx: number;
    let by: number;
    const gap = compact ? 14 : 22;
    const sideStraight = portrait && (side === 'left' || side === 'right') && Math.abs(pt.ny) < 0.2;
    if (sideStraight) {
      // Phones: seats on the long sides keep their bets beside the plate, so the board keeps its width.
      bx = x + pt.nx * (m.w / 2 - 6);
      // Your own seat leaves room for the "You" tag under the plate.
      by = y + m.h / 2 + (isHero ? 20 : 12);
    } else {
      const d = extent(m.w, m.h, pt.nx, pt.ny) + gap;
      bx = x + pt.nx * d;
      by = y + pt.ny * d;
    }
    // Dealer button: beside the bet, perpendicular to the inward direction.
    const px = -pt.ny;
    const py = pt.nx;
    const off = compact ? 36 : 50;
    let btnX = bx + px * off;
    let btnY = by + py * off;
    if (sideStraight) {
      btnX = x + pt.nx * (m.w / 2 + 2);
      btnY = y - m.h / 2 + 8;
    }
    return { seat: s, slot: s, x, y, w: m.w, h: m.h, nx: pt.nx, ny: pt.ny, betX: bx, betY: by, buttonX: btnX, buttonY: btnY, side, hero: isHero };
  };

  const seats: SeatBox[] = points.map((_, s) => place(s, seat, false));

  // Centre content width: inside the side seats and their bets.
  const sideInset = portrait ? seat.w + 8 : seat.w + (compact ? 70 : 150);
  const centerW = Math.max(150, Math.min(pw - sideInset, compact ? 340 : 560));
  const boardCard = short ? (H < 240 ? 'xs' : 'sm') : pickBoardCard(centerW, compact, big);
  // The board does not depend on where you sit either.
  const boardY = portrait ? portraitBoardY(seats, cy, ph, cardHeight(boardCard)) : cy - (compact ? 6 : 10);
  const board = fitBoard(boardCard, hand.boardCards, centerW, compact);

  // Your own seat: the largest cards that fit where it sits without covering a neighbour or the middle of the table.
  let hero = seat;
  if (heroSeat !== null && heroSeat >= 0 && heroSeat < n) {
    // Room under the plate for the "You" tag.
    const bottomPad = compact ? 6 : 8;
    const sizes = heroSizes(compact, big, short);
    let chosen: { m: SeatMetrics; box: SeatBox } | null = null;
    for (const card of sizes) {
      const m = heroMetrics(compact, card, seat, hand.holeCards);
      const box = place(heroSeat, m, true, bottomPad);
      if (heroFits(box, seats, { cx, boardY, boardCard, board, compact })) {
        chosen = { m, box };
        break;
      }
    }
    if (!chosen) {
      const m = heroMetrics(compact, sizes[sizes.length - 1]!, seat, hand.holeCards);
      chosen = { m, box: place(heroSeat, m, true, bottomPad) };
    }
    hero = chosen.m;
    seats[heroSeat] = chosen.box;
  }
  const potY = boardY - cardHeight(boardCard) / 2 - (compact ? 22 : 30);

  return {
    width: W,
    height: H,
    compact,
    portrait,
    felt: { x: cx - pw / 2, y: cy - ph / 2, w: pw, h: ph },
    cx,
    cy,
    seats,
    seat,
    hero,
    boardCard,
    boardW: board.width,
    centerW,
    boardY,
    potX: cx,
    potY,
  };
}

interface Rect {
  l: number;
  t: number;
  r: number;
  b: number;
}
const rectAt = (x: number, y: number, w: number, h: number): Rect => ({ l: x - w / 2, t: y - h / 2, r: x + w / 2, b: y + h / 2 });
const hits = (a: Rect, b: Rect) => a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b;

/** Whether your seat box clears the other seats, their bets and dealer buttons, and the board with the pot. */
function heroFits(
  box: SeatBox,
  seats: SeatBox[],
  c: { cx: number; boardY: number; boardCard: CardSize; board: BoardFit; compact: boolean },
): boolean {
  const pad = c.compact ? 3 : 6;
  const me = rectAt(box.x, box.y, box.w + pad * 2, box.h + pad * 2);
  for (const o of seats) {
    if (o.seat === box.seat) continue;
    if (hits(me, rectAt(o.x, o.y, o.w, o.h))) return false;
    // Bet chips and the dealer button in front of the other seats.
    if (hits(me, rectAt(o.betX, o.betY, c.compact ? 52 : 76, c.compact ? 18 : 24))) return false;
    if (hits(me, rectAt(o.buttonX, o.buttonY, c.compact ? 18 : 24, c.compact ? 18 : 24))) return false;
  }
  // The board with the pot above it and the result line below.
  const ch = cardHeight(c.boardCard);
  const bw = c.board.width;
  const top = c.boardY - ch / 2 - (c.compact ? 30 : 44);
  const bottom = c.boardY + ch / 2 + (c.compact ? 22 : 30) + (c.board.wrap ? ch + boardGap(c.boardCard, c.compact) : 0);
  return !hits(rectAt(box.x, box.y, box.w, box.h), { l: c.cx - bw / 2, t: top, r: c.cx + bw / 2, b: bottom });
}

/**
 * On a tall table the seats along the long sides can sit level with the
 * middle. Put the board (with the pot above and the result line below) in
 * the widest vertical gap between those seats, as close to the centre as
 * possible.
 */
function portraitBoardY(seats: SeatBox[], cy: number, ph: number, cardH: number): number {
  const sideBands = seats
    .filter((s) => s.side === 'left' || s.side === 'right')
    // The seat box plus the bet or result tag drawn under it.
    .map((s) => [s.y - s.h / 2, s.y + s.h / 2 + 30] as const);
  const above = cardH / 2 + 30;
  const below = cardH / 2 + 50;
  let best = cy;
  let bestScore = -Infinity;
  for (let y = cy - ph * 0.28; y <= cy + ph * 0.18; y += 2) {
    let overlap = 0;
    for (const [top, bottom] of sideBands) {
      overlap += Math.max(0, Math.min(bottom, y + below) - Math.max(top, y - above));
    }
    const score = -overlap * 50 - Math.abs(y - (cy - 8));
    if (score > bestScore) {
      bestScore = score;
      best = y;
    }
  }
  return best;
}

function pickBoardCard(centerW: number, compact: boolean, big: boolean): CardSize {
  const sizes: CardSize[] = big ? ['lg', 'md', 'sm'] : compact ? ['md', 'sm', 'xs'] : ['md', 'sm', 'xs'];
  for (const size of sizes) {
    const gap = size === 'xs' ? 3 : 5;
    if (CARD_WIDTH[size] * 5 + gap * 4 <= centerW) return size;
  }
  return 'xs';
}
