import type { HoleInfo } from './cardinfo';
import { clamp, limpers, preflopSeat, raiseTo, shove, type Env } from './common';
import { simulatedOpps, spotEquity } from './equity';
import type { BotDecision } from './types';

const FOLD: BotDecision = { action: 'fold' };
const CHECK: BotDecision = { action: 'check' };
const CALL: BotDecision = { action: 'call' };

const foldOrCheck = (e: Env): BotDecision => (e.facing ? FOLD : CHECK);

/** A share of hands to play, widened or narrowed for the game (`VariantProfile.vpip`). */
const widen = (e: Env, frac: number): number => (e.vpip === 1 ? frac : clamp(frac * e.vpip, 0, 0.97));

/**
 * Pot-limit caps the push of a short stack at the pot, so a re-raise can
 * follow: a hand that wanted to go all-in keeps going, and a stack that is
 * mostly in the pot already is not given up.
 */
function potLimitCommitted(e: Env, h: HoleInfo, scale: number): BotDecision | null {
  if (!e.potLimit || !e.facing) return null;
  const startBB = (e.stack + e.ctx.myBet) / e.bb;
  const committed = e.ctx.myBet >= 0.4 * (e.stack + e.ctx.myBet);
  const pusher = startBB <= 12 && h.pct >= 1 - pushFrac(startBB, preflopSeat(e).pos, scale);
  if (!committed && !pusher) return null;
  if (h.pct < 0.3) return committed && e.call <= 0.25 * e.pot ? CALL : FOLD;
  return pusher && e.ctx.legal.canRaise ? shove(e) : CALL;
}

/** Share of hands to shove when first in with `eb` big blinds. */
function pushFrac(eb: number, pos: number, scale: number): number {
  return clamp((0.5 + 0.42 * pos) * (1 - (eb - 3) / 14) * scale, 0.08, 0.97);
}

// ───────────────────────────── Easy ─────────────────────────────

/** Loose, passive beginner: plays about half the hands, calls raises too often, only raises with premium hands. */
export function easyPreflop(e: Env, h: HoleInfo): BotDecision {
  const { ctx } = e;
  const r = ctx.raisesThisRound;
  const p = h.pct;
  const seat = preflopSeat(e);
  if (r === 0) {
    if (p >= 0.93 && e.chance(0.65)) return raiseTo(e, (3 + limpers(e)) * e.bb);
    if (!e.facing) return CHECK;
    if (p >= 1 - widen(e, 0.58)) return CALL;
    if (seat.blind && e.call <= e.bb && e.chance(0.5)) return CALL;
    return FOLD;
  }
  const sizeBB = e.call / e.bb;
  let thr = 1 - widen(e, 0.5 - Math.min(0.38, 0.03 * Math.max(0, sizeBB - 2)));
  if (r >= 2) thr = Math.max(thr, 0.8);
  if (e.call >= 0.5 * e.stack) thr = Math.max(thr, 0.85);
  if (ctx.myBet > 0) thr -= 0.08;
  if (p >= 0.95 && e.chance(0.4)) return raiseTo(e, ctx.currentBet * 3);
  return p >= thr ? CALL : FOLD;
}

// ───────────────────────────── Medium ─────────────────────────────

/** Solid tight-aggressive: position-based opening ranges, 3-bets premiums, folds the rest to raises. */
export function mediumPreflop(e: Env, h: HoleInfo): BotDecision {
  const { ctx } = e;
  const r = ctx.raisesThisRound;
  const p = h.pct;
  const seat = preflopSeat(e);
  const lp = limpers(e);
  if (r > 0) {
    const pc = potLimitCommitted(e, h, 0.8);
    if (pc) return pc;
  }

  if (r === 0) {
    if (e.eb <= 9 && !(seat.bbSeat && !e.facing)) {
      if (p >= 1 - pushFrac(e.eb, seat.pos, 0.8)) return shove(e);
      return foldOrCheck(e);
    }
    let openFrac: number;
    if (e.n === 2 && seat.sb) openFrac = 0.72;
    else if (seat.bbSeat) openFrac = 0.14;
    else if (seat.sb) openFrac = 0.4;
    else openFrac = 0.14 + 0.24 * seat.pos + (10 - e.n) * 0.02;
    if (lp > 0) openFrac *= 0.8;
    openFrac = widen(e, openFrac);
    if (p >= 1 - openFrac) {
      if (seat.bbSeat && !e.facing && !e.chance(0.8)) return CHECK;
      const base = e.between(25, 32) / 10;
      return raiseTo(e, (base + lp) * e.bb);
    }
    if (!e.facing) return CHECK;
    if ((seat.blind && e.call <= e.bb && p >= 1 - widen(e, 0.55)) || (seat.sb && p >= 1 - widen(e, 0.6))) return CALL;
    return FOLD;
  }

  const openBB = ctx.currentBet / e.bb;
  const sizeAdj = clamp(3 / Math.max(2, openBB), 0.35, 1.1);
  const commit = e.call >= 0.4 * e.stack;
  if (r === 1) {
    if (p >= 0.965 && e.chance(0.9)) return raiseTo(e, ctx.currentBet * (seat.pos > 0.5 ? 3 : 3.6));
    let callFrac = (seat.blind ? 0.22 : 0.06 + 0.1 * seat.pos) * sizeAdj;
    if (commit) callFrac = Math.min(callFrac, 0.1);
    return p >= 1 - widen(e, callFrac) ? CALL : FOLD;
  }
  if (p >= 0.985) return e.chance(0.8) ? raiseTo(e, ctx.currentBet * 2.4) : CALL;
  return p >= 0.955 && e.call <= 0.4 * e.stack ? CALL : FOLD;
}

