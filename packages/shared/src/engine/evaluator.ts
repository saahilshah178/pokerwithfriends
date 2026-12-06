import { RANKS, SUITS, type Card } from '../cards';
import { variantRules, type VariantId, type VariantRules } from '../variants';
import type { DeckKind } from './deck';

/**
 * Hand categories, weakest first. The numeric value is the category's rank
 * in the full deck, so `HandCategory.Flush > HandCategory.Straight`. (In the
 * short deck a flush beats a full house; hand values take care of that, see
 * `HandEvaluation.value`.)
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
   * Totally orders hands of the same deck: a higher value is a better hand
   * and equal values tie. Layout: `category << 20` plus up to five 4-bit rank
   * indexes (0 = deuce … 12 = ace) in significance order. Short-deck values
   * additionally carry the category's short-deck strength in bits 24+ (where
   * a flush outranks a full house); use `valueCategory` rather than `>> 20`
   * to read the category of a value that may come from the short deck.
   * Never compare a full-deck value with a short-deck one.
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

// ───────────────────────────── Fast evaluation ─────────────────────────────

function straightTable(short: boolean): Int8Array {
  const t = new Int8Array(8192).fill(-1);
  for (let m = 0; m < 8192; m++) {
    for (let top = 12; top >= 4; top--) {
      const need = 0x1f << (top - 4);
      if ((m & need) === need) {
        t[m] = top;
        break;
      }
    }
    if (t[m] !== -1) continue;
    if (short) {
      // A-6-7-8-9: the ace plays low, jumping the missing deuce to five.
      const need = 0x1000 | (0xf << 4);
      if ((m & need) === need) t[m] = 7;
    } else if ((m & 0x100f) === 0x100f) t[m] = 3; // A-2-3-4-5
  }
  return t;
}

/** Highest straight top-rank index for each 13-bit rank mask, or -1. */
const STRAIGHT_TOP = straightTable(false);
/** Same for the short deck, where A-6-7-8-9 (top index 7, the nine) is the lowest straight. */
const STRAIGHT_TOP_SHORT = straightTable(true);

/** `packTop(mask, 5, 16)` for every 13-bit rank mask (the ranks of five different cards). */
const TOP5: Int32Array = (() => {
  const t = new Int32Array(8192);
  for (let m = 0; m < 8192; m++) t[m] = packTop(m, 5, 16);
  return t;
})();

/** Short-deck strength of each category: a flush (5) beats a full house (6). */
const SHORT_ORDER = [0, 1, 2, 3, 4, 6, 5, 7, 8];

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

function make(cat: number, ranks: number, short: boolean): number {
  return short ? (SHORT_ORDER[cat]! << 24) | (cat << 20) | ranks : (cat << 20) | ranks;
}

/** The category of a hand value from either deck. */
export function valueCategory(value: number): HandCategory {
  return ((value >> 20) & 0xf) as HandCategory;
}

/**
 * Fast path: the hand value (see `HandEvaluation.value`) of the best five of
 * `n` card codes (any number from 1 up; fewer than five give pairs, trips,
 * quads or high cards only). Allocation free; used by Monte Carlo equity.
 * `deck` 'short' applies short-deck rankings.
 */
