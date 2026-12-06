import type { Card } from '../cards';
import { cardCode, createDeck, evaluateCodes, valueCategory, variantEvaluator, type CodeEvaluator } from '../engine';
import { variantRules, type VariantId, type VariantRules } from '../variants';
import { variantProfile } from './profile';

/** Rank index 0 (deuce) … 12 (ace) of a card code. */
export const rankOf = (code: number): number => code >> 2;
/** Suit index 0…3 of a card code. */
export const suitOf = (code: number): number => code & 3;

const evaluators = new Map<VariantId, CodeEvaluator>();

/** The engine's allocation-free evaluator for a variant, made once and shared. */
export function evaluatorFor(variant: VariantId): CodeEvaluator {
  let ev = evaluators.get(variant);
  if (!ev) {
    ev = variantEvaluator(variant);
    evaluators.set(variant, ev);
  }
  return ev;
}

const deckCodes = new Map<string, Int32Array>();

/** Card codes of the variant's deck (52 cards, or the 36 of the short deck). */
export function deckOf(rules: VariantRules): Int32Array {
  let d = deckCodes.get(rules.deck);
  if (!d) {
    d = Int32Array.from(createDeck(rules.deck).map(cardCode));
    deckCodes.set(rules.deck, d);
  }
  return d;
}

// ───────────────────────── Preflop hand strength ─────────────────────────

function chenPoints(rank: number): number {
  if (rank === 12) return 10;
  if (rank === 11) return 8;
  if (rank === 10) return 7;
  if (rank === 9) return 6;
  return (rank + 2) / 2;
}

/** Chen-formula score with small tie-breakers so that the order of hands is total. */
function chenScore(a: number, b: number): number {
  const hi = Math.max(rankOf(a), rankOf(b));
  const lo = Math.min(rankOf(a), rankOf(b));
  const suited = suitOf(a) === suitOf(b);
  let s = chenPoints(hi);
  if (hi === lo) {
    s = Math.max(5, s * 2);
  } else {
    if (suited) s += 2;
    const gap = hi - lo - 1;
    s -= gap === 0 ? 0 : gap === 1 ? 1 : gap === 2 ? 2 : gap === 3 ? 4 : 5;
    if (gap <= 1 && hi < 10) s += 1;
  }
  s = Math.ceil(s);
  return s + (hi === lo ? 0.5 : 0) + 0.02 * hi + 0.002 * lo;
}

/**
 * Chen score shifted for the 36-card deck (strategy research, section 5):
 * the six is the lowest card, A-6 is connected (A-6-7-8-9 is a straight),
 * gaps cost less because straights are common, pairs are worth more (sets
 * come far more often), and offsuit hands without a broadway card lose a
 * point.
 */
function shortChenScore(a: number, b: number): number {
  const hi = Math.max(rankOf(a), rankOf(b));
  const lo = Math.min(rankOf(a), rankOf(b));
  const suited = suitOf(a) === suitOf(b);
  const pts = (r: number) => (r >= 9 ? chenPoints(r) : (r - 2) / 2);
  let s = pts(hi);
  if (hi === lo) {
    s = Math.max(7, s * 2);
  } else {
    if (suited) s += 2;
    let gap = hi - lo - 1;
    if (hi === 12) gap = Math.min(gap, lo - 4); // the ace below the six
    s -= gap <= 0 ? 0 : gap === 1 ? 1 : gap === 2 ? 2 : 3;
    if (gap <= 1 && hi < 10) s += 1;
    if (!suited && hi < 8) s -= 1;
  }
  s = Math.ceil(s);
  return s + (hi === lo ? 0.5 : 0) + 0.02 * hi + 0.002 * lo;
}

/** Percentile (0 = worst, 1 = best) of every two-card combination of a deck, indexed `a * 52 + b`. */
function percentileTable(codes: Int32Array, score: (a: number, b: number) => number): Float32Array {
  const combos: { a: number; b: number; s: number }[] = [];
  for (let i = 0; i < codes.length; i++) for (let j = i + 1; j < codes.length; j++) combos.push({ a: codes[i]!, b: codes[j]!, s: score(codes[i]!, codes[j]!) });
  const sorted = combos.map((c) => c.s).sort((x, y) => x - y);
  const t = new Float32Array(52 * 52);
  for (const c of combos) {
    let lo = 0;
    let hi = sorted.length;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (sorted[m]! < c.s - 1e-9) lo = m + 1;
      else hi = m;
    }
    let eq = lo;
    while (eq < sorted.length && sorted[eq]! <= c.s + 1e-9) eq++;
    const p = (lo + eq) / 2 / sorted.length;
    t[c.a * 52 + c.b] = p;
    t[c.b * 52 + c.a] = p;
  }
  return t;
}

