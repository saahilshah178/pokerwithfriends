// Test helpers for the bot tests: context builders, a random context generator and an engine-backed table simulation.
import type { Card } from '../cards';
import {
  advance,
  applyAction,
  applyChoice,
  choiceFor,
  createDeck,
  legalActionsFor,
  seededRandomInt,
  shuffleInPlace,
  startHand,
  chipsInMiddle,
  type HandState,
} from '../engine';
import type { BetLimit, BotLevel, LegalActions, Street } from '../protocol';
import { RED_RIVER_MAX_EXTRA, STREETS, streetOfBoardSize, variantRules, type VariantId } from '../variants';
import { decideBotAction, decideBotChoice, type BotChoice, type BotChoiceContext, type BotContext, type BotDecision, type RandomInt } from './index';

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

/** A valid answer of the kind asked: `count` distinct in-range indexes, or a redraw flag. */
export function isValidChoice(ctx: BotChoiceContext, c: BotChoice): boolean {
  if (c.kind !== ctx.kind) return false;
  if (c.kind === 'redraw') return typeof c.redraw === 'boolean';
  return (
    c.cards.length === ctx.count &&
    new Set(c.cards).size === ctx.count &&
    c.cards.every((i) => Number.isInteger(i) && i >= 0 && i < ctx.hole.length)
  );
}

/** Legal actions as the engine computes them, pot-limit cap included. */
function legalFor(o: { betLimit: BetLimit; stack: number; myBet: number; currentBet: number; pot: number; bb: number; canRaise: boolean }): LegalActions {
  const call = Math.min(Math.max(0, o.currentBet - o.myBet), o.stack);
  const allIn = o.myBet + o.stack;
  const cap = o.betLimit === 'potLimit' ? o.currentBet + o.pot + call : Infinity;
  const maxRaiseTo = Math.min(allIn, cap);
  const canRaise = o.canRaise && o.stack > call && maxRaiseTo > o.currentBet;
  const minRaiseTo = Math.min(maxRaiseTo, o.currentBet + Math.max(o.bb, o.currentBet));
  return { canCheck: call === 0, callAmount: call, canRaise, minRaiseTo, maxRaiseTo, maxIsAllIn: maxRaiseTo === allIn };
}