export function evaluateCodes(codes: ArrayLike<number>, n: number = codes.length, deck: DeckKind = 'full'): number {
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
  const short = deck === 'short';
  const table = short ? STRAIGHT_TOP_SHORT : STRAIGHT_TOP;
  // With more than seven cards two suits can each hold a flush: take the best.
  let flushRanks = -1;
  let sfTop = -1;
  if (c0 >= 5 || c1 >= 5 || c2 >= 5 || c3 >= 5) {
    for (let suit = 0; suit < 4; suit++) {
      const cnt = suit === 0 ? c0 : suit === 1 ? c1 : suit === 2 ? c2 : c3;
      if (cnt < 5) continue;
      const m = suit === 0 ? m0 : suit === 1 ? m1 : suit === 2 ? m2 : m3;
      const t = table[m]!;
      if (t > sfTop) sfTop = t;
      const f = packTop(m, 5, 16);
      if (f > flushRanks) flushRanks = f;
    }
  }
  if (sfTop >= 0) return make(8, sfTop << 16, short);
  if (s4) {
    const q = highBit(s4);
    return make(7, (q << 16) | packTop(s1 & ~(1 << q), 1, 12), short);
  }
  const trips = s3;
  const pairsOnly = s2 & ~s3;
  let fullHouse = -1;
  if (trips) {
    const t = highBit(trips);
    const rest = (trips & ~(1 << t)) | pairsOnly;
    if (rest) fullHouse = make(6, (t << 16) | (highBit(rest) << 12), short);
  }
  if (short) {
    if (flushRanks >= 0) return make(5, flushRanks, true);
    if (fullHouse >= 0) return fullHouse;
  } else {
    if (fullHouse >= 0) return fullHouse;
    if (flushRanks >= 0) return make(5, flushRanks, false);
  }
  const st = table[s1]!;
  if (st >= 0) return make(4, st << 16, short);
  if (trips) {
    const t = highBit(trips);
    return make(3, (t << 16) | packTop(s1 & ~(1 << t), 2, 12), short);
  }
  if (pairsOnly) {
    const p1 = highBit(pairsOnly);
    const restPairs = pairsOnly & ~(1 << p1);
    if (restPairs) {
      const p2 = highBit(restPairs);
      return make(2, (p1 << 16) | (p2 << 12) | packTop(s1 & ~(1 << p1) & ~(1 << p2), 1, 8), short);
    }
    return make(1, (p1 << 16) | packTop(s1 & ~(1 << p1), 3, 12), short);
  }
  return make(0, packTop(s1, 5, 16), short);
}

const scratch5 = new Int32Array(5);

/** Value of five cards (given by rank index) of which at least two share a rank: no straight or flush possible. */
function pairedValue(a: number, b: number, c: number, d: number, e: number, short: boolean): number {
  let s1 = 0;
  let s2 = 0;
  let s3 = 0;
  let s4 = 0;
  for (let i = 0; i < 5; i++) {
    const bit = 1 << (i === 0 ? a : i === 1 ? b : i === 2 ? c : i === 3 ? d : e);
    if (s3 & bit) s4 |= bit;
    else if (s2 & bit) s3 |= bit;
    else if (s1 & bit) s2 |= bit;
    else s1 |= bit;
  }
  if (s4) {
    const q = highBit(s4);
    return make(7, (q << 16) | packTop(s1 & ~(1 << q), 1, 12), short);
  }
  const pairsOnly = s2 & ~s3;
  if (s3) {
    const t = highBit(s3);
    if (pairsOnly) return make(6, (t << 16) | (highBit(pairsOnly) << 12), short);
    return make(3, (t << 16) | packTop(s1 & ~(1 << t), 2, 12), short);
  }
  const p1 = highBit(pairsOnly);
  const restPairs = pairsOnly & ~(1 << p1);
  if (restPairs) {
    const p2 = highBit(restPairs);
    return make(2, (p1 << 16) | (p2 << 12) | packTop(s1 & ~(1 << p1) & ~(1 << p2), 1, 8), short);
  }
  return make(1, (p1 << 16) | packTop(s1 & ~(1 << p1), 3, 12), short);
}

/** Value of exactly five card codes. Faster than `evaluateCodes` for the many combinations of Omaha. */
export function evaluate5(a: number, b: number, c: number, d: number, e: number, deck: DeckKind = 'full'): number {
  const ba = 1 << (a >> 2);
  const bb = 1 << (b >> 2);
  const bc = 1 << (c >> 2);
  const bd = 1 << (d >> 2);
  const be = 1 << (e >> 2);
  const m = ba | bb | bc | bd | be;
  if (ba + bb + bc + bd + be === m) {
    // Five different ranks: a straight, a flush, both or neither.
    const short = deck === 'short';
    const st = (short ? STRAIGHT_TOP_SHORT : STRAIGHT_TOP)[m]!;
    if ((((a ^ b) | (a ^ c) | (a ^ d) | (a ^ e)) & 3) === 0) {
      return st >= 0 ? make(8, st << 16, short) : make(5, packTop(m, 5, 16), short);
    }
    return st >= 0 ? make(4, st << 16, short) : make(0, packTop(m, 5, 16), short);
  }
  scratch5[0] = a;
  scratch5[1] = b;
  scratch5[2] = c;
  scratch5[3] = d;
  scratch5[4] = e;
  return evaluateCodes(scratch5, 5, deck);
}

