import type { Card } from '../cards';
import { cardCode, evaluateCodes } from '../engine';
import type { RandomInt } from './types';

/** Rank index 0 (deuce) … 12 (ace) of a card code. */
export const rankOf = (code: number): number => code >> 2;
/** Suit index 0…3 of a card code. */
export const suitOf = (code: number): number => code & 3;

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

/** Percentile (0 = worst, 1 = best) of every two-card combination, indexed `a * 52 + b`. */
let pctTable: Float32Array | null = null;

function table(): Float32Array {
  if (pctTable) return pctTable;
  const combos: { a: number; b: number; s: number }[] = [];
  for (let a = 0; a < 52; a++) for (let b = a + 1; b < 52; b++) combos.push({ a, b, s: chenScore(a, b) });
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
  pctTable = t;
  return t;
}

/** Preflop percentile of a pair of card codes: share of all starting hands it beats (ties count half). */
export function pctOfCodes(a: number, b: number): number {
  return table()[a * 52 + b]!;
}

export interface HoleInfo {
  /** 0 (worst) … 1 (best). */
  pct: number;
  pair: boolean;
  suited: boolean;
  hi: number;
  lo: number;
  gap: number;
}

export function holeInfo(hole: readonly [Card, Card]): HoleInfo {
  const a = cardCode(hole[0]);
  const b = cardCode(hole[1]);
  const hi = Math.max(rankOf(a), rankOf(b));
  const lo = Math.min(rankOf(a), rankOf(b));
  return { pct: pctOfCodes(a, b), pair: hi === lo, suited: suitOf(a) === suitOf(b), hi, lo, gap: hi - lo - 1 };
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
  /** Hand category 0 (high card) … 8 (straight flush) from the evaluator. */
  category: number;
  /**
   * 0 nothing (or the board plays), 1 weak pair, 2 top pair or overpair,
   * 3 two pair, 4 trips or better.
   */
  cls: 0 | 1 | 2 | 3 | 4;
  /** Unseen cards that would give the hand a straight or flush it lacks now (flop and turn only). */
  drawOuts: number;
}

const buf = new Int32Array(8);

export function madeHand(hole: readonly [Card, Card], board: readonly Card[], wantOuts: boolean): MadeHand {
  const h0 = cardCode(hole[0]);
  const h1 = cardCode(hole[1]);
  let n = 0;
  buf[n++] = h0;
  buf[n++] = h1;
  const bc: number[] = [];
  for (const c of board) {
    const code = cardCode(c);
    bc.push(code);
    buf[n++] = code;
  }
  const v = evaluateCodes(buf, n);
  const category = v >> 20;
  let cls: 0 | 1 | 2 | 3 | 4 = 0;
  if (board.length >= 3) {
    const bv = evaluateCodes(bc, bc.length);
    const r0 = rankOf(h0);
    const r1 = rankOf(h1);
    const boardMax = Math.max(...bc.map(rankOf));
    if (v !== bv) {
      if (category >= 3) cls = 4;
      else if (category === 2) {
        const p1 = (v >> 16) & 0xf;
        const p2 = (v >> 12) & 0xf;
        cls = r0 === p1 || r1 === p1 || r0 === p2 || r1 === p2 ? 3 : 0;
      } else if (category === 1) {
        const p = (v >> 16) & 0xf;
        if (r0 === p || r1 === p) cls = p >= boardMax ? 2 : 1;
      }
    }
  } else {
    cls = category >= 1 ? 2 : 0;
  }
  let drawOuts = 0;
  if (wantOuts && board.length >= 3 && board.length <= 4 && category < 4) {
    const used = new Set<number>(bc);
    used.add(h0);
    used.add(h1);
    for (let c = 0; c < 52; c++) {
      if (used.has(c)) continue;
      buf[n] = c;
      const c2 = evaluateCodes(buf, n + 1) >> 20;
      if (c2 === 4 || c2 === 5 || c2 === 8) {
        // only count it when the board alone (plus the card) does not already make it
        bc.push(c);
        const bcat = evaluateCodes(bc, bc.length) >> 20;
        bc.pop();
        if (bcat < c2) drawOuts++;
      }
    }
  }
  return { category, cls, drawOuts };
}