let fullTable: Float32Array | null = null;
let shortTable: Float32Array | null = null;

/** Two-card percentiles for the deck: Hold'em's, or the short deck's own ranking of its 630 hands. */
export function pairTableFor(deck: 'full' | 'short'): Float32Array {
  if (deck === 'short') return (shortTable ??= percentileTable(deckOf(variantRules('shortDeck')), shortChenScore));
  return (fullTable ??= percentileTable(deckOf(variantRules('holdem')), chenScore));
}

/** Preflop percentile of a pair of card codes in Hold'em: share of all starting hands it beats (ties count half). */
export function pctOfCodes(a: number, b: number): number {
  return pairTableFor('full')[a * 52 + b]!;
}

export interface HoleInfo {
  /** 0 (worst) … 1 (best) among the starting hands of the game. */
  pct: number;
  /** The features below describe the best two cards of the hand. */
  pair: boolean;
  suited: boolean;
  hi: number;
  lo: number;
  gap: number;
}

/** Features of two card codes, with `pct` from `table`. */
export function twoCardInfo(a: number, b: number, table: Float32Array): HoleInfo {
  const hi = Math.max(rankOf(a), rankOf(b));
  const lo = Math.min(rankOf(a), rankOf(b));
  return { pct: table[a * 52 + b]!, pair: hi === lo, suited: suitOf(a) === suitOf(b), hi, lo, gap: hi - lo - 1 };
}

// ───────────────────────── Board texture and made hands ─────────────────────────

/** 0 (dry, rainbow, disconnected) … 1 (very wet: flush and straight draws everywhere). */
export function boardWetness(board: readonly Card[]): number {
  if (board.length < 3) return 0;
  const suits = [0, 0, 0, 0];
  let mask = 0;
  let paired = false;
  for (const c of board) {
    const code = cardCode(c);
    suits[suitOf(code)]!++;
    const r = rankOf(code);
    if (mask & (1 << r)) paired = true;
    mask |= 1 << r;
  }
  // bit 0 = ace low, bits 1..13 = deuce..ace
  const wide = (mask << 1) | (mask & (1 << 12) ? 1 : 0);
  let straightish = 0;
  for (let s = 0; s <= 9; s++) {
    let cnt = 0;
    for (let k = 0; k < 5; k++) if (wide & (1 << (s + k))) cnt++;
    if (cnt > straightish) straightish = cnt;
  }
  const maxSuit = Math.max(...suits);
  let w = 0;
  w += maxSuit >= 4 ? 0.5 : maxSuit === 3 ? 0.35 : maxSuit === 2 && board.length === 3 ? 0.1 : 0;
  w += straightish >= 4 ? 0.45 : straightish === 3 ? 0.3 : 0;
  if (paired) w -= 0.15;
  return Math.max(0, Math.min(1, w));
}

export interface MadeHand {
  /** Hand category 0 (high card) … 8 (straight flush). */
  category: number;
  /**
   * 0 nothing (or the board plays), 1 weak pair, 2 top pair or overpair,
   * 3 two pair, 4 trips or better. In the Omaha family every class needs one
   * category more (4 = a straight or better), because hands run that much
   * stronger there.
   */
  cls: 0 | 1 | 2 | 3 | 4;
  /** Unseen cards that would give the hand a straight or flush it lacks now (only while cards are to come). */
  drawOuts: number;
  /** One of those outs makes the best possible flush. */
  nutFlushDraw: boolean;
}

const holeBuf = new Int32Array(5);
const pairBuf = new Int32Array(2);
const boardBuf = new Int32Array(9);

/**
 * Value of `nh` hole codes in `holeBuf` on the first `nb` codes of `boardBuf`.
 * With `twoOf` the hand is judged by its best two cards, as it will be once
 * the coming discard is made.
 */
function heroValue(ev: CodeEvaluator, nh: number, nb: number, twoOf: boolean): number {
  if (!twoOf || nh <= 2) return ev(holeBuf, nh, boardBuf, nb);
  let best = -1;
  for (let i = 0; i < nh; i++) {
    for (let j = i + 1; j < nh; j++) {
      pairBuf[0] = holeBuf[i]!;
      pairBuf[1] = holeBuf[j]!;
      const v = ev(pairBuf, 2, boardBuf, nb);
      if (v > best) best = v;
    }
  }
  return best;
}