// ───────────────────────────── Hard ─────────────────────────────

function wantsBluff3bet(h: HoleInfo): boolean {
  if (!h.suited || h.pair) return false;
  if (h.hi === 12 && h.lo <= 3) return true; // A2s-A5s
  return h.gap <= 1 && h.hi >= 5 && h.hi <= 10 && h.lo >= 3; // suited connectors and one-gappers
}

/**
 * Position-aware, balanced: wide late-position opens, value 3-bets with
 * some suited bluffs, push/fold when short, equity-based calls against big
 * raises.
 */
export function hardPreflop(e: Env, h: HoleInfo): BotDecision {
  const { ctx } = e;
  const r = ctx.raisesThisRound;
  const p = h.pct;
  const seat = preflopSeat(e);
  const lp = limpers(e);
  const openBB = ctx.currentBet / e.bb;
  if (r > 0) {
    const pc = potLimitCommitted(e, h, 1);
    if (pc) return pc;
  }

  if (r === 0) {
    if (e.eb <= 12 && !(seat.bbSeat && !e.facing)) {
      // push or fold; the pot odds of a blind that is already in make small calls free
      if (p >= 1 - pushFrac(e.eb, seat.pos, 1)) return shove(e);
      if (!e.facing) return CHECK;
      return seat.bbSeat && e.call <= e.bb * 0.5 ? CALL : FOLD;
    }
    let openFrac: number;
    if (e.n === 2 && seat.sb) openFrac = 0.88;
    else if (seat.bbSeat) openFrac = 0.22;
    else if (seat.sb) openFrac = 0.55;
    else openFrac = 0.12 + 0.3 * seat.pos + (10 - e.n) * 0.025;
    if (lp > 0) openFrac = openFrac * 0.85 + 0.03;
    openFrac = widen(e, openFrac);
    const edge = p - (1 - openFrac);
    if (edge >= 0 && (edge > 0.05 || e.chance(0.7))) {
      if (seat.bbSeat && !e.facing && !e.chance(0.65)) return CHECK;
      const base = seat.pos >= 0.8 ? e.between(21, 26) / 10 : e.between(26, 32) / 10;
      return raiseTo(e, (base + lp) * e.bb);
    }
    if (!e.facing) return CHECK;
    if (seat.blind && e.call <= e.bb && p >= 0.3) return CALL;
    if (!seat.blind && lp >= 2 && e.eb >= 30 && (h.pair || (h.suited && p >= 0.55)) && e.chance(0.5)) return CALL;
    return FOLD;
  }

  // Facing a raise. Large calls are decided with equity against an estimated range.
  const shoveish = e.call >= 0.3 * e.stack;
  const width = r >= 2 ? 0.09 : clamp(0.26 - 0.008 * openBB, 0.12, 0.26);
  if (shoveish) {
    if (p >= 0.985 && ctx.legal.canRaise && e.chance(0.75)) return shove(e);
    const eq = spotEquity(e, simulatedOpps(e, 2), 160, 1 - width).eq;
    const need = e.potOdds + 0.02 + (e.opps > 1 ? 0.03 : 0) + e.profile.eqOffset;
    return eq > need ? CALL : FOLD;
  }
  const sizeAdj = clamp(3 / Math.max(2, openBB), 0.35, 1.1);
  if (r === 1) {
    if (p >= 0.955) {
      if (seat.pos > 0.6 && p >= 0.99 && e.chance(0.2)) return CALL;
      return raiseTo(e, ctx.currentBet * (seat.pos > 0.5 ? 3 : 3.8) + lp * e.bb);
    }
    if (wantsBluff3bet(h) && e.eb >= 22 && e.opps <= 2 && openBB <= 6 && e.chance(seat.pos > 0.5 ? 0.14 : 0.09)) {
      return raiseTo(e, ctx.currentBet * (seat.pos > 0.5 ? 3 : 3.8));
    }
    let callFrac: number;
    if (seat.bbSeat) callFrac = clamp(0.42 - 0.1 * (openBB - 2), 0.12, 0.38);
    else if (seat.sb) callFrac = 0.12 * sizeAdj;
    else callFrac = (0.06 + 0.11 * seat.pos) * sizeAdj;
    if (h.pair && e.call <= e.stack / 15) return CALL; // set mining
    if (e.opps >= 2) callFrac += 0.03; // overcalls and squeezes: a better price
    const edge = p - (1 - widen(e, callFrac));
    return edge >= 0 && (edge > 0.04 || e.chance(0.65)) ? CALL : FOLD;
  }
  if (p >= 0.985) return raiseTo(e, ctx.currentBet * 2.3);
  if (h.suited && h.hi === 12 && h.lo <= 3 && e.eb >= 25 && r === 2 && e.chance(0.15)) return raiseTo(e, ctx.currentBet * 2.3);
  if (p >= 0.94 && e.call <= 0.4 * e.stack) return CALL;
  return FOLD;
}

