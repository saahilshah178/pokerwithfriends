// Test helpers for the bot tests: context builders, a random context generator and an engine-backed table simulation.
import type { Card } from '../cards';
import {
  advance,
  applyAction,
  createDeck,
  legalActionsFor,
  seededRandomInt,
  shuffleInPlace,
  startHand,
  chipsInMiddle,
  type HandState,
} from '../engine';
import type { BotLevel, LegalActions, Street } from '../protocol';
import { decideBotAction, type BotContext, type BotDecision, type RandomInt } from './index';

export const c2 = (a: string, b: string): [Card, Card] => [a as Card, b as Card];
export const cs = (s: string): Card[] => s.split(' ').filter(Boolean) as Card[];

export function isLegal(ctx: BotContext, d: BotDecision): boolean {
  const L = ctx.legal;
  switch (d.action) {
    case 'fold':
      return !L.canCheck;
    case 'check':
      return L.canCheck;
    case 'call':
      return !L.canCheck && L.callAmount > 0;
    case 'raise':
      return L.canRaise && Number.isInteger(d.amount) && d.amount >= L.minRaiseTo && d.amount <= L.maxRaiseTo;
  }
}

export interface CtxSpec {
  level?: BotLevel;
  hole: [Card, Card];
  board?: Card[];
  bb?: number;
  stack?: number;
  pot?: number;
  currentBet?: number;
  myBet?: number;
  tableSize?: number;
  playersInHand?: number;
  playersBehind?: number;
  seatsFromButton?: number;
  raisesThisRound?: number;
  wasAggressor?: boolean;
  canRaise?: boolean;
}

/** Builds a consistent context from a few numbers. */
export function mkCtx(s: CtxSpec): BotContext {
  const board = s.board ?? [];
  const street: Street = board.length === 0 ? 'preflop' : board.length === 3 ? 'flop' : board.length === 4 ? 'turn' : 'river';
  const bb = s.bb ?? 10;
  const stack = s.stack ?? 100 * bb;
  const currentBet = s.currentBet ?? (street === 'preflop' ? bb : 0);
  const myBet = s.myBet ?? 0;
  const call = Math.min(Math.max(0, currentBet - myBet), stack);
  const maxRaiseTo = myBet + stack;
  const canRaise = (s.canRaise ?? true) && stack > call;
  const minRaiseTo = Math.min(maxRaiseTo, currentBet + Math.max(bb, currentBet));
  const legal: LegalActions = { canCheck: call === 0, callAmount: call, canRaise, minRaiseTo, maxRaiseTo };
  const n = s.tableSize ?? 6;
  const inHand = s.playersInHand ?? 2;
  return {
    level: s.level ?? 'medium',
    hole: s.hole,
    board,
    street,
    legal,
    pot: s.pot ?? (street === 'preflop' ? 1.5 * bb + currentBet - bb : 2 * currentBet + 4 * bb),
    currentBet,
    myBet,
    stack,
    bigBlind: bb,
    playersInHand: inHand,
    playersWithChips: inHand,
    playersBehind: s.playersBehind ?? 0,
    seatsFromButton: s.seatsFromButton ?? 0,
    tableSize: n,
    raisesThisRound: s.raisesThisRound ?? (currentBet > (street === 'preflop' ? bb : 0) ? 1 : 0),
    wasAggressor: s.wasAggressor ?? false,
  };
}

/** Random but internally consistent context, from heads-up to ten-handed and from 1 chip to very deep. */
export function randomContext(rnd: RandomInt, level: BotLevel): BotContext {
  const deck = createDeck();
  shuffleInPlace(deck, rnd);
  const boardLen = [0, 3, 4, 5][rnd(4)]!;
  const bbs = [1, 2, 10, 20, 50, 100, 1000];
  const bb = bbs[rnd(bbs.length)]!;
  const depth = [0.0, 0.5, 2, 5, 10, 20, 50, 100, 300, 2000][rnd(10)]!;
  const stack = Math.max(1, Math.round(depth * bb * (0.5 + rnd(100) / 100)));
  const street: Street = boardLen === 0 ? 'preflop' : boardLen === 3 ? 'flop' : boardLen === 4 ? 'turn' : 'river';
  const tableSize = 2 + rnd(9);
  const inHand = 2 + rnd(tableSize - 1);
  const facing = rnd(100) < 60;
  const pot = Math.round(bb * (1.5 + rnd(60) * (rnd(4) === 0 ? 8 : 1)));
  let currentBet = 0;
  let myBet = 0;
  if (street === 'preflop') {
    currentBet = bb;
    myBet = rnd(3) === 0 ? bb : rnd(2) === 0 ? Math.floor(bb / 2) : 0;
    if (facing) currentBet = Math.max(bb, Math.round(bb * (2 + rnd(40) / (1 + rnd(4)))));
  } else if (facing) {
    currentBet = Math.max(1, Math.round((pot / 3) * (1 + rnd(6) / 2) * (0.3 + rnd(100) / 100)));
  }
  if (currentBet < myBet) myBet = 0;
  if (!facing && street === 'preflop') myBet = currentBet; // big blind option
  const call = Math.min(currentBet - myBet, stack);
  const maxRaiseTo = myBet + stack;
  const canRaise = stack > call && rnd(100) < 90;
  let minRaiseTo = Math.min(maxRaiseTo, currentBet + Math.max(bb, currentBet - myBet) + (rnd(3) === 0 ? 0 : 0));
  if (rnd(8) === 0) minRaiseTo = maxRaiseTo;
  const legal: LegalActions = { canCheck: call === 0, callAmount: call, canRaise, minRaiseTo, maxRaiseTo };
  return {
    level,
    hole: [deck[0]!, deck[1]!],
    board: deck.slice(2, 2 + boardLen),
    street,
    legal,
    pot: pot + currentBet,
    currentBet,
    myBet,
    stack,
    bigBlind: bb,
    playersInHand: inHand,
    playersWithChips: 1 + rnd(inHand),
    playersBehind: rnd(inHand),
    seatsFromButton: rnd(tableSize),
    tableSize,
    raisesThisRound: facing ? rnd(4) : 0,
    wasAggressor: rnd(2) === 0,
  };
}

