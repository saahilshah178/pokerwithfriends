import { RANKS, SUITS, type Card } from '../cards';

/**
 * Hand categories, weakest first. The numeric value is the category's rank,
 * so `HandCategory.Flush > HandCategory.Straight`.
 */
export const HandCategory = {
  HighCard: 0,
  Pair: 1,
  TwoPair: 2,
  ThreeOfAKind: 3,
  Straight: 4,
  Flush: 5,
  FullHouse: 6,
  FourOfAKind: 7,
  StraightFlush: 8,
} as const;
export type HandCategory = (typeof HandCategory)[keyof typeof HandCategory];

export const CATEGORY_NAMES: readonly string[] = [
  'High Card',
  'Pair',
  'Two Pair',
  'Three of a Kind',
  'Straight',
  'Flush',
  'Full House',
  'Four of a Kind',
  'Straight Flush',
];

/** Result of evaluating the best hand from a set of cards. */
export interface HandEvaluation {
  category: HandCategory;
  /**
   * Totally orders hands: a higher value is a better hand and equal values
   * tie. Layout: `category << 20` plus up to five 4-bit rank indexes
   * (0 = deuce … 12 = ace) in significance order.
   */
  value: number;
  /** The cards making the hand (five when at least five cards were given). */
  cards: Card[];
  /** e.g. "Two Pair, Aces and Sevens". */
  description: string;
}

// ───────────────────────────── Card codes ─────────────────────────────

/**
 * Integer code for a card: `rankIndex * 4 + suitIndex`, rankIndex 0 = deuce
 * … 12 = ace, suit order c, d, h, s. Used by the fast evaluator.
 */
export const CARD_CODES: Readonly<Record<Card, number>> = (() => {
  const out = {} as Record<Card, number>;
  RANKS.forEach((r, ri) => SUITS.forEach((s, si) => (out[`${r}${s}`] = ri * 4 + si)));
  return out;
})();

/** Inverse of `CARD_CODES`. */
export const CODE_CARDS: readonly Card[] = (() => {
  const out: Card[] = [];
  RANKS.forEach((r) => SUITS.forEach((s) => out.push(`${r}${s}`)));
  return out;
})();

export function cardCode(card: Card): number {
  const c = CARD_CODES[card];
  if (c === undefined) throw new Error(`Invalid card: ${String(card)}`);
  return c;
}

// Highest straight top-rank index for each 13-bit rank mask, or -1.
const STRAIGHT_TOP: Int8Array = (() => {
  const t = new Int8Array(8192).fill(-1);
  for (let m = 0; m < 8192; m++) {
    for (let top = 12; top >= 4; top--) {
      const need = 0x1f << (top - 4);
      if ((m & need) === need) {
        t[m] = top;
        break;
      }
    }
    if (t[m] === -1 && (m & 0x100f) === 0x100f) t[m] = 3; // A-2-3-4-5
  }
  return t;
})();

function highBit(x: number): number {
  return 31 - Math.clz32(x);
}

/** Packs the top `count` ranks of `mask` into nibbles starting at bit `shift`. */
function packTop(mask: number, count: number, shift: number): number {
  let v = 0;
  for (let i = 0; i < count && mask; i++) {
    const b = highBit(mask);
    v |= b << (shift - 4 * i);
    mask &= ~(1 << b);
  }
  return v;
}

/**
 * Fast path: the hand value (see `HandEvaluation.value`) of 1–7 card codes.
 * Allocation free; used by Monte Carlo equity.
 */
export function evaluateCodes(codes: ArrayLike<number>, n: number = codes.length): number {
  let s1 = 0;
  let s2 = 0;
  let s3 = 0;
  let s4 = 0;
  let m0 = 0;
  let m1 = 0;
  let m2 = 0;
  let m3 = 0;
  let c0 = 0;
  let c1 = 0;
  let c2 = 0;
  let c3 = 0;
  for (let i = 0; i < n; i++) {
    const code = codes[i]!;
    const b = 1 << (code >> 2);
    if (s3 & b) s4 |= b;
    else if (s2 & b) s3 |= b;
    else if (s1 & b) s2 |= b;
    else s1 |= b;
    switch (code & 3) {
      case 0:
        m0 |= b;
        c0++;
        break;
      case 1:
        m1 |= b;
        c1++;
        break;
      case 2:
        m2 |= b;
        c2++;
        break;
      default:
        m3 |= b;
        c3++;
    }
  }
  const flushMask = c0 >= 5 ? m0 : c1 >= 5 ? m1 : c2 >= 5 ? m2 : c3 >= 5 ? m3 : 0;
  if (flushMask) {
    const sf = STRAIGHT_TOP[flushMask]!;
    if (sf >= 0) return (8 << 20) | (sf << 16);
  }
  if (s4) {
    const q = highBit(s4);
    return (7 << 20) | (q << 16) | packTop(s1 & ~(1 << q), 1, 12);
  }
  const trips = s3;
  const pairsOnly = s2 & ~s3;
  if (trips) {
    const t = highBit(trips);
    const rest = (trips & ~(1 << t)) | pairsOnly;
    if (rest) return (6 << 20) | (t << 16) | (highBit(rest) << 12);
  }
  if (flushMask) return (5 << 20) | packTop(flushMask, 5, 16);
  const st = STRAIGHT_TOP[s1]!;
  if (st >= 0) return (4 << 20) | (st << 16);
  if (trips) {
    const t = highBit(trips);
    return (3 << 20) | (t << 16) | packTop(s1 & ~(1 << t), 2, 12);
  }
  if (pairsOnly) {
    const p1 = highBit(pairsOnly);
    const restPairs = pairsOnly & ~(1 << p1);
    if (restPairs) {
      const p2 = highBit(restPairs);
      return (2 << 20) | (p1 << 16) | (p2 << 12) | packTop(s1 & ~(1 << p1) & ~(1 << p2), 1, 8);
    }
    return (1 << 20) | (p1 << 16) | packTop(s1 & ~(1 << p1), 3, 12);
  }
  return packTop(s1, 5, 16);
}

