import { cardCode, valueCategory } from '../engine';
import { variantRules } from '../variants';
import { evaluatorFor, rankOf, suitOf } from './cardinfo';
import { clamp, seatOf } from './common';
import { variantEquity } from './equity';
import { startingHand } from './starting';
import type { BotChoice, BotChoiceContext, RandomInt } from './types';

/**
 * Decisions away from the betting: which cards to throw away (Pineapple,
 * Crazy Pineapple, Irish), which card to turn face up (Face-Up Hold'em) and
 * whether to pay for a new hand (Hollywood Hold'em).
 */
export function decideChoice(ctx: BotChoiceContext, rnd: RandomInt): BotChoice {
  if (ctx.kind === 'redraw') return { kind: 'redraw', redraw: wantsRedraw(ctx, rnd) };
  const n = ctx.hole.length;
  const count = clamp(Math.floor(ctx.count), 0, n);
  if (count === 0) return { kind: ctx.kind, cards: [] };
  const cards = ctx.kind === 'expose' ? expose(ctx, count, rnd) : discard(ctx, count, rnd);
  return { kind: ctx.kind, cards: cards.slice().sort((a, b) => a - b) };
}

const chance = (rnd: RandomInt, p: number): boolean => rnd(1000) < Math.floor(p * 1000);

/** Indexes of the `count` lowest cards (by rank, then position). */
function lowest(ctx: BotChoiceContext, count: number): number[] {
  const ranks = ctx.hole.map((c) => rankOf(cardCode(c)));
  return ranks
    .map((r, i) => ({ r, i }))
    .sort((a, b) => a.r - b.r || a.i - b.i)
    .slice(0, count)
    .map((x) => x.i);
}

/** Every index but `keep`. */
const allBut = (n: number, keep: readonly number[]): number[] => Array.from({ length: n }, (_, i) => i).filter((i) => !keep.includes(i));

// ───────────────────────────── Discard ─────────────────────────────

/**
 * What a beginner sees in two cards: the hand they make on the board (when
 * there is one), then high cards, a pair and a shared suit. With `flashy`
 * the board is forgotten and big suited cards win: the classic mistake of
 * keeping A♠K♠ over a made set.
 */
function looks(ctx: BotChoiceContext, i: number, j: number, flashy: boolean): number {
  const a = cardCode(ctx.hole[i]!);
  const b = cardCode(ctx.hole[j]!);
  let s = rankOf(a) + rankOf(b) + (suitOf(a) === suitOf(b) ? 6 : 0) + (rankOf(a) === rankOf(b) ? 10 : 0);
  if (!flashy && ctx.board.length >= 3) {
    const ev = evaluatorFor(ctx.variant);
    const board = ctx.board.slice(0, 8).map(cardCode);
    s += 100 * valueCategory(ev([a, b], 2, board, board.length));
  }
  return s;
}

/** The pair of hole cards a level keeps, as indexes. */
function keepPair(ctx: BotChoiceContext, rnd: RandomInt): readonly [number, number] {
  const n = ctx.hole.length;
  const pairs: [number, number][] = [];
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) pairs.push([i, j]);
  const byLooks = (flashy: boolean) => pairs.reduce((best, p) => (looks(ctx, p[0], p[1], flashy) > looks(ctx, best[0], best[1], flashy) ? p : best));
  if (ctx.level === 'easy') return byLooks(chance(rnd, 0.3));
  if (ctx.level === 'medium' && ctx.board.length === 0) {
    // Before the flop: the best two cards by preflop value
    return pairs.reduce((best, p) => (startingHand(ctx.variant, [ctx.hole[p[0]]!, ctx.hole[p[1]]!]).pct > startingHand(ctx.variant, [ctx.hole[best[0]]!, ctx.hole[best[1]]!]).pct ? p : best));
  }
  // Play out the rest of the hand for every pair that could be kept, with the same cards for each.
  const res = variantEquity({
    variant: ctx.variant,
    hole: ctx.hole,
    boards: [ctx.board],
    opps: clamp(ctx.playersInHand - 1, 1, 3),
    samples: ctx.level === 'hard' ? 300 : 120,
    rnd,
    minPct: 0,
    discardsToCome: n - 2,
  });
  if (!res.keeps || !res.keepEq) return byLooks(false);
  let best = 0;
  for (let k = 1; k < res.keeps.length; k++) {
    const d = res.keepEq[k]! - res.keepEq[best]!;
    // near ties go to the pair that looks better (made hand, high cards, suits)
    if (d > 0.005 || (d > -0.005 && looks(ctx, res.keeps[k]![0], res.keeps[k]![1], false) > looks(ctx, res.keeps[best]![0], res.keeps[best]![1], false))) best = k;
  }
  return res.keeps[best]!;
}

