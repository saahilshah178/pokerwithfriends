import type { Card } from '../cards';
import { cardCode, evaluateCodes, valueCategory } from '../engine';
import { RED_RIVER_MAX_EXTRA, variantRules, type VariantId } from '../variants';
import { deckOf, evaluatorFor, pairTableFor, rankOf } from './cardinfo';
import { startScorer } from './starting';
import type { Env } from './common';
import type { RandomInt } from './types';

/**
 * Monte Carlo equity for every variant, with the engine's allocation-free
 * evaluator. What the simulation knows about the game:
 * - the variant's deck and hand rules (exactly two in Omaha, at most two in
 *   Lazy Pineapple, short-deck rankings);
 * - two boards in Double Board, each worth half of the pot;
 * - the red-river continuation: a board keeps growing while its newest card
 *   is red, up to `RED_RIVER_MAX_EXTRA` extra cards;
 * - discards: hands dealt three or four cards and cut to two keep their best
 *   two (by preflop value when the discard comes before the flop, by the
 *   hand they make on the flop otherwise), and the bot's own coming discard
 *   is played out for each pair it could keep;
 * - what opponents show (Face-Up) and whether they redrew (Hollywood).
 */
export interface EquityInput {
  variant: VariantId;
  hole: readonly Card[];
  /** One board, or two in Double Board. */
  boards: readonly (readonly Card[])[];
  /** Opponents to simulate. */
  opps: number;
  samples: number;
  rnd: RandomInt;
  /** Opponents' starting hands are at least this preflop percentile. */
  minPct: number;
  /** Chance (0–1) of rejecting an opponent hand that has not improved on the board: models a range that bet. */
  airReject?: number;
  /** Known hole cards of the simulated opponents, one list per opponent (Face-Up). */
  shown?: readonly (readonly Card[])[];
  /** Other cards known to be out of the deck. */
  dead?: readonly Card[];
  /** How many of the simulated opponents (counted from the last) swapped their hands: random cards, no range floor. */
  randomOpps?: number;
  /** Range floor for opponents who kept their hand when they could have swapped it (Hollywood). */
  keptFloor?: number;
  /** Hole cards the bot still has to throw away (`BotContext.discardsToCome`). */
  discardsToCome?: number;
}

export interface EquityResult {
  /** Share of the pot the hand wins on average (0–1; two boards count half each). */
  eq: number;
  /**
   * When the bot's discard comes before any further card: the equity of
   * keeping each pair of hole cards (`keeps[i]` are indexes into the hole),
   * and `eq` is the best of them.
   */
  keeps: (readonly [number, number])[] | null;
  keepEq: number[] | null;
}

/** Selection bias of Face-Up Hold'em: players tend to show their lower card, so a hidden card below the shown one is less likely. */
const HIDDEN_LOW_REJECT = 0.4;

const isRed = (code: number): boolean => {
  const s = code & 3;
  return s === 1 || s === 2;
};

function pairsOf(n: number): (readonly [number, number])[] {
  const out: [number, number][] = [];
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) out.push([i, j]);
  return out;
}