// ───────────────────────── Monte Carlo equity ─────────────────────────

const dk = new Int32Array(52);
const heroBuf = new Int32Array(7);
const oppBuf = new Int32Array(7);

/**
 * Equity of `hole` on `board` against `opps` random opponents whose starting
 * hands are at least `minPct` (preflop percentile). Samples are cheap: keep
 * them to a few hundred.
 */
export function rangeEquity(
  hole: readonly [Card, Card],
  board: readonly Card[],
  opps: number,
  samples: number,
  randomInt: RandomInt,
  minPct: number,
  /** Chance (0–1) of rejecting an opponent hand that has not improved on the current board: models a range that bet. */
  airReject = 0,
): number {
  const h0 = cardCode(hole[0]);
  const h1 = cardCode(hole[1]);
  const bc = board.map(cardCode);
  const used = new Uint8Array(52);
  used[h0] = 1;
  used[h1] = 1;
  for (const c of bc) used[c] = 1;
  let n = 0;
  for (let c = 0; c < 52; c++) if (!used[c]) dk[n++] = c;
  const need = 5 - bc.length;
  if (opps < 1) return 1;
  if (need < 0 || n < opps * 2 + need) return 0.5;
  const t = table();
  heroBuf[0] = h0;
  heroBuf[1] = h1;
  for (let i = 0; i < bc.length; i++) {
    heroBuf[2 + i] = bc[i]!;
    oppBuf[2 + i] = bc[i]!;
  }
  const oppHands = new Int32Array(opps * 2);
  const boardCat = bc.length >= 3 && airReject > 0 ? evaluateCodes(bc, bc.length) >> 20 : -1;
  let total = 0;
  for (let s = 0; s < samples; s++) {
    let pos = 0;
    for (let o = 0; o < opps; o++) {
      for (let attempt = 0; attempt < 6; attempt++) {
        const i = pos + randomInt(n - pos);
        const tmp = dk[pos]!;
        dk[pos] = dk[i]!;
        dk[i] = tmp;
        const j = pos + 1 + randomInt(n - pos - 1);
        const tmp2 = dk[pos + 1]!;
        dk[pos + 1] = dk[j]!;
        dk[j] = tmp2;
        if (minPct > 0 && t[dk[pos]! * 52 + dk[pos + 1]!]! < minPct) continue;
        if (boardCat >= 0) {
          oppBuf[0] = dk[pos]!;
          oppBuf[1] = dk[pos + 1]!;
          if (evaluateCodes(oppBuf, 2 + bc.length) >> 20 <= boardCat && randomInt(1000) < airReject * 1000) continue;
        }
        break;
      }
      oppHands[o * 2] = dk[pos]!;
      oppHands[o * 2 + 1] = dk[pos + 1]!;
      pos += 2;
    }
    for (let k = 0; k < need; k++) {
      const i = pos + randomInt(n - pos);
      const tmp = dk[pos]!;
      dk[pos] = dk[i]!;
      dk[i] = tmp;
      heroBuf[2 + bc.length + k] = dk[pos]!;
      oppBuf[2 + bc.length + k] = dk[pos]!;
      pos++;
    }
    const hv = evaluateCodes(heroBuf, 7);
    let beaten = false;
    let ties = 0;
    for (let o = 0; o < opps; o++) {
      oppBuf[0] = oppHands[o * 2]!;
      oppBuf[1] = oppHands[o * 2 + 1]!;
      const ov = evaluateCodes(oppBuf, 7);
      if (ov > hv) {
        beaten = true;
        break;
      }
      if (ov === hv) ties++;
    }
    if (!beaten) total += 1 / (ties + 1);
  }
  return total / samples;
}