function discard(ctx: BotChoiceContext, count: number, rnd: RandomInt): number[] {
  const n = ctx.hole.length;
  if (n - count !== 2) return lowest(ctx, count);
  return allBut(n, keepPair(ctx, rnd));
}

// ───────────────────────────── Expose ─────────────────────────────

/**
 * Face-Up Hold'em: show the card that gives the least away. The low card
 * hides a big hand; a lone ace or king shown with a weak kicker represents
 * strength; trash does not care. Medium and hard mix their choice so the
 * hidden card cannot be read perfectly; easy picks at random.
 */
function expose(ctx: BotChoiceContext, count: number, rnd: RandomInt): number[] {
  const n = ctx.hole.length;
  const random = () => {
    const idx = Array.from({ length: n }, (_, i) => i);
    for (let i = 0; i < count; i++) {
      const j = i + rnd(n - i);
      [idx[i], idx[j]] = [idx[j]!, idx[i]!];
    }
    return idx.slice(0, count);
  };
  if (ctx.level === 'easy' || n !== 2 || count !== 1) return random();
  const [a, b] = ctx.hole.map((c) => rankOf(cardCode(c))) as [number, number];
  if (a === b) return random();
  const low = a < b ? 0 : 1;
  const high = 1 - low;
  if (ctx.level === 'medium') return [chance(rnd, 0.85) ? low : high];
  const h = startingHand(ctx.variant, ctx.hole);
  let showLow: number;
  if (h.pct >= 0.85) showLow = 0.8;
  else if (h.hi >= 11 && h.lo <= 5) showLow = 0.5; // A7o, K4s: the big card tells a story
  else if (h.pct < 0.3) showLow = 0.5;
  else showLow = 0.75;
  return [chance(rnd, showLow) ? low : high];
}

// ───────────────────────────── Redraw ─────────────────────────────

/**
 * Hollywood Hold'em: swap when a random new hand is worth more than the
 * current one plus the fee. A hand's worth (in big blinds) is zero when it
 * would be folded from this seat and grows to `K` for the best hands
 * (strategy research, section 4: V ≈ K · (p − T) / (1 − T), K ≈ 3–5 bb);
 * a random hand is worth the average, K · playable share / 2. Antes make
 * every hand worth more. Medium and hard never spend a large part of the
 * stack on it, and a free swap is always taken with a below-average hand.
 */
function wantsRedraw(ctx: BotChoiceContext, rnd: RandomInt): boolean {
  if (variantRules(ctx.variant).holeCards !== ctx.hole.length) return false;
  const bb = Math.max(1, ctx.bigBlind);
  const cost = Math.max(0, ctx.cost);
  const stack = Math.max(0, ctx.stack);
  if (cost >= 0.5 * stack && cost > 0) return false;
  const pct = startingHand(ctx.variant, ctx.hole).pct;
  if (ctx.level === 'easy') {
    // A beginner swaps by gut feeling: often too much, sometimes too little.
    if (cost === 0) return pct < 0.35 || chance(rnd, 0.15);
    if (cost <= 2 * bb && cost <= 0.2 * stack) return chance(rnd, pct < 0.4 ? 0.45 : 0.08);
    return false;
  }
  if (cost > 0.1 * stack) return false;
  if (cost === 0 && pct < 0.5) return true;
  const seat = seatOf(ctx.seatsFromButton, ctx.tableSize);
  const n = clamp(Math.round(ctx.tableSize), 2, 10);
  const playable = seat.blind ? 0.35 : clamp(0.18 + 0.3 * seat.pos + (10 - n) * 0.02, 0.15, 0.6);
  const K = 5 * Math.sqrt(Math.max(1, ctx.pot / (1.5 * bb)));
  const thr = 1 - playable;
  const worth = pct > thr ? (K * (pct - thr)) / playable : 0;
  const randomWorth = (K * playable) / 2;
  const swap = worth + cost / bb < randomWorth;
  // the hard bot keeps a weak hand now and then, so that a swap does not mark it as a fold
  if (swap && ctx.level === 'hard' && cost > 0 && chance(rnd, 0.1)) return false;
  return swap;
}