/** Hand value of any number of cards (best five). See `HandEvaluation.value`. */
export function handValue(cards: readonly Card[], deck: DeckKind = 'full'): number {
  return evaluateCodes(cards.map(cardCode), cards.length, deck);
}

// ───────────────────────────── Descriptions ─────────────────────────────

const RANK_NAMES = ['Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Jack', 'Queen', 'King', 'Ace'];
const RANK_PLURALS = ['Twos', 'Threes', 'Fours', 'Fives', 'Sixes', 'Sevens', 'Eights', 'Nines', 'Tens', 'Jacks', 'Queens', 'Kings', 'Aces'];

/** Rank index at nibble `i` (0 = most significant) of a value. */
function nib(value: number, i: number): number {
  return (value >> (16 - 4 * i)) & 0xf;
}

/** Whether a value comes from the short deck (only needed to tell A-6-7-8-9 from 5-6-7-8-9). */
function isShortValue(value: number): boolean {
  return value >>> 24 !== 0;
}

/** Human description of a hand value, e.g. "Full House, Queens full of Fours". */
export function describeValue(value: number): string {
  const cat = valueCategory(value);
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
  const cat = valueCategory(value);
  const n = (i: number) => nib(value, i);
  switch (cat) {
    case 8:
    case 4: {
      const top = n(0);
      if (top === 3) return [3, 2, 1, 0, 12];
      if (top === 7 && isShortValue(value)) return [7, 6, 5, 4, 12];
      return [top, top - 1, top - 2, top - 3, top - 4];
    }
    case 7:
      return [n(0), n(0), n(0), n(0), n(1)].slice(0, Math.min(5, nCards));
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
 * Best five-card hand from any number of cards (normally hole cards plus
 * board). With fewer than five cards only pairs/trips/quads/high cards are
 * possible and `cards` holds the cards that count. `deck` 'short' applies
 * short-deck rankings.
 */
export function evaluateHand(cards: readonly Card[], deck: DeckKind = 'full'): HandEvaluation {
  if (cards.length < 1) throw new Error('evaluateHand needs at least one card');
  const codes = cards.map(cardCode);
  if (new Set(codes).size !== codes.length) throw new Error('evaluateHand: duplicate card');
  const value = evaluateCodes(codes, codes.length, deck);
  const category = valueCategory(value);
  let pool = codes.slice().sort((a, b) => b - a);
  if (category === HandCategory.Flush || category === HandCategory.StraightFlush) {
    // The suit whose cards alone make this hand (with 8+ cards there may be two flush suits).
    for (let suit = 0; suit < 4; suit++) {
      const suited = codes.filter((c) => (c & 3) === suit);
      if (suited.length >= 5 && evaluateCodes(suited, suited.length, deck) === value) {
        pool = pool.filter((c) => (c & 3) === suit);
        break;
      }
    }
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
export function describeCards(cards: readonly Card[], deck: DeckKind = 'full'): string {
  if (cards.length === 2) {
    const [a, b] = cards.map(cardCode) as [number, number];
    const ra = a >> 2;
    const rb = b >> 2;
    if (ra === rb) return `Pair of ${RANK_PLURALS[ra]}`;
    const hi = Math.max(ra, rb);
    const lo = Math.min(ra, rb);
    return `${RANK_NAMES[hi]}-${RANK_NAMES[lo]} ${(a & 3) === (b & 3) ? 'suited' : 'offsuit'}`;
  }
  return evaluateHand(cards, deck).description;
}

// ───────────────────────────── Variants ─────────────────────────────

/**
 * Allocation-free evaluator on card codes for one variant: the value of the
 * best hand the variant's rules allow from `nh` hole codes and `nb` board
 * codes, or -1 when no hand can be named yet (Omaha before the flop).
 * Values compare within one variant only.
 */
export type CodeEvaluator = (hole: ArrayLike<number>, nh: number, board: ArrayLike<number>, nb: number) => number;

const PAIRS: readonly (readonly [number, number])[][] = (() => {
  const out: [number, number][][] = [];
  for (let n = 0; n <= 6; n++) {
    const list: [number, number][] = [];
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) list.push([i, j]);
    out.push(list);
  }
  return out;
})();

const TRIPLES: readonly (readonly [number, number, number])[][] = (() => {
  const out: [number, number, number][][] = [];
  for (let n = 0; n <= 8; n++) {
    const list: [number, number, number][] = [];
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) for (let k = j + 1; k < n; k++) list.push([i, j, k]);
    out.push(list);
  }
  return out;
})();

function pairsOf(n: number): readonly (readonly [number, number])[] {
  if (n < PAIRS.length) return PAIRS[n]!;
  const list: [number, number][] = [];
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) list.push([i, j]);
  return list;
}

function triplesOf(n: number): readonly (readonly [number, number, number])[] {
  if (n < TRIPLES.length) return TRIPLES[n]!;
  const list: [number, number, number][] = [];
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) for (let k = j + 1; k < n; k++) list.push([i, j, k]);
  return list;
}