/** Hand value of 1–7 cards. See `HandEvaluation.value`. */
export function handValue(cards: readonly Card[]): number {
  return evaluateCodes(cards.map(cardCode));
}

// ───────────────────────────── Descriptions ─────────────────────────────

const RANK_NAMES = ['Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Jack', 'Queen', 'King', 'Ace'];
const RANK_PLURALS = ['Twos', 'Threes', 'Fours', 'Fives', 'Sixes', 'Sevens', 'Eights', 'Nines', 'Tens', 'Jacks', 'Queens', 'Kings', 'Aces'];

/** Rank index at nibble `i` (0 = most significant) of a value. */
function nib(value: number, i: number): number {
  return (value >> (16 - 4 * i)) & 0xf;
}

/** Human description of a hand value, e.g. "Full House, Queens full of Fours". */
export function describeValue(value: number): string {
  const cat = value >> 20;
  const r0 = nib(value, 0);
  const r1 = nib(value, 1);
  switch (cat) {
    case 8:
      return r0 === 12 ? 'Royal Flush' : `Straight Flush, ${RANK_NAMES[r0]} high`;
    case 7:
      return `Four of a Kind, ${RANK_PLURALS[r0]}`;
    case 6:
      return `Full House, ${RANK_PLURALS[r0]} full of ${RANK_PLURALS[r1]}`;
    case 5:
      return `Flush, ${RANK_NAMES[r0]} high`;
    case 4:
      return `Straight, ${RANK_NAMES[r0]} high`;
    case 3:
      return `Three of a Kind, ${RANK_PLURALS[r0]}`;
    case 2:
      return `Two Pair, ${RANK_PLURALS[r0]} and ${RANK_PLURALS[r1]}`;
    case 1:
      return `Pair of ${RANK_PLURALS[r0]}`;
    default:
      return `High Card, ${RANK_NAMES[r0]}`;
  }
}

/** Ranks (with multiplicity) that make up the hand for a value, in display order. */
function handRanks(value: number, nCards: number): number[] {
  const cat = value >> 20;
  const n = (i: number) => nib(value, i);
  switch (cat) {
    case 8:
    case 4: {
      const top = n(0);
      return top === 3 ? [3, 2, 1, 0, 12] : [top, top - 1, top - 2, top - 3, top - 4];
    }
    case 7:
      return [n(0), n(0), n(0), n(0), n(1)];
    case 6:
      return [n(0), n(0), n(0), n(1), n(1)];
    case 5:
      return [n(0), n(1), n(2), n(3), n(4)];
    case 3:
      return [n(0), n(0), n(0), n(1), n(2)].slice(0, Math.min(5, nCards));
    case 2:
      return [n(0), n(0), n(1), n(1), n(2)].slice(0, Math.min(5, nCards));
    case 1:
      return [n(0), n(0), n(1), n(2), n(3)].slice(0, Math.min(5, nCards));
    default:
      return [n(0), n(1), n(2), n(3), n(4)].slice(0, Math.min(5, nCards));
  }
}

/**
 * Best hand from 1–7 cards (normally 5–7: hole cards plus board). With fewer
 * than five cards only pairs/trips/quads/high cards are possible and `cards`
 * holds the cards that count.
 */
export function evaluateHand(cards: readonly Card[]): HandEvaluation {
  if (cards.length < 1 || cards.length > 7) throw new Error(`evaluateHand needs 1-7 cards, got ${cards.length}`);
  const codes = cards.map(cardCode);
  const value = evaluateCodes(codes);
  const category = (value >> 20) as HandCategory;
  let pool = codes.slice().sort((a, b) => b - a);
  if (category === HandCategory.Flush || category === HandCategory.StraightFlush) {
    const suitCounts = [0, 0, 0, 0];
    for (const c of codes) suitCounts[c & 3]!++;
    const fs = suitCounts.findIndex((x) => x >= 5);
    pool = pool.filter((c) => (c & 3) === fs);
  }
  const used: number[] = [];
  for (const r of handRanks(value, codes.length)) {
    const idx = pool.findIndex((c) => c >> 2 === r);
    if (idx >= 0) used.push(pool.splice(idx, 1)[0]!);
  }
  return { category, value, cards: used.map((c) => CODE_CARDS[c]!), description: describeValue(value) };
}

/** Compares two evaluations or values: positive when `a` is better, 0 on a tie. */
export function compareHands(a: HandEvaluation | number, b: HandEvaluation | number): number {
  return (typeof a === 'number' ? a : a.value) - (typeof b === 'number' ? b : b.value);
}

/**
 * Description for any number of cards a player can currently see:
 * two hole cards alone give "Pair of Aces" or "Ace-King suited" /
 * "Ace-King offsuit"; with board cards it is the best-hand description.
 */
export function describeCards(cards: readonly Card[]): string {
  if (cards.length === 2) {
    const [a, b] = cards.map(cardCode) as [number, number];
    const ra = a >> 2;
    const rb = b >> 2;
    if (ra === rb) return `Pair of ${RANK_PLURALS[ra]}`;
    const hi = Math.max(ra, rb);
    const lo = Math.min(ra, rb);
    return `${RANK_NAMES[hi]}-${RANK_NAMES[lo]} ${(a & 3) === (b & 3) ? 'suited' : 'offsuit'}`;
  }
  return evaluateHand(cards).description;
}
