import { boardWetness, madeHand, rangeEquity } from './cardinfo';
import { clamp, potRaiseTo, type Env } from './common';
import type { BotDecision } from './types';

const FOLD: BotDecision = { action: 'fold' };
const CHECK: BotDecision = { action: 'check' };
const CALL: BotDecision = { action: 'call' };

// ───────────────────────────── Easy ─────────────────────────────

/** Judges only the made hand: bets pairs and better, calls with almost anything, never bluffs. */
export function easyPostflop(e: Env): BotDecision {
  const { ctx } = e;
  const mh = madeHand(ctx.hole, ctx.board, true);
  const cls = mh.cls;
  const draw = ctx.street !== 'river' && mh.drawOuts >= 8;
  const river = ctx.street === 'river';

  if (!e.facing) {
    if (!ctx.legal.canRaise) return CHECK;
    let p = 0.02;
    if (cls >= 3) p = 0.65;
    else if (cls === 2) p = 0.4;
    else if (draw) p = 0.12;
    else if (cls === 1) p = 0.08;
    if (!e.chance(p)) return CHECK;
    return potRaiseTo(e, e.chance(0.5) ? 0.5 : 0.75);
  }

  const bigCommit = e.call >= 0.6 * e.stack;
  if (cls === 4) return ctx.legal.canRaise && e.chance(0.25) ? potRaiseTo(e, 0.75) : CALL;
  if (cls === 3) return CALL;
  if (cls === 2) {
    if (bigCommit && e.chance(0.4)) return FOLD;
    return e.betFrac <= 1 || e.chance(0.55) ? CALL : FOLD;
  }
  if (bigCommit) return FOLD;
  if (cls === 1) {
    let p = e.betFrac <= 0.4 ? 0.9 : e.betFrac <= 1.05 ? 0.8 : 0.4;
    if (river) p -= 0.1;
    return e.chance(p) ? CALL : FOLD;
  }
  if (draw) return e.betFrac <= 1 && e.chance(0.85) ? CALL : FOLD;
  return e.betFrac <= 0.25 && e.chance(0.3) ? CALL : FOLD;
}

// ───────────────────────────── Medium ─────────────────────────────

/** Equity-driven and straightforward: value bets, continuation bets, calls with pot odds, little deception. */
export function mediumPostflop(e: Env): BotDecision {
  const { ctx } = e;
  const opps = Math.min(e.opps, 4);
  const minPct = e.facing ? clamp(0.2 + 0.35 * e.betFrac, 0.2, 0.65) : 0;
  const eq = rangeEquity(ctx.hole, ctx.board, opps, 140, e.rnd, minPct, e.facing ? clamp(0.9 * e.betFrac, 0, 0.75) : 0);
  const river = ctx.street === 'river';
  const wet = boardWetness(ctx.board);
  const canRaise = ctx.legal.canRaise;

  if (!e.facing) {
    if (!canRaise) return CHECK;
    const mh = madeHand(ctx.hole, ctx.board, !river);
    const draw = !river && mh.drawOuts >= 8;
    const tv = opps >= 2 ? 0.72 : 0.64;
    if (eq >= tv && e.chance(0.85)) return potRaiseTo(e, (eq > 0.82 ? 0.7 : 0.55) + 0.1 * wet);
    if (eq >= 0.55 && opps === 1 && e.chance(0.4)) return potRaiseTo(e, 0.4);
    if (draw && opps <= 2 && e.chance(0.35)) return potRaiseTo(e, 0.55);
    if (ctx.wasAggressor && ctx.street === 'flop' && opps <= 2 && eq >= 0.3 && e.chance(opps === 1 ? 0.6 : 0.3)) {
      return potRaiseTo(e, 0.5);
    }
    return CHECK;
  }

  if (eq >= 0.82 && canRaise && e.chance(0.6)) return potRaiseTo(e, 0.75);
  const need = e.potOdds + 0.05 + 0.02 * Math.max(0, opps - 1);
  return eq >= need ? CALL : FOLD;
}