function rulesOf(variant: VariantId | VariantRules): VariantRules {
  return typeof variant === 'string' ? variantRules(variant) : variant;
}

/**
 * The fast evaluator for a variant (see `CodeEvaluator`). Make one per
 * variant and reuse it: each call is allocation free.
 * - 'any': best five of hole + board.
 * - 'upToTwo': best hand using at most two hole cards (best over every pair
 *   of hole cards together with the whole board).
 * - 'exactlyTwo': best over every 2-of-hole × 3-of-board combination; -1
 *   with fewer than three board cards.
 */
export function variantEvaluator(variant: VariantId | VariantRules): CodeEvaluator {
  const rules = rulesOf(variant);
  const deck = rules.deck;
  const buf = new Int32Array(64);
  const any: CodeEvaluator = (hole, nh, board, nb) => {
    if (nh + nb === 0) return -1;
    for (let i = 0; i < nh; i++) buf[i] = hole[i]!;
    for (let i = 0; i < nb; i++) buf[nh + i] = board[i]!;
    return evaluateCodes(buf, nh + nb, deck);
  };
  if (rules.holeUse === 'any') return any;
  if (rules.holeUse === 'upToTwo') {
    return (hole, nh, board, nb) => {
      if (nh <= 2) return any(hole, nh, board, nb);
      for (let i = 0; i < nb; i++) buf[2 + i] = board[i]!;
      let best = -1;
      for (let i = 0; i < nh; i++) {
        buf[0] = hole[i]!;
        for (let j = i + 1; j < nh; j++) {
          buf[1] = hole[j]!;
          const v = evaluateCodes(buf, 2 + nb, deck);
          if (v > best) best = v;
        }
      }
      return best;
    };
  }
  // Exactly two: every hole pair with every board triple. Rank bits, their
  // sum (equal to the OR exactly when the ranks differ) and the common suit
  // (-1 if mixed) are precomputed per pair and per triple, so most of the
  // up to 100 combinations cost a few integer operations and one table look-up.
  const short = deck === 'short';
  const table = short ? STRAIGHT_TOP_SHORT : STRAIGHT_TOP;
  const pBits = new Int32Array(64);
  const pSum = new Int32Array(64);
  const pSuit = new Int32Array(64);
  const pA = new Int32Array(64);
  const pB = new Int32Array(64);
  const tBits = new Int32Array(64);
  const tSum = new Int32Array(64);
  const tSuit = new Int32Array(64);
  const tA = new Int32Array(64);
  const tB = new Int32Array(64);
  const tC = new Int32Array(64);
  return (hole, nh, board, nb) => {
    if (nb < 3 || nh < 2) return -1;
    let np = 0;
    for (let i = 0; i < nh; i++) {
      const a = hole[i]!;
      for (let j = i + 1; j < nh; j++) {
        const b = hole[j]!;
        const ba = 1 << (a >> 2);
        const bb = 1 << (b >> 2);
        pBits[np] = ba | bb;
        pSum[np] = ba + bb;
        pSuit[np] = (a & 3) === (b & 3) ? a & 3 : -1;
        pA[np] = a;
        pB[np] = b;
        np++;
      }
    }
    let nt = 0;
    for (let x = 0; x < nb; x++) {
      const c = board[x]!;
      for (let y = x + 1; y < nb; y++) {
        const d = board[y]!;
        for (let z = y + 1; z < nb; z++) {
          const e = board[z]!;
          const bc = 1 << (c >> 2);
          const bd = 1 << (d >> 2);
          const be = 1 << (e >> 2);
          tBits[nt] = bc | bd | be;
          tSum[nt] = bc + bd + be;
          tSuit[nt] = (c & 3) === (d & 3) && (c & 3) === (e & 3) ? c & 3 : -1;
          tA[nt] = c;
          tB[nt] = d;
          tC[nt] = e;
          nt++;
        }
      }
    }
    let best = -1;
    for (let t = 0; t < nt; t++) {
      const tb = tBits[t]!;
      const ts = tSum[t]!;
      const tsu = tSuit[t]!;
      for (let p = 0; p < np; p++) {
        const m = tb | pBits[p]!;
        let v: number;
        if (ts + pSum[p]! === m) {
          // Five different ranks.
          const st = table[m]!;
          if (tsu >= 0 && tsu === pSuit[p]) v = st >= 0 ? make(8, st << 16, short) : make(5, TOP5[m]!, short);
          else v = st >= 0 ? make(4, st << 16, short) : make(0, TOP5[m]!, short);
        } else v = pairedValue(pA[p]! >> 2, pB[p]! >> 2, tA[t]! >> 2, tB[t]! >> 2, tC[t]! >> 2, short);
        if (v > best) best = v;
      }
    }
    return best;
  };
}