// ───────────────────────── Engine-backed simulation ─────────────────────────

const STREETS: Street[] = ['preflop', 'flop', 'turn', 'river'];

/** The context a human in `seat` would see, built from the engine state. */
export function contextFromState(state: HandState, seat: number, level: BotLevel): BotContext {
  const legal = legalActionsFor(state, seat)!;
  const n = state.seats.length;
  const idx = state.seats.findIndex((p) => p.seat === seat);
  const me = state.seats[idx]!;
  const btnIdx = state.seats.findIndex((p) => p.seat === state.buttonSeat);
  const bbIdx = state.seats.findIndex((p) => p.seat === state.bbSeat);
  const first = state.street === 'preflop' ? (bbIdx + 1) % n : (btnIdx + 1) % n;
  let behind = 0;
  let seenMe = false;
  for (let k = 0; k < n; k++) {
    const p = state.seats[(first + k) % n]!;
    if (p === me) {
      seenMe = true;
      continue;
    }
    if (seenMe && !p.folded && !p.allIn) behind++;
  }
  const raises = state.log.filter((a) => a.street === state.street && (a.type === 'bet' || a.type === 'raise')).length;
  const prev = STREETS[STREETS.indexOf(state.street) - 1];
  let wasAggressor = false;
  if (prev) {
    const last = [...state.log].reverse().find((a) => a.street === prev && (a.type === 'bet' || a.type === 'raise'));
    wasAggressor = last?.seat === seat;
  }
  const live = state.seats.filter((p) => !p.folded);
  return {
    level,
    hole: me.cards,
    board: state.boards[0]!.slice(),
    street: state.street,
    legal,
    pot: chipsInMiddle(state),
    currentBet: state.currentBet,
    myBet: me.bet,
    stack: me.stack,
    bigBlind: state.blinds.bb,
    playersInHand: live.length,
    playersWithChips: live.filter((p) => !p.allIn).length,
    playersBehind: behind,
    seatsFromButton: (btnIdx - idx + n) % n,
    tableSize: n,
    raisesThisRound: raises,
    wasAggressor,
  };
}

export interface SimResult {
  /** Net chips per level, summed over all seats and hands. */
  net: Record<BotLevel, number>;
  /** Number of seat-hands per level. */
  seatHands: Record<BotLevel, number>;
  hands: number;
  decisions: number;
}

/**
 * Plays `hands` cash-game hands (everybody restacked to `stackBB` big blinds
 * each hand) with the real engine. Levels are rotated through the seats so that
 * seat and position effects cancel out.
 */
export function simulate(
  levels: BotLevel[],
  hands: number,
  seed: number,
  stackBB = 100,
  bb = 20,
  onDecision?: (ctx: BotContext, d: BotDecision) => void,
): SimResult {
  const n = levels.length;
  const rnd = seededRandomInt(seed);
  const net: Record<BotLevel, number> = { easy: 0, medium: 0, hard: 0 };
  const seatHands: Record<BotLevel, number> = { easy: 0, medium: 0, hard: 0 };
  let decisions = 0;
  for (let h = 0; h < hands; h++) {
    const levelOf = (seat: number): BotLevel => levels[(seat + h) % n]!;
    const deck = createDeck();
    shuffleInPlace(deck, rnd);
    const start = stackBB * bb;
    let { state } = startHand({
      n: h + 1,
      players: levels.map((_, seat) => ({ seat, playerId: `p${seat}`, stack: start })),
      buttonSeat: h % n,
      blinds: { sb: bb / 2, bb, ante: 0, anteType: 'classic' },
      deck,
      options: { runItTwice: 'off', autoMuck: true, sevenDeuceBounty: 0 },
    });
    let guard = 0;
    while (state.waiting.kind !== 'complete') {
      if (++guard > 500) throw new Error('hand did not finish');
      const w = state.waiting;
      if (w.kind === 'action') {
        const ctx = contextFromState(state, w.seat, levelOf(w.seat));
        const d = decideBotAction(ctx, rnd);
        decisions++;
        onDecision?.(ctx, d);
        const r = applyAction(state, w.seat, d.action === 'raise' ? { type: 'raise', amount: d.amount } : { type: d.action });
        if (!r.ok) throw new Error(`illegal bot action ${JSON.stringify(d)}: ${r.error}`);
        state = r.state;
      } else if (w.kind === 'advance') {
        const r = advance(state);
        if (!r.ok) throw new Error(r.error);
        state = r.state;
      } else {
        throw new Error(`unexpected wait ${w.kind}`);
      }
    }
    for (const p of state.seats) {
      const lv = levelOf(p.seat);
      net[lv] += p.stack - start;
      seatHands[lv]++;
    }
  }
  return { net, seatHands, hands, decisions };
}