// ───────────────────────────── Hard ─────────────────────────────

function betFraction(e: Env, eq: number, wet: number, river: boolean): number {
  let f = 0.33 + 0.4 * wet;
  if (eq > 0.85) f += 0.2;
  if (river) f += 0.1;
  f += e.between(-8, 8) / 100;
  return clamp(f, 0.25, 1);
}

/**
 * Balanced: board-texture sizing, thin value, semi-bluffs with draws,
 * occasional river bluffs and traps, and calls by equity against pot odds
 * with implied odds for draws.
 */
export function hardPostflop(e: Env): BotDecision {
  const { ctx } = e;
  const opps = Math.min(e.opps, 4);
  const river = ctx.street === 'river';
  const wet = boardWetness(ctx.board);
  const mh = madeHand(ctx.hole, ctx.board, !river);
  const draw = !river && mh.drawOuts >= 8;
  const multiway = opps >= 2;
  const canRaise = ctx.legal.canRaise;
  const raised = ctx.raisesThisRound >= 2;
  const minPct = e.facing ? clamp(0.18 + 0.4 * e.betFrac + (raised ? 0.1 : 0), 0.18, 0.78) : 0;
  const eq = rangeEquity(ctx.hole, ctx.board, opps, 200, e.rnd, minPct, e.facing ? clamp(1.0 * e.betFrac, 0, 0.8) : 0);

  if (!e.facing) {
    if (!canRaise) return CHECK;
    const ip = e.inPosition;
    const valueEq = river ? (multiway ? 0.7 : 0.58) : multiway ? 0.72 : 0.62;
    if (eq >= 0.9) {
      const trap = !river && !multiway && wet < 0.5 && e.chance(ip ? 0.08 : 0.14);
      if (river ? e.chance(0.12) : trap) return CHECK;
      return potRaiseTo(e, betFraction(e, eq, wet, river));
    }
    if (eq >= valueEq) {
      if (e.chance(multiway ? 0.7 : 0.85)) return potRaiseTo(e, betFraction(e, eq, wet, river));
      return CHECK;
    }
    if (draw && !multiway && e.chance(ip ? 0.5 : 0.4)) return potRaiseTo(e, 0.5 + 0.15 * wet);
    if (draw && multiway && ctx.wasAggressor && e.chance(0.25)) return potRaiseTo(e, 0.5);
    if (ctx.wasAggressor && ctx.street === 'flop') {
      const f = multiway ? 0.2 : 0.75 - 0.4 * wet;
      if (eq >= 0.3 && e.chance(f)) return potRaiseTo(e, wet < 0.3 ? 0.33 : 0.5);
    }
    if (ctx.street === 'turn' && ctx.wasAggressor && !multiway && eq >= 0.4 && e.chance(0.3)) return potRaiseTo(e, 0.55);
    if (river && !multiway && eq < 0.2 && e.chance(ip ? 0.11 : 0.075)) return potRaiseTo(e, 0.66);
    return CHECK;
  }

  // Facing a bet
  let need = e.potOdds;
  if (draw) need *= 0.82; // implied odds
  need += 0.05 + 0.02 * Math.max(0, opps - 1);
  if (e.call >= 0.8 * e.stack) need -= 0.02; // priced in already
  if (eq >= 0.85 && canRaise) {
    if (river && e.chance(0.25)) return CALL;
    if (!river && e.chance(0.3)) return CALL; // slow-play the monster
    return potRaiseTo(e, e.chance(0.3) ? 1.25 : 0.75);
  }
  if (draw && !multiway && canRaise && !raised && eq >= need && e.chance(0.2)) return potRaiseTo(e, 0.75);
  if (eq >= need) return CALL;
  if (river && canRaise && !multiway && eq < 0.1 && e.betFrac < 0.6 && e.chance(0.05)) return potRaiseTo(e, 0.9);
  return FOLD;
}