/**
 * The best hand `hole` makes with `board` under the variant's rules, with
 * the five cards actually used, or null when no hand can be named yet
 * (Omaha and Big O before the flop, or no cards at all).
 */
export function evaluateVariantHand(variant: VariantId | VariantRules, hole: readonly Card[], board: readonly Card[]): HandEvaluation | null {
  const rules = rulesOf(variant);
  const deck = rules.deck;
  if (hole.length + board.length === 0) return null;
  if (rules.holeUse === 'any' || (rules.holeUse === 'upToTwo' && hole.length <= 2)) return evaluateHand([...hole, ...board], deck);
  if (rules.holeUse === 'upToTwo') {
    let best: HandEvaluation | null = null;
    for (const [i, j] of pairsOf(hole.length)) {
      const e = evaluateHand([hole[i]!, hole[j]!, ...board], deck);
      if (!best || e.value > best.value) best = e;
    }
    return best;
  }
  if (board.length < 3 || hole.length < 2) return null;
  const hc = hole.map(cardCode);
  const bc = board.map(cardCode);
  let best = -1;
  let combo: Card[] = [];
  for (const [x, y, z] of triplesOf(board.length)) {
    for (const [i, j] of pairsOf(hole.length)) {
      const v = evaluate5(hc[i]!, hc[j]!, bc[x]!, bc[y]!, bc[z]!, deck);
      if (v > best) {
        best = v;
        combo = [hole[i]!, hole[j]!, board[x]!, board[y]!, board[z]!];
      }
    }
  }
  return evaluateHand(combo, deck);
}

/** Hand value under the variant's rules, or -1 when no hand can be named yet. */
export function variantHandValue(variant: VariantId | VariantRules, hole: readonly Card[], board: readonly Card[]): number {
  return variantEvaluator(variant)(hole.map(cardCode), hole.length, board.map(cardCode), board.length);
}

/**
 * What to call a player's hand right now, for `HandSeatView.handDesc`, or
 * null when the variant's rules cannot name one yet. Two hole cards and no
 * board read "Ace-King suited" as in `describeCards` (in Lazy Pineapple:
 * the best two of the three, suited preferred on a tie).
 */
export function describeVariantHand(variant: VariantId | VariantRules, hole: readonly Card[], board: readonly Card[]): string | null {
  const rules = rulesOf(variant);
  if (board.length === 0) {
    if (rules.holeUse === 'exactlyTwo') return null;
    if (hole.length === 2) return describeCards(hole, rules.deck);
    if (rules.holeUse === 'upToTwo' && hole.length > 2) {
      let best: [Card, Card] | null = null;
      let bestKey = -1;
      for (const [i, j] of pairsOf(hole.length)) {
        const a = hole[i]!;
        const b = hole[j]!;
        const key = handValue([a, b], rules.deck) * 2 + (a[1] === b[1] ? 1 : 0);
        if (key > bestKey) {
          bestKey = key;
          best = [a, b];
        }
      }
      return best ? describeCards(best, rules.deck) : null;
    }
  }
  return evaluateVariantHand(rules, hole, board)?.description ?? null;
}
