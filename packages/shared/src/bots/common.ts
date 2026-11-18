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
    chance: (p) => (p <= 0 ? false : p >= 1 ? true : rnd(1000) < Math.floor(p * 1000)),
    between: (lo, hi) => lo + rnd(Math.max(1, hi - lo + 1)),
  };
}

/** Where the bot sits preflop: 0 = under the gun … 1 = button, and whether it is a blind. */
export function preflopSeat(e: Env): { pos: number; blind: boolean; sb: boolean; bbSeat: boolean } {
  const { ctx, n } = e;
  const d = clamp(Math.round(ctx.seatsFromButton), 0, n - 1);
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
  let t = Math.round(target);
  const total = e.ctx.myBet + e.stack;
  if (t >= 0.62 * total || total - t < e.bb) t = hi;
  return { action: 'raise', amount: clamp(t, lo, hi) };
}

export function shove(e: Env): BotDecision {
  return { action: 'raise', amount: Math.floor(e.ctx.legal.maxRaiseTo) };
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
