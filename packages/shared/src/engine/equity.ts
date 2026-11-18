import type { Card } from '../cards';
import type { RandomInt } from './deck';
import { cardCode, evaluateCodes } from './evaluator';

export interface EquityOptions {
  /** Monte Carlo sample count when the runouts are not enumerated. Default 5000. */
  samples?: number;
  /**
   * Enumerate every remaining board exactly when there are at most this many
   * (default 2000, which covers the flop, turn and river).
   */
  exactLimit?: number;
  /** Cards known to be out of the deck (e.g. the first board when running it twice). */
  dead?: Card[];
}

function choose(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  let r = 1;
  for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1);
  return Math.round(r);
}

/**
 * Win probability of each hand (0–1, ties split evenly) given a partial
 * board of 0–5 cards. The result sums to 1.
 *
 * Exact when few boards remain (see `exactLimit`), otherwise Monte Carlo
 * with `samples` random completions drawn with `randomInt`.
 */
export function computeEquity(
  hands: [Card, Card][],
  board: Card[],
  randomInt: RandomInt,
  opts: EquityOptions = {},
): number[] {
  const nh = hands.length;
  if (nh === 0) return [];
  if (nh === 1) return [1];
  if (board.length > 5) throw new Error('board has more than 5 cards');
  const used = new Set<number>();
  const take = (c: Card) => {
    const code = cardCode(c);
    if (used.has(code)) throw new Error(`duplicate card ${c}`);
    used.add(code);
    return code;
  };
  const holeCodes = hands.map(([a, b]) => [take(a), take(b)] as const);
  const boardCodes = board.map(take);
  for (const d of opts.dead ?? []) {
    const code = cardCode(d);
    if (!used.has(code)) used.add(code);
  }
  const rest: number[] = [];
  for (let c = 0; c < 52; c++) if (!used.has(c)) rest.push(c);
  const need = 5 - boardCodes.length;

  const wins = new Float64Array(nh);
  const buf = new Int32Array(7);
  for (let i = 0; i < boardCodes.length; i++) buf[2 + i] = boardCodes[i]!;
  const vals = new Float64Array(nh);

  const score = () => {
    let best = -1;
    let count = 0;
    for (let h = 0; h < nh; h++) {
      const hc = holeCodes[h]!;
      buf[0] = hc[0];
      buf[1] = hc[1];
      const v = evaluateCodes(buf, 7);
      vals[h] = v;
      if (v > best) {
        best = v;
        count = 1;
      } else if (v === best) count++;
    }
    const share = 1 / count;
    for (let h = 0; h < nh; h++) if (vals[h] === best) wins[h]! += share;
  };

  let total = 0;
  const exactLimit = opts.exactLimit ?? 2000;
  if (choose(rest.length, need) <= exactLimit) {
    const base = 2 + boardCodes.length;
    const rec = (start: number, depth: number) => {
      if (depth === need) {
        score();
        total++;
        return;
      }
      for (let i = start; i < rest.length; i++) {
        buf[base + depth] = rest[i]!;
        rec(i + 1, depth + 1);
      }
    };
    rec(0, 0);
  } else {
    const samples = Math.max(1, Math.floor(opts.samples ?? 5000));
    const deck = rest.slice();
    const base = 2 + boardCodes.length;
    for (let s = 0; s < samples; s++) {
      // Partial Fisher–Yates: draw `need` distinct cards.
      for (let i = 0; i < need; i++) {
        const j = i + randomInt(deck.length - i);
        const tmp = deck[i]!;
        deck[i] = deck[j]!;
        deck[j] = tmp;
        buf[base + i] = deck[i]!;
      }
      score();
      total++;
    }
  }
  return Array.from(wins, (w) => w / total);
}