export function variantEquity(input: EquityInput): EquityResult {
  const rules = variantRules(input.variant);
  const ev = evaluatorFor(input.variant);
  const rnd = input.rnd;
  const deckKind = rules.deck;
  const pctTable = pairTableFor(deckKind);
  const hero = Int32Array.from(input.hole.slice(0, 5).map(cardCode));
  const nh = hero.length;
  const nBoards = Math.max(1, Math.min(2, input.boards.length));
  const maxBoard = 5 + (rules.redRiver ? RED_RIVER_MAX_EXTRA : 0);
  const boardStart: Int32Array[] = [];
  for (let b = 0; b < nBoards; b++) boardStart.push(Int32Array.from((input.boards[b] ?? []).slice(0, maxBoard).map(cardCode)));
  const nb0 = boardStart[0]!.length;
  const opps = Math.max(0, Math.floor(input.opps));
  const none: EquityResult = { eq: 0.5, keeps: null, keepEq: null };
  if (opps < 1) return { eq: 1, keeps: null, keepEq: null };
  if (nh < 1) return none;

  // ── Discards: who holds how many cards, and when they cut to two ──
  const discard = rules.discard;
  const pending = discard !== null && (input.discardsToCome ?? 0) > 0 && nh > 2;
  const done = discard !== null && !pending && nh < rules.holeCards;
  const holdN = nh;
  const dealN = done ? rules.holeCards : holdN;
  /** Board length at which the cut happens (0 = before the flop). */
  const cutAt = discard?.after === 'preflop' ? 0 : 3;
  // The bot's own cut, when nothing more is dealt before it: try every pair it could keep.
  const heroSubsets = pending && nb0 >= cutAt;
  // Hands cut during the simulation, once the flop is out (Crazy Pineapple and Irish before the flop).
  const cutInSim = pending && nb0 < cutAt;
  const keeps = heroSubsets ? pairsOf(nh) : null;
  const keepWins = keeps ? new Float64Array(keeps.length) : null;

  // ── Known cards and the deck ──
  const shown: number[][] = [];
  for (let o = 0; o < opps; o++) shown.push((input.shown?.[o] ?? []).slice(0, dealN).map(cardCode));
  const used = new Uint8Array(52);
  for (const c of hero) used[c] = 1;
  for (const b of boardStart) for (const c of b) used[c] = 1;
  for (const s of shown) for (const c of s) used[c] = 1;
  for (const c of input.dead ?? []) used[cardCode(c)] = 1;
  const deck = new Int32Array(52);
  let n = 0;
  for (const c of deckOf(rules)) if (!used[c]) deck[n++] = c;
  let needBoard = 0;
  for (const b of boardStart) needBoard += Math.max(0, maxBoard - b.length);
  let needHands = 0;
  for (let o = 0; o < opps; o++) needHands += dealN - Math.min(dealN, shown[o]?.length ?? 0);
  if (n < needHands + Math.min(needBoard, nBoards * 5)) return none;

  // ── Ranges ──
  const scorer = startScorer(input.variant, dealN);
  const floor = new Float64Array(opps);
  const randomOpps = Math.max(0, Math.min(opps, input.randomOpps ?? 0));
  for (let o = 0; o < opps; o++) {
    const pct = o >= opps - randomOpps ? input.minPct * 0.5 : Math.max(input.minPct, input.keptFloor ?? 0);
    floor[o] = pct > 0 ? scorer.floorFor(pct) : -Infinity;
  }
  const airReject = input.airReject ?? 0;
  let boardCat = -1;
  if (nb0 >= 3 && airReject > 0) {
    const bc = valueCategory(evaluateCodes(boardStart[0]!, nb0, deckKind));
    boardCat = rules.holeUse === 'exactlyTwo' ? (bc >= 3 ? 3 : bc === 2 ? 1 : bc) : bc;
  }

  // ── Scratch ──
  const hands = new Int32Array(opps * 5); // the cards each opponent plays with
  const handN = new Int32Array(opps);
  const heroHand = new Int32Array(5);
  const pair = new Int32Array(2);
  const boards = boardStart.map(() => new Int32Array(maxBoard));
  const lens = new Int32Array(nBoards);
  const cand = new Int32Array(5);
  const oppHand = new Int32Array(5);
  const flop3 = nb0 >= 3 ? boardStart[0]!.slice(0, 3) : null;
  const cutNow = done || (pending && !cutInSim);
  /** Value of opponent `o`'s hand on a board. */
  const evalOpp = (o: number, board: Int32Array, len: number): number => {
    for (let i = 0; i < handN[o]!; i++) oppHand[i] = hands[o * 5 + i]!;
    return ev(oppHand, handN[o]!, board, len);
  };

  /** The two of `k` cards at `src[off]` that make the best hand on the flop (or by preflop value before it); written to `out[outOff]`. */
  const cutToTwo = (src: Int32Array, off: number, k: number, out: Int32Array, outOff: number, flop: Int32Array | null): void => {
    let best = -Infinity;
    let bi = 0;
    let bj = 1;
    for (let i = 0; i < k; i++) {
      for (let j = i + 1; j < k; j++) {
        let v: number;
        if (flop) {
          pair[0] = src[off + i]!;
          pair[1] = src[off + j]!;
          v = ev(pair, 2, flop, 3);
        } else v = pctTable[src[off + i]! * 52 + src[off + j]!]!;
        if (v > best) {
          best = v;
          bi = i;
          bj = j;
        }
      }
    }
    out[outOff] = src[off + bi]!;
    out[outOff + 1] = src[off + bj]!;
  };

  const complete = (b: number): boolean => {
    const len = lens[b]!;
    if (len < 5) return false;
    if (!rules.redRiver || len >= maxBoard) return true;
    return !isRed(boards[b]![len - 1]!);
  };

  let pos = 0;
  /** Moves a random undealt card to `deck[pos]` and returns it. */
  const draw = (): number => {
    const i = pos + rnd(n - pos);
    const t = deck[pos]!;
    deck[pos] = deck[i]!;
    deck[i] = t;
    return deck[pos++]!;
  };

  let total = 0;
  const samples = Math.max(1, Math.floor(input.samples));
  for (let s = 0; s < samples; s++) {
    pos = 0;
    // Opponents' hands, drawn from their ranges
    for (let o = 0; o < opps; o++) {
      const known = shown[o]!;
      const k = Math.min(known.length, dealN);
      for (let i = 0; i < k; i++) cand[i] = known[i]!;
      const start = pos;
      for (let attempt = 0; attempt < 6; attempt++) {
        pos = start;
        for (let i = k; i < dealN; i++) cand[i] = draw();
        // the last attempt is kept whatever it is, so the hand is set before it is judged
        if (cutNow) {
          // The cut has been made already, or is made now with what is known
          cutToTwo(cand, 0, dealN, hands, o * 5, discard?.after === 'flop' ? flop3 : null);
          handN[o] = 2;
        } else {
          for (let i = 0; i < dealN; i++) hands[o * 5 + i] = cand[i]!;
          handN[o] = dealN;
        }
        if (floor[o]! > -Infinity && scorer.score(cand, 0, dealN) < floor[o]!) continue;
        if (k === 1 && dealN === 2 && rankOf(cand[1]!) < rankOf(cand[0]!) && rnd(1000) < HIDDEN_LOW_REJECT * 1000) continue;
        if (boardCat >= 0 && valueCategory(evalOpp(o, boardStart[0]!, nb0)) <= boardCat && rnd(1000) < airReject * 1000) continue;
        break;
      }
    }
    // The boards, card by card
    for (let b = 0; b < nBoards; b++) {
      const src = boardStart[b]!;
      for (let i = 0; i < src.length; i++) boards[b]![i] = src[i]!;
      lens[b] = src.length;
    }
    let heroN = nh;
    for (let i = 0; i < nh; i++) heroHand[i] = hero[i]!;
    if (cutInSim) {
      while (lens[0]! < 3 && pos < n) boards[0]![lens[0]!++] = draw();
      const flop = boards[0]!;
      for (let o = 0; o < opps; o++) {
        cutToTwo(hands, o * 5, handN[o]!, hands, o * 5, flop);
        handN[o] = 2;
      }
      cutToTwo(hero, 0, nh, heroHand, 0, flop);
      heroN = 2;
    }
    for (let b = 0; b < nBoards; b++) while (!complete(b) && pos < n) boards[b]![lens[b]!++] = draw();

    // Showdown on each board
    let share = 0;
    for (let b = 0; b < nBoards; b++) {
      const board = boards[b]!;
      const len = lens[b]!;
      if (keeps) {
        let best = -2;
        let at = 0;
        for (let o = 0; o < opps; o++) {
          const v = evalOpp(o, board, len);
          if (v > best) (best = v), (at = 1);
          else if (v === best) at++;
        }
        for (let k = 0; k < keeps.length; k++) {
          pair[0] = hero[keeps[k]![0]]!;
          pair[1] = hero[keeps[k]![1]]!;
          const hv = ev(pair, 2, board, len);
          keepWins![k]! += (hv > best ? 1 : hv === best ? 1 / (at + 1) : 0) / nBoards;
        }
        continue;
      }
      const hv = ev(heroHand, heroN, board, len);
      let beaten = false;
      let ties = 0;
      for (let o = 0; o < opps; o++) {
        const ov = evalOpp(o, board, len);
        if (ov > hv) {
          beaten = true;
          break;
        }
        if (ov === hv) ties++;
      }
      if (!beaten) share += 1 / (ties + 1);
    }
    total += share / nBoards;
  }
  if (keeps) {
    const keepEq = Array.from(keepWins!, (w) => w / samples);
    return { eq: Math.max(...keepEq), keeps, keepEq };
  }
  return { eq: total / samples, keeps: null, keepEq: null };
}

