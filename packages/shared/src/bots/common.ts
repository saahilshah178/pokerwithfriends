import type { Card } from '../cards';
import { isRedCard } from '../cards';
import { RED_RIVER_MAX_EXTRA, variantRules, type VariantRules } from '../variants';
import { variantProfile, type VariantProfile } from './profile';
import type { BotContext, BotDecision, RandomInt } from './types';

export const clamp = (x: number, lo: number, hi: number): number => (x < lo ? lo : x > hi ? hi : x);

/** Normalised view of a context plus helpers that spend randomness in a fixed order. */
export interface Env {
  ctx: BotContext;
  rnd: RandomInt;
  bb: number;
  stack: number;
  pot: number;
  call: number;
  facing: boolean;
  /** Share of the pot after calling that the call costs: the equity a call needs. */
  potOdds: number;
  /** Size of the bet faced as a fraction of the pot before it. */
  betFrac: number;
  /** Own stack in big blinds. */
  eb: number;
  /** Players still in the hand, at least 2. */
  inHand: number;
  /** Opponents still in the hand. */
  opps: number;
  /** Table size, between 2 and 10. */
  n: number;
  /** True when the bot acts last on the street (post-flop) or is the button (preflop). */
  inPosition: boolean;
  rules: VariantRules;
  profile: VariantProfile;
  /** Every board (two in Double Board). */
  boards: Card[][];
  /** No more community cards can come (the river, or in Red River a black or last extra card). */
  final: boolean;
  /**
   * The street as far as strategy goes: a red river that brings more cards
   * plays like a turn.
   */
  stage: 'preflop' | 'flop' | 'turn' | 'river';
  /** The hand is played pot-limit. */
  potLimit: boolean;
  /** Multiplier on the share of hands this level plays preflop in this game. */
  vpip: number;
  chance(p: number): boolean;
  /** Uniform integer in [lo, hi]. */
  between(lo: number, hi: number): number;
}

export function makeEnv(ctx: BotContext, rnd: RandomInt): Env {
  const bb = Math.max(1, ctx.bigBlind);
  const stack = Math.max(0, ctx.stack);
  const pot = Math.max(0, ctx.pot);
  const call = ctx.legal.canCheck ? 0 : Math.max(0, ctx.legal.callAmount);
  const inHand = Math.max(2, Math.round(ctx.playersInHand));
  const n = clamp(Math.round(ctx.tableSize), 2, 10);
  const preflop = ctx.street === 'preflop';
  const rules = variantRules(ctx.variant);
  const profile = variantProfile(rules.id);
  const boards = ctx.boards && ctx.boards.length > 0 ? ctx.boards : [ctx.board];
  const final = boardIsFinal(rules, ctx.board);
  const len = ctx.board.length;
  return {
    ctx,
    rnd,
    bb,
    stack,
    pot,
    call,
    facing: call > 0,
    potOdds: call > 0 ? call / (pot + call) : 0,
    betFrac: call / Math.max(bb, pot - call),
    eb: stack / bb,
    inHand,
    opps: inHand - 1,
    n,
    inPosition: preflop ? ctx.seatsFromButton <= 0 : ctx.playersBehind <= 0,
    rules,
    profile,
    boards,
    final,
    stage: preflop || len < 3 ? 'preflop' : len === 3 ? 'flop' : final ? 'river' : 'turn',
    potLimit: ctx.betLimit === 'potLimit',
    vpip: profile.vpip[ctx.level] ?? 1,
    chance: (p) => (p <= 0 ? false : p >= 1 ? true : rnd(1000) < Math.floor(p * 1000)),
    between: (lo, hi) => lo + rnd(Math.max(1, hi - lo + 1)),
  };
}

/** No more community cards can come on this board. */
export function boardIsFinal(rules: VariantRules, board: readonly Card[]): boolean {
  if (board.length < 5) return false;
  if (!rules.redRiver || board.length >= 5 + RED_RIVER_MAX_EXTRA) return true;
  return !isRedCard(board[board.length - 1]!);
}

/** Where the bot sits preflop: 0 = under the gun … 1 = button, and whether it is a blind. */
export function preflopSeat(e: Env): { pos: number; blind: boolean; sb: boolean; bbSeat: boolean } {
  return seatOf(e.ctx.seatsFromButton, e.n);
}

