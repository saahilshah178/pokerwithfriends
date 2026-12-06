import type { Card } from '../cards';
import { RED_RIVER_MAX_EXTRA, variantRules, type VariantId } from '../variants';
import { createDeck, type RandomInt } from './deck';
import { cardCode, variantEvaluator } from './evaluator';

export interface EquityOptions {
  /**
   * Monte Carlo sample count when the runouts are not enumerated. Default
   * 5000 (fewer for the variants whose hands are costly to evaluate:
   * 1500 for Omaha and Big O, 3000 for Lazy Pineapple).
   */
  samples?: number;
  /**
   * Enumerate every remaining board exactly when there are at most this many
   * (default 2000, which covers the flop, turn and river).
   */
  exactLimit?: number;
  /** Cards known to be out of the deck (e.g. the other board's cards when running it twice). */
  dead?: Card[];
  /** The game whose rules decide the hands (hole-card use, short deck, red river). Default 'holdem'. */
  variant?: VariantId;
}

function choose(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  let r = 1;
  for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1);
  return Math.round(r);
}

/** Hearts (suit index 2) and diamonds (1) are red. */
function isRedCode(code: number): boolean {
  const s = code & 3;
  return s === 1 || s === 2;
}

/** Upper bound on the leaves of the ordered red-river enumeration from `r` cards, `red` of them red, `k` extra cards at most. */
function redLeaves(r: number, red: number, k: number): number {
  if (k <= 0) return 1;
  // Every card ends the chain unless it is red and more extras may follow.
  return k === 1 ? r : r - red + red * redLeaves(r - 1, red - 1, k - 1);
}

/**
 * Win probability of each hand (0–1, ties split evenly) given a partial
 * board, under the rules of `opts.variant` (default Hold'em): any number of
 * hole cards per hand, exactly-two / up-to-two hole-card rules, the short
 * deck, and the red-river continuation (the board grows past five cards
 * while its newest card is red, up to `RED_RIVER_MAX_EXTRA` extra cards).
 * The result sums to 1. Hands that no rule can rank yet still get their
 * share of the final boards.
 *
 * Exact when few boards remain (see `exactLimit`), otherwise Monte Carlo
 * with `samples` random completions drawn with `randomInt`.
 */
export function computeEquity(
  hands: readonly (readonly Card[])[],
  board: readonly Card[],
  randomInt: RandomInt,
  opts: EquityOptions = {},
): number[] {
  const nh = hands.length;
  if (nh === 0) return [];
  if (nh === 1) return [1];
  const rules = variantRules(opts.variant ?? 'holdem');
  const maxBoard = 5 + (rules.redRiver ? RED_RIVER_MAX_EXTRA : 0);
  if (board.length > maxBoard) throw new Error(`board has more than ${maxBoard} cards`);
  const evaluate = variantEvaluator(rules);
  const inDeck = new Set(createDeck(rules.deck));
  const used = new Set<number>();
  const take = (c: Card) => {
    const code = cardCode(c);
    if (!inDeck.has(c)) throw new Error(`${c} is not in the ${rules.deck} deck`);
    if (used.has(code)) throw new Error(`duplicate card ${c}`);
    used.add(code);
    return code;
  };
  const holeCodes = hands.map((h) => Int32Array.from(h.map(take)));
  const boardBuf = new Int32Array(maxBoard);
  board.forEach((c, i) => (boardBuf[i] = take(c)));
  for (const d of opts.dead ?? []) used.add(cardCode(d));
  const rest: number[] = [];
  for (const c of inDeck) {
    const code = cardCode(c);
    if (!used.has(code)) rest.push(code);
  }

  const complete = (len: number): boolean => {
    if (len < 5) return false;
    if (!rules.redRiver || len - 5 >= RED_RIVER_MAX_EXTRA) return true;
    return !isRedCode(boardBuf[len - 1]!);
  };

  const wins = new Float64Array(nh);
  const vals = new Float64Array(nh);
  let total = 0;
  const score = (len: number, weight: number) => {
    let best = -2;
    let count = 0;
    for (let h = 0; h < nh; h++) {
      const hc = holeCodes[h]!;
      const v = evaluate(hc, hc.length, boardBuf, len);
      vals[h] = v;
      if (v > best) {
        best = v;
        count = 1;
      } else if (v === best) count++;
    }
    const share = weight / count;
    for (let h = 0; h < nh; h++) if (vals[h] === best) wins[h]! += share;
    total += weight;
  };

  const start = board.length;
  const exactLimit = opts.exactLimit ?? 2000;
  const monteCarlo = () => {
    const defaultSamples = rules.holeUse === 'exactlyTwo' ? 1500 : rules.holeUse === 'upToTwo' ? 3000 : 5000;
    const samples = Math.max(1, Math.floor(opts.samples ?? defaultSamples));
    const deck = rest.slice();
    for (let s = 0; s < samples; s++) {
      // Partial Fisher–Yates: draw distinct cards until the board is complete.
      let len = start;
      for (let i = 0; !complete(len); i++) {
        const j = i + randomInt(deck.length - i);
        const tmp = deck[i]!;
        deck[i] = deck[j]!;
        deck[j] = tmp;
        boardBuf[len++] = deck[i]!;
      }
      score(len, 1);
    }
  };

  if (complete(start)) score(start, 1);
  else if (!rules.redRiver) {
    const need = 5 - start;
    if (choose(rest.length, need) <= exactLimit) {
      const rec = (from: number, len: number) => {
        if (len === 5) {
          score(5, 1);
          return;
        }
        for (let i = from; i < rest.length; i++) {
          boardBuf[len] = rest[i]!;
          rec(i + 1, len + 1);
        }
      };
      rec(0, start);
    } else monteCarlo();
  } else {
    const red = rest.filter(isRedCode).length;
    const extrasLeft = 5 + RED_RIVER_MAX_EXTRA - start;
    if (start >= 5 && redLeaves(rest.length, red, extrasLeft) <= Math.max(exactLimit, 20000)) {
      // The chain's cards come one at a time, so enumerate them in order, each weighted by its probability.
      const inUse = new Uint8Array(rest.length);
      const rec = (len: number, weight: number, avail: number) => {
        if (complete(len)) {
          score(len, weight);
          return;
        }
        const w = weight / avail;
        for (let i = 0; i < rest.length; i++) {
          if (inUse[i]) continue;
          inUse[i] = 1;
          boardBuf[len] = rest[i]!;
          rec(len + 1, w, avail - 1);
          inUse[i] = 0;
        }
      };
      rec(start, 1, rest.length);
    } else monteCarlo();
  }
  return Array.from(wins, (w) => w / total);
}
