import type { Card } from '../cards';
import { cardCode, seededRandomInt } from '../engine';
import { variantRules, type VariantId, type VariantRules } from '../variants';
import { deckOf, pairTableFor, rankOf, suitOf, twoCardInfo, type HoleInfo } from './cardinfo';

/**
 * Preflop strength of starting hands of any size, as a percentile among the
 * hands the game deals, so that the Hold'em preflop logic ("open the top
 * 20%") carries over to every variant.
 *
 * - Two cards: the Chen-formula ranking (the short deck has its own).
 * - Omaha and Big O: Hutchison's point count (suits with their top card,
 *   pairs, straight potential; trips earn nothing), the best four of five
 *   in Big O.
 * - Three or four cards that end as two (Pineapple, Crazy Pineapple, Irish)
 *   or of which at most two play (Lazy Pineapple): the best two-card
 *   combination plus a bonus for the other options, weighted by how long the
 *   options last.
 */
export interface StartScorer {
  /** Raw score of the `n` card codes at `codes[off]…`; higher is better. Allocation free. */
  score(codes: ArrayLike<number>, off: number, n: number): number;
  /** Raw score at percentile `pct` (0…1) of the game's starting hands. */
  floorFor(pct: number): number;
  /** Percentile (0…1) of a raw score. */
  pctOf(score: number): number;
}

/** Weights of the second, third and remaining best two-card combinations. */
const OPTION_WEIGHTS: Partial<Record<VariantId, readonly [number, number, number]>> = {
  pineapple: [0.15, 0.05, 0], // the choice is made before the flop: options add little
  crazyPineapple: [0.25, 0.1, 0], // kept until the flop is seen
  irish: [0.2, 0.1, 0.05],
  lazyPineapple: [0.35, 0.15, 0], // kept until showdown
};
const DEFAULT_WEIGHTS = OPTION_WEIGHTS.crazyPineapple!;

// ───────────────────────── Hutchison points ─────────────────────────

/** Flush points by the top card of a suited group, deuce … ace. */
const FLUSH_PTS = [1, 1, 1, 1, 1, 1, 1, 1.5, 1.5, 2, 2.5, 3, 4];
/** Points for a rank held exactly twice, deuce … ace. */
const PAIR_PTS = [4, 4, 4, 4, 4, 4, 4, 5, 6, 6, 7, 8, 9];

const popcount = (x: number): number => {
  let n = 0;
  for (let m = x; m; m &= m - 1) n++;
  return n;
};
const highBit = (x: number): number => 31 - Math.clz32(x);
const lowBit = (x: number): number => highBit(x & -x);
/** Ranks missing inside the span of a set of distinct ranks. */
const gapOf = (m: number): number => highBit(m) - lowBit(m) - (popcount(m) - 1);
/** Points lost to the gaps: 0, 1, 1, 2 for 0 … 3 missing ranks. */
const gapLoss = (g: number): number => (g <= 0 ? 0 : g <= 2 ? 1 : 2);
/** Bits of values lo…hi (value = rank index + 2, so the ace is 14). */
const span = (lo: number, hi: number): number => ((1 << (hi + 1)) - 1) & ~((1 << lo) - 1);
const SIX_UP = span(6, 14);
const LOW = span(2, 6);
const ACE = 1 << 14;

/** Three connected high cards: 7 points less the gaps; too spread to make a straight together, nothing. */
const threeHigh = (m: number): number => (gapOf(m) <= 3 ? 7 - gapLoss(gapOf(m)) : 0);

/** Hutchison's straight points for a set of distinct values (bit v = value v). */
function straightPoints(m: number): number {
  const six = m & SIX_UP;
  if (popcount(m) === 4 && popcount(six) === 4 && gapOf(m) <= 3) return 12 - gapLoss(gapOf(m));
  let s = 0;
  if (m & ACE && m & span(2, 5)) s += 1; // the wheel
  const low = m & LOW;
  if (popcount(low) >= 2 && gapOf(low) < 4) s += 2 - gapLoss(gapOf(low));
  let high = 0;
  if (popcount(six) === 3) high = threeHigh(six);
  else if (popcount(six) === 4) high = Math.max(threeHigh(six & ~(1 << lowBit(six))), threeHigh(six & ~(1 << highBit(six))));
  if (high) return s + high;
  const mid = m & span(6, 13);
  if (popcount(mid) === 2 && gapOf(mid) < 4) return s + 4 - gapLoss(gapOf(mid));
  const court = m & span(10, 13);
  if (m & ACE && court && gapOf(court | ACE) <= 3) return s + 2 - gapLoss(gapOf(court | ACE));
  return s;
}

/**
 * Hutchison points of four card codes. Ported from the CPAN module
 * Games::Poker::Omaha::Hutchison, except that three high cards too spread
 * to make a straight together score nothing (the module gives them 7).
 */
export function hutchison(a: number, b: number, c: number, d: number): number {
  // Codes are rank * 4 + suit: a higher code of the same suit is a higher card.
  let pts = 0;
  for (let s = 0; s < 4; s++) {
    const cnt = (suitOf(a) === s ? 1 : 0) + (suitOf(b) === s ? 1 : 0) + (suitOf(c) === s ? 1 : 0) + (suitOf(d) === s ? 1 : 0);
    if (cnt < 2) continue;
    const top = Math.max(suitOf(a) === s ? a : -1, suitOf(b) === s ? b : -1, suitOf(c) === s ? c : -1, suitOf(d) === s ? d : -1);
    pts += FLUSH_PTS[rankOf(top)]!;
    if (cnt === 4) pts -= 2;
  }
  // Only ranks held exactly twice score: trips and quads earn nothing.
  const ra = rankOf(a);
  const rb = rankOf(b);
  const rc = rankOf(c);
  const rd = rankOf(d);
  for (let r = 0; r < 13; r++) {
    if ((ra === r ? 1 : 0) + (rb === r ? 1 : 0) + (rc === r ? 1 : 0) + (rd === r ? 1 : 0) === 2) pts += PAIR_PTS[r]!;
  }
  const distinct = (1 << ra) | (1 << rb) | (1 << rc) | (1 << rd);
  return pts + straightPoints(distinct << 2);
}