export interface CtxSpec {
  level?: BotLevel;
  variant?: VariantId;
  betLimit?: BetLimit;
  hole: Card[];
  holeShown?: boolean[];
  board?: Card[];
  /** The second board in Double Board. */
  board2?: Card[];
  discardsToCome?: number;
  opponentsShown?: Card[][];
  opponentsRedrew?: number;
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
  const street: Street = streetOfBoardSize(board.length) ?? 'river';
  const bb = s.bb ?? 10;
  const stack = s.stack ?? 100 * bb;
  const currentBet = s.currentBet ?? (street === 'preflop' ? bb : 0);
  const myBet = s.myBet ?? 0;
  const n = s.tableSize ?? 6;
  const inHand = s.playersInHand ?? 2;
  const pot = s.pot ?? (street === 'preflop' ? 1.5 * bb + currentBet - bb : 2 * currentBet + 4 * bb);
  const betLimit = s.betLimit ?? 'noLimit';
  const legal = legalFor({ betLimit, stack, myBet, currentBet, pot, bb, canRaise: s.canRaise ?? true });
  return {
    level: s.level ?? 'medium',
    variant: s.variant ?? 'holdem',
    betLimit,
    hole: s.hole,
    ...(s.holeShown ? { holeShown: s.holeShown } : {}),
    board,
    boards: s.board2 ? [board, s.board2] : [board],
    street,
    discardsToCome: s.discardsToCome ?? 0,
    opponentsShown: s.opponentsShown ?? Array.from({ length: inHand - 1 }, () => []),
    opponentsRedrew: s.opponentsRedrew ?? 0,
    legal,
    pot,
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

/**
 * Random but internally consistent context, from heads-up to ten-handed and
 * from 1 chip to very deep, for any variant: hole cards before or after the
 * discard, red-river boards of up to eight cards, two boards, shown cards.
 */
export function randomContext(rnd: RandomInt, level: BotLevel, variant: VariantId = 'holdem', betLimit: BetLimit = 'noLimit'): BotContext {
  const rules = variantRules(variant);
  const deck = createDeck(rules.deck);
  shuffleInPlace(deck, rnd);
  const lengths = rules.redRiver ? [0, 3, 4, 5, 5 + rnd(RED_RIVER_MAX_EXTRA + 1)] : [0, 3, 4, 5];
  const boardLen = lengths[rnd(lengths.length)]!;
  const bbs = [1, 2, 10, 20, 50, 100, 1000];
  const bb = bbs[rnd(bbs.length)]!;
  const depth = [0.0, 0.5, 2, 5, 10, 20, 50, 100, 300, 2000][rnd(10)]!;
  const stack = Math.max(1, Math.round(depth * bb * (0.5 + rnd(100) / 100)));
  const street: Street = streetOfBoardSize(boardLen) ?? 'river';
  const tableSize = 2 + rnd(Math.min(9, rules.maxPlayers - 1));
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
  const legal = legalFor({ betLimit, stack, myBet, currentBet, pot: pot + currentBet, bb, canRaise: rnd(100) < 90 });
  if (rnd(8) === 0) legal.minRaiseTo = legal.maxRaiseTo;
  // Hole cards: before the discard while it is still to come, two after it.
  const discardDone = rules.discard !== null && (boardLen > (rules.discard.after === 'flop' ? 3 : 0) || (boardLen === 3 && rnd(2) === 0));
  const holeN = discardDone ? rules.holeCards - rules.discard!.count : rules.holeCards;
  const hole = deck.slice(0, holeN);
  let at = holeN;
  const board = deck.slice(at, at + boardLen);
  at += boardLen;
  const boards = [board];
  if (rules.boards === 2) {
    boards.push(deck.slice(at, at + boardLen));
    at += boardLen;
  }
  const opponentsShown: Card[][] = [];
  for (let o = 0; o < inHand - 1; o++) opponentsShown.push(rules.expose > 0 ? deck.slice(at, (at += rules.expose)) : []);
  const ctx: BotContext = {
    level,
    variant,
    betLimit,
    hole,
    board,
    boards,
    street,
    discardsToCome: rules.discard && !discardDone ? rules.discard.count : 0,
    opponentsShown,
    opponentsRedrew: rules.redraw ? rnd(inHand) : 0,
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
  if (rules.expose > 0) ctx.holeShown = hole.map((_, i) => i < rules.expose);
  return ctx;
}

// ───────────────────────── Engine-backed simulation ─────────────────────────

/** The context a human in `seat` would see, built from the engine state. */
export function contextFromState(state: HandState, seat: number, level: BotLevel): BotContext {
  const rules = variantRules(state.variant);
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
  const others = live.filter((p) => p !== me);
  const redrew = new Set(state.log.filter((a) => a.type === 'redraw').map((a) => a.seat));
  return {
    level,
    variant: state.variant,
    betLimit: state.options.betLimit,
    hole: me.cards.slice(),
    holeShown: me.shown.slice(),
    board: state.boards[0]!.slice(),
    boards: state.boards.slice(0, rules.boards).map((b) => b.slice()),
    street: state.street,
    discardsToCome: rules.discard && !state.discardDone ? rules.discard.count : 0,
    opponentsShown: others.map((p) => p.cards.filter((_, i) => p.shown[i])),
    opponentsRedrew: others.filter((p) => redrew.has(p.seat)).length,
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

/** What a human in `seat` would know when asked to choose (`HandView.choice`). */
export function choiceContextFromState(state: HandState, seat: number, level: BotLevel): BotChoiceContext {
  const c = choiceFor(state, seat)!;
  const n = state.seats.length;
  const idx = state.seats.findIndex((p) => p.seat === seat);
  const me = state.seats[idx]!;
  const btnIdx = state.seats.findIndex((p) => p.seat === state.buttonSeat);
  return {
    level,
    variant: state.variant,
    kind: c.kind,
    count: c.count,
    cost: c.cost,
    hole: me.cards.slice(),
    board: state.boards[0]!.slice(),
    boards: state.boards.map((b) => b.slice()),
    street: state.street,
    pot: chipsInMiddle(state),
    stack: me.stack,
    bigBlind: state.blinds.bb,
    playersInHand: state.seats.filter((p) => !p.folded).length,
    seatsFromButton: (btnIdx - idx + n) % n,
    tableSize: n,
  };
}

export interface SimResult {
  /** Net chips per level, summed over all seats and hands. */
  net: Record<BotLevel, number>;
  /** Number of seat-hands per level. */
  seatHands: Record<BotLevel, number>;
  hands: number;
  decisions: number;
  choices: number;
}

export interface SimOptions {
  variant?: VariantId;
  betLimit?: BetLimit;
  /** Hollywood redraw fee in big blinds. */
  redrawFeeBB?: number;
  onDecision?: (ctx: BotContext, d: BotDecision) => void;
  onChoice?: (ctx: BotChoiceContext, c: BotChoice) => void;
}

/**
 * Plays `hands` cash-game hands (everybody restacked to `stackBB` big blinds
 * each hand) with the real engine, choice phases included. Levels are
 * rotated through the seats so that seat and position effects cancel out.
 * Throws on an illegal decision, an invalid choice or a stuck hand.
 */
export function simulate(
  levels: BotLevel[],
  hands: number,
  seed: number,
  stackBB = 100,
  bb = 20,
  onDecision?: (ctx: BotContext, d: BotDecision) => void,
  opts: SimOptions = {},
): SimResult {
  const n = levels.length;
  const variant = opts.variant ?? 'holdem';
  const rules = variantRules(variant);
  const rnd = seededRandomInt(seed);
  const net: Record<BotLevel, number> = { easy: 0, medium: 0, hard: 0 };
  const seatHands: Record<BotLevel, number> = { easy: 0, medium: 0, hard: 0 };
  let decisions = 0;
  let choices = 0;
  for (let h = 0; h < hands; h++) {
    const levelOf = (seat: number): BotLevel => levels[(seat + h) % n]!;
    const deck = createDeck(rules.deck);
    shuffleInPlace(deck, rnd);
    const start = stackBB * bb;
    let { state } = startHand({
      n: h + 1,
      variant,
      players: levels.map((_, seat) => ({ seat, playerId: `p${seat}`, stack: start })),
      buttonSeat: h % n,
      blinds: { sb: bb / 2, bb, ante: 0, anteType: 'classic' },
      deck,
      options: {
        runItTwice: 'off',
        autoMuck: true,
        sevenDeuceBounty: 0,
        betLimit: opts.betLimit ?? 'noLimit',
        redrawFee: Math.round((opts.redrawFeeBB ?? 1) * bb),
      },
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
        opts.onDecision?.(ctx, d);
        const r = applyAction(state, w.seat, d.action === 'raise' ? { type: 'raise', amount: d.amount } : { type: d.action });
        if (!r.ok) throw new Error(`illegal bot action ${JSON.stringify(d)} in ${variant}: ${r.error}`);
        state = r.state;
      } else if (w.kind === 'choice') {
        // Everybody decides on the same state, as at a real table.
        const asked = w.seats.map((seat) => {
          const ctx = choiceContextFromState(state, seat, levelOf(seat));
          const c = decideBotChoice(ctx, rnd);
          choices++;
          if (!isValidChoice(ctx, c)) throw new Error(`invalid bot choice ${JSON.stringify(c)} for ${JSON.stringify(ctx)}`);
          opts.onChoice?.(ctx, c);
          return { seat, c };
        });
        for (const { seat, c } of asked) {
          const r = applyChoice(state, seat, c, rnd);
          if (!r.ok) throw new Error(`rejected bot choice ${JSON.stringify(c)} in ${variant}: ${r.error}`);
          state = r.state;
        }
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
  return { net, seatHands, hands, decisions, choices };
}