/** `preflopSeat` from the raw numbers: seats from the button and players dealt in. */
export function seatOf(seatsFromButton: number, tableSize: number): { pos: number; blind: boolean; sb: boolean; bbSeat: boolean } {
  const n = clamp(Math.round(tableSize), 2, 10);
  const d = clamp(Math.round(seatsFromButton), 0, n - 1);
  if (n === 2) return d === 0 ? { pos: 1, blind: true, sb: true, bbSeat: false } : { pos: 0.3, blind: true, sb: false, bbSeat: true };
  const bbSeat = d === n - 2;
  const sb = d === n - 1;
  if (bbSeat || sb) return { pos: 0.25, blind: true, sb, bbSeat };
  return { pos: clamp(1 - d / Math.max(1, n - 3), 0, 1), blind: false, sb: false, bbSeat: false };
}

/** Number of limpers, estimated from the pot, when nobody has raised yet. */
export function limpers(e: Env): number {
  if (e.ctx.raisesThisRound > 0) return 0;
  return Math.max(0, Math.min(8, Math.round((e.pot - 1.5 * e.bb) / e.bb)));
}

/**
 * Target for a raise "to" total sized as a fraction of the pot after calling
 * (the usual pot-size convention), clamped into the legal range. Close to
 * all-in becomes all-in.
 */
export function potRaiseTo(e: Env, frac: number): BotDecision {
  const target = e.ctx.currentBet + frac * (e.pot + e.call);
  return raiseTo(e, target);
}

/** Raise to `target` chips (clamped to the legal range; a raise that commits most of the stack becomes all-in). */
export function raiseTo(e: Env, target: number): BotDecision {
  const L = e.ctx.legal;
  if (!L.canRaise) return { action: 'raise', amount: NaN };
  const lo = Math.ceil(L.minRaiseTo);
  const hi = Math.floor(L.maxRaiseTo);
  let t = Math.round(Math.min(target, potCap(e)));
  const total = e.ctx.myBet + e.stack;
  if (t >= 0.62 * total || total - t < e.bb) t = hi;
  return { action: 'raise', amount: clamp(t, lo, hi) };
}

/**
 * Largest raise-to the bot wants to make: unlimited, except in the Omaha
 * family played no-limit, where equities run close and overbets win little
 * against callers and lose a lot against the nuts. There bets stay at pot
 * size unless the stack is short (under 25 big blinds, or at most 1.5 pots
 * after calling). In pot-limit the cap is the rules' own `legal.maxRaiseTo`.
 */
function potCap(e: Env): number {
  if (!e.profile.potCap || e.potLimit) return Infinity;
  const afterCall = e.pot + e.call;
  if (e.eb <= 25 || e.stack - e.call <= 1.5 * afterCall) return Infinity;
  return e.ctx.currentBet + e.pot + e.call;
}

/** The biggest raise the bot is willing to make: all-in, or the pot where the game calls for it (see `potCap`). */
export function shove(e: Env): BotDecision {
  return { action: 'raise', amount: Math.floor(Math.min(e.ctx.legal.maxRaiseTo, potCap(e))) };
}

/** Turn any intention into something legal for the context. */
export function legalize(ctx: BotContext, d: BotDecision): BotDecision {
  const L = ctx.legal;
  const safe = (): BotDecision => (L.canCheck ? { action: 'check' } : { action: 'fold' });
  switch (d.action) {
    case 'check':
      return safe();
    case 'fold':
      return L.canCheck ? { action: 'check' } : { action: 'fold' };
    case 'call':
      if (L.canCheck) return { action: 'check' };
      return L.callAmount > 0 ? { action: 'call' } : { action: 'fold' };
    case 'raise': {
      const lo = Math.ceil(L.minRaiseTo);
      const hi = Math.floor(L.maxRaiseTo);
      if (!L.canRaise || !Number.isFinite(d.amount) || !(lo <= hi)) {
        // wanted a raise that is not possible: the closest legal thing
        return L.canCheck ? { action: 'check' } : L.callAmount > 0 ? { action: 'call' } : { action: 'fold' };
      }
      return { action: 'raise', amount: clamp(Math.round(d.amount), lo, hi) };
    }
  }
  return safe();
}

/** Call when affordable, with `fold` as the fallback; check when free. */
export const callOrCheck = (e: Env): BotDecision => (e.facing ? { action: 'call' } : { action: 'check' });
export const foldOrCheck = (e: Env): BotDecision => (e.facing ? { action: 'fold' } : { action: 'check' });