// ───────────────────────── Scorers ─────────────────────────

/** Calibrates a raw score against random hands of the game (fixed seed: deterministic). */
function calibrated(rules: VariantRules, n: number, score: StartScorer['score']): StartScorer {
  const deck = Array.from(deckOf(rules));
  const rnd = seededRandomInt(0x5eed + n);
  const N = 4000;
  const sorted = new Float64Array(N);
  const hand = new Int32Array(n);
  for (let s = 0; s < N; s++) {
    for (let i = 0; i < n; i++) {
      const j = i + rnd(deck.length - i);
      const t = deck[i]!;
      deck[i] = deck[j]!;
      deck[j] = t;
      hand[i] = deck[i]!;
    }
    sorted[s] = score(hand, 0, n);
  }
  sorted.sort();
  const below = (x: number, strict: boolean): number => {
    let lo = 0;
    let hi = N;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (strict ? sorted[m]! < x : sorted[m]! <= x) lo = m + 1;
      else hi = m;
    }
    return lo;
  };
  return {
    score,
    floorFor: (pct) => (pct <= 0 ? -Infinity : sorted[Math.min(N - 1, Math.floor(pct * N))]!),
    pctOf: (x) => (below(x, true) + below(x, false)) / 2 / N,
  };
}

function pairScorer(table: Float32Array): StartScorer {
  return {
    score: (codes, off) => table[codes[off]! * 52 + codes[off + 1]!]!,
    floorFor: (pct) => pct,
    pctOf: (x) => x,
  };
}

function omahaScorer(rules: VariantRules, n: number): StartScorer {
  const score: StartScorer['score'] = (h, o, k) => {
    if (k < 5) return hutchison(h[o]!, h[o + 1]!, h[o + 2]!, h[o + 3]!);
    // Big O: the best four of five
    const c0 = h[o]!;
    const c1 = h[o + 1]!;
    const c2 = h[o + 2]!;
    const c3 = h[o + 3]!;
    const c4 = h[o + 4]!;
    return Math.max(
      hutchison(c1, c2, c3, c4),
      hutchison(c0, c2, c3, c4),
      hutchison(c0, c1, c3, c4),
      hutchison(c0, c1, c2, c4),
      hutchison(c0, c1, c2, c3),
    );
  };
  return calibrated(rules, n, score);
}

function optionsScorer(rules: VariantRules, n: number): StartScorer {
  const table = pairTableFor(rules.deck);
  const [w2, w3, wRest] = OPTION_WEIGHTS[rules.id] ?? DEFAULT_WEIGHTS;
  const tripsPenalty = rules.id === 'irish' ? 0.15 : 0; // three of a rank in four cards wastes two
  const score: StartScorer['score'] = (h, o, k) => {
    let b1 = 0;
    let b2 = 0;
    let b3 = 0;
    let rest = 0;
    let trips = false;
    for (let i = 0; i < k; i++) {
      let same = 0;
      for (let j = 0; j < k; j++) if (rankOf(h[o + i]!) === rankOf(h[o + j]!)) same++;
      if (same >= 3) trips = true;
      for (let j = i + 1; j < k; j++) {
        const p = table[h[o + i]! * 52 + h[o + j]!]!;
        rest += p;
        if (p > b1) {
          b3 = b2;
          b2 = b1;
          b1 = p;
        } else if (p > b2) {
          b3 = b2;
          b2 = p;
        } else if (p > b3) b3 = p;
      }
    }
    return b1 + w2 * b2 + w3 * b3 + wRest * (rest - b1 - b2 - b3) - (trips ? tripsPenalty : 0);
  };
  return calibrated(rules, n, score);
}

const scorers = new Map<string, StartScorer>();

/** The scorer for hands of `n` cards in the variant (made once, then cached). */
export function startScorer(variant: VariantId, n: number): StartScorer {
  const rules = variantRules(variant);
  const key = n <= 2 ? `2:${rules.deck}` : rules.holeUse === 'exactlyTwo' ? `o:${n}:${rules.deck}` : `m:${rules.id}:${n}`;
  let s = scorers.get(key);
  if (!s) {
    s = n <= 2 ? pairScorer(pairTableFor(rules.deck)) : rules.holeUse === 'exactlyTwo' ? omahaScorer(rules, n) : optionsScorer(rules, n);
    scorers.set(key, s);
  }
  return s;
}

/**
 * Preflop features of the bot's own hand: the game's percentile, and the
 * shape (pair, suited, ranks) of its best two cards.
 */
export function startingHand(variant: VariantId, hole: readonly Card[]): HoleInfo {
  const rules = variantRules(variant);
  const codes = hole.slice(0, 5).map(cardCode);
  const table = pairTableFor(rules.deck);
  if (codes.length < 2) return { pct: 0, pair: false, suited: false, hi: 0, lo: 0, gap: 12 };
  let best = twoCardInfo(codes[0]!, codes[1]!, table);
  for (let i = 0; i < codes.length; i++) {
    for (let j = i + 1; j < codes.length; j++) {
      const info = twoCardInfo(codes[i]!, codes[j]!, table);
      if (info.pct > best.pct) best = info;
    }
  }
  if (codes.length === 2) return best;
  const s = startScorer(variant, codes.length);
  return { ...best, pct: s.pctOf(s.score(codes, 0, codes.length)) };
}