/**
 * The made hand of `hole` on `board` under the variant's rules, and its
 * draws when `wantOuts` (the caller knows whether more cards are coming).
 * `twoOf`: a discard down to two cards is still to come on this board.
 */
export function madeHand(variant: VariantId, hole: readonly Card[], board: readonly Card[], wantOuts: boolean, twoOf = false): MadeHand {
  const rules = variantRules(variant);
  const ev = evaluatorFor(variant);
  const deck = rules.deck;
  const exactlyTwo = rules.holeUse === 'exactlyTwo';
  const nh = Math.min(hole.length, 5);
  const nb = Math.min(board.length, 8);
  for (let i = 0; i < nh; i++) holeBuf[i] = cardCode(hole[i]!);
  for (let i = 0; i < nb; i++) boardBuf[i] = cardCode(board[i]!);
  const v = heroValue(ev, nh, nb, twoOf);
  const category = v < 0 ? 0 : valueCategory(v);
  let cls: 0 | 1 | 2 | 3 | 4 = 0;
  let holeMask = 0;
  for (let i = 0; i < nh; i++) holeMask |= 1 << rankOf(holeBuf[i]!);
  const usesHole = (r: number) => (holeMask & (1 << r)) !== 0;
  if (nb >= 3 && v >= 0) {
    const bv = evaluateCodes(boardBuf, nb, deck);
    let boardMax = 0;
    for (let i = 0; i < nb; i++) boardMax = Math.max(boardMax, rankOf(boardBuf[i]!));
    // With exactly two hole cards only three board cards play: two pair on the board counts as one.
    const bcat = valueCategory(bv);
    const improved = exactlyTwo ? category > (bcat >= 3 ? 3 : bcat === 2 ? 1 : bcat) : v !== bv;
    if (improved) {
      const p1 = (v >> 16) & 0xf;
      const p2 = (v >> 12) & 0xf;
      if (variantProfile(variant).nutGame) {
        if (category >= 4) cls = 4;
        else if (category === 3) cls = 3;
        else if (category === 2) cls = usesHole(p1) || usesHole(p2) ? 2 : 0;
        else if (category === 1) cls = usesHole(p1) && p1 >= boardMax ? 1 : 0;
      } else if (category >= 3) cls = 4;
      else if (category === 2) cls = usesHole(p1) || usesHole(p2) ? 3 : 0;
      else if (category === 1 && usesHole(p1)) cls = p1 >= boardMax ? 2 : 1;
    }
  } else if (nb < 3) {
    cls = category >= 1 ? 2 : 0;
  }
  let drawOuts = 0;
  let nutFlushDraw = false;
  if (wantOuts && nb >= 3 && nb < 8 && category < 4) {
    const used = new Uint8Array(52);
    for (let i = 0; i < nh; i++) used[holeBuf[i]!] = 1;
    for (let i = 0; i < nb; i++) used[boardBuf[i]!] = 1;
    const codes = deckOf(rules);
    for (let k = 0; k < codes.length; k++) {
      const c = codes[k]!;
      if (used[c]) continue;
      boardBuf[nb] = c;
      const nv = heroValue(ev, nh, nb + 1, twoOf);
      const ncat = valueCategory(nv);
      if (ncat !== 4 && ncat !== 5 && ncat !== 8) continue;
      // only count it when the board alone (plus the card) does not already make it
      if (!exactlyTwo && valueCategory(evaluateCodes(boardBuf, nb + 1, deck)) >= ncat) continue;
      drawOuts++;
      if (ncat >= 5 && !nutFlushDraw) nutFlushDraw = holdsTopOfSuit(suitOf(c), nh, nb, codes);
    }
  }
  return { category, cls, drawOuts, nutFlushDraw };
}

/** The hand holds the highest card of `suit` that is not on the board (codes of a suit rise with the rank). */
function holdsTopOfSuit(suit: number, nh: number, nb: number, codes: Int32Array): boolean {
  let top = -1;
  for (let k = 0; k < codes.length; k++) {
    const c = codes[k]!;
    if (suitOf(c) !== suit || c <= top) continue;
    let onBoard = false;
    for (let i = 0; i < nb; i++) if (boardBuf[i] === c) onBoard = true;
    if (!onBoard) top = c;
  }
  for (let i = 0; i < nh; i++) if (holeBuf[i] === top) return true;
  return false;
}