/** Opponents the bot simulates in this spot: past `profile.maxOpps` the equity barely moves and the cost grows. */
export function simulatedOpps(e: Env, cap = e.profile.maxOpps): number {
  return Math.max(1, Math.min(e.opps, cap));
}

/** Hollywood: a hand kept when it could have been swapped is rarely among the worst (those get redrawn). */
const KEPT_FLOOR = 0.12;

/**
 * Equity of the bot's hand in its spot: `samples` is the Hold'em budget,
 * scaled for the variant's cost; opponents who show cards play them, the
 * rest of what is shown is dead; in Hollywood the opponents who redrew hold
 * random hands and the others kept hands they liked.
 */
export function spotEquity(e: Env, opps: number, samples: number, minPct: number, airReject = 0): EquityResult {
  const { ctx, profile } = e;
  const shownAll = (ctx.opponentsShown ?? []).filter((s) => s.length > 0);
  const redrew = e.rules.redraw ? Math.min(opps, Math.max(0, ctx.opponentsRedrew ?? 0)) : 0;
  return variantEquity({
    variant: ctx.variant,
    hole: ctx.hole,
    boards: e.boards,
    opps,
    samples: Math.max(24, Math.round(samples * profile.sampleScale)),
    rnd: e.rnd,
    minPct,
    airReject: airReject * profile.airScale,
    shown: shownAll.slice(0, opps),
    dead: shownAll.slice(opps).flat(),
    randomOpps: redrew,
    keptFloor: e.rules.redraw ? KEPT_FLOOR : 0,
    discardsToCome: ctx.discardsToCome ?? 0,
  });
}
