import { cardCode } from '../engine';
import { boardWetness, madeHand, rankOf, suitOf, type MadeHand } from './cardinfo';
import { clamp, potRaiseTo, type Env } from './common';
import { simulatedOpps, spotEquity } from './equity';
import { nutGuard } from './nuts';
import type { BotDecision } from './types';

const FOLD: BotDecision = { action: 'fold' };
const CHECK: BotDecision = { action: 'check' };
const CALL: BotDecision = { action: 'call' };

/**
 * The made hand the bot judges itself by: on two boards the better of the
 * two (and the most outs), which is what a beginner looks at. Draws are only
 * counted while more cards are to come.
 */
function handOf(e: Env, wantOuts: boolean): MadeHand {
  const { ctx } = e;
  const twoOf = (ctx.discardsToCome ?? 0) > 0;
  let best: MadeHand | null = null;
  for (const board of e.boards) {
    const mh = madeHand(ctx.variant, ctx.hole, board, wantOuts && !e.final, twoOf);
    if (!best) best = mh;
    else {
      best = {
        category: Math.max(best.category, mh.category),
        cls: Math.max(best.cls, mh.cls) as MadeHand['cls'],
        drawOuts: Math.max(best.drawOuts, mh.drawOuts),
        nutFlushDraw: best.nutFlushDraw || mh.nutFlushDraw,
      };
    }
  }
  return best!;
}

// ───────────────────────────── Easy ─────────────────────────────

/** Judges only the made hand: bets pairs and better, calls with almost anything, never bluffs. */
export function easyPostflop(e: Env): BotDecision {
  const { ctx } = e;
  const mh = handOf(e, true);
  const cls = mh.cls;
  const draw = !e.final && mh.drawOuts >= 8;
  const river = e.final;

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
  const opps = simulatedOpps(e);
  const minPct = e.facing ? clamp(0.2 + 0.35 * e.betFrac, 0.2, 0.65) : 0;
  const eq = spotEquity(e, opps, 140, minPct, e.facing ? clamp(0.9 * e.betFrac, 0, 0.75) : 0).eq;
  const river = e.final;
  const wet = boardWetness(ctx.board);
  const canRaise = ctx.legal.canRaise;
  const off = e.profile.eqOffset;
  const mh = handOf(e, !river);
  const guard = (d: BotDecision): BotDecision => nutGuard(e, d, eq, mh);

  if (!e.facing) {
    if (!canRaise) return CHECK;
    const draw = !river && mh.drawOuts >= 8;
    const tv = (opps >= 2 ? 0.72 : 0.64) + off / 2;
    if (eq >= tv && e.chance(0.85)) return guard(potRaiseTo(e, (eq > 0.82 ? 0.7 : 0.55) + 0.1 * wet));
    if (eq >= 0.55 + off / 2 && opps === 1 && e.chance(0.4)) return guard(potRaiseTo(e, 0.4));
    if (draw && opps <= 2 && e.chance(0.35)) return guard(potRaiseTo(e, 0.55));
    if (ctx.wasAggressor && e.stage === 'flop' && opps <= 2 && eq >= 0.3 && e.chance(opps === 1 ? 0.6 : 0.3)) {
      return guard(potRaiseTo(e, 0.5));
    }
    return CHECK;
  }

  if (eq >= 0.82 && canRaise && e.chance(0.6)) return guard(potRaiseTo(e, 0.75));
  let need = e.potOdds + 0.05 + 0.02 * Math.max(0, opps - 1) + off;
  // In the Omaha family a wrap or the nut flush draw is a hand in itself: its outs are good ones.
  if (e.profile.nutGame && !river && (mh.drawOuts >= 12 || mh.nutFlushDraw)) need -= 0.06;
  return eq >= need ? guard(CALL) : FOLD;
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
 * How believable a bluff is given what the table sees. In Face-Up Hold'em
 * the bot's exposed card tells a story: a low card that neither pairs, nor
 * tops, nor suits, nor connects with the board makes a bet look like air.
 */
function bluffScale(e: Env, multiway: boolean): number {
  const { ctx, profile } = e;
  const base = multiway ? profile.bluffMulti : profile.bluffHU;
  const shown = ctx.holeShown ? ctx.hole.filter((_, i) => ctx.holeShown![i]) : [];
  if (shown.length === 0 || ctx.board.length < 3) return base;
  const board = ctx.board.map(cardCode);
  const top = Math.max(...board.map(rankOf));
  const fits = shown.some((card) => {
    const c = cardCode(card);
    const r = rankOf(c);
    if (r >= top || board.some((b) => rankOf(b) === r)) return true;
    if (board.filter((b) => suitOf(b) === suitOf(c)).length >= 2) return true;
    return board.filter((b) => Math.abs(rankOf(b) - r) <= 2).length >= 2;
  });
  return fits ? base : base * 0.35;
}

/**
 * Balanced: board-texture sizing, thin value, semi-bluffs with draws,
 * occasional river bluffs and traps, and calls by equity against pot odds
 * with implied odds for draws.
 */
export function hardPostflop(e: Env): BotDecision {
  const { ctx } = e;
  const opps = simulatedOpps(e);
  const river = e.final;
  const wet = boardWetness(ctx.board);
  const mh = handOf(e, !river);
  const draw = !river && mh.drawOuts >= 8;
  const multiway = opps >= 2;
  const canRaise = ctx.legal.canRaise;
  const raised = ctx.raisesThisRound >= 2;
  const off = e.profile.eqOffset;
  const minPct = e.facing ? clamp(0.18 + 0.4 * e.betFrac + (raised ? 0.1 : 0), 0.18, 0.78) : 0;
  const eq = spotEquity(e, opps, 200, minPct, e.facing ? clamp(1.0 * e.betFrac, 0, 0.8) : 0).eq;
  const guard = (d: BotDecision): BotDecision => nutGuard(e, d, eq, mh);
  const bluff = bluffScale(e, multiway);

  if (!e.facing) {
    if (!canRaise) return CHECK;
    const ip = e.inPosition;
    const valueEq = (river ? (multiway ? 0.7 : 0.58) : multiway ? 0.72 : 0.62) + off / 2;
    if (eq >= 0.9) {
      const trap = !river && !multiway && wet < 0.5 && e.chance(ip ? 0.08 : 0.14);
      if (river ? e.chance(0.12) : trap) return CHECK;
      return guard(potRaiseTo(e, betFraction(e, eq, wet, river)));
    }
    if (eq >= valueEq) {
      if (e.chance(multiway ? 0.7 : 0.85)) return guard(potRaiseTo(e, betFraction(e, eq, wet, river)));
      return CHECK;
    }
    if (draw && !multiway && e.chance(ip ? 0.5 : 0.4)) return guard(potRaiseTo(e, 0.5 + 0.15 * wet));
    if (draw && multiway && ctx.wasAggressor && e.chance(0.25)) return guard(potRaiseTo(e, 0.5));
    if (ctx.wasAggressor && e.stage === 'flop') {
      const f = multiway ? 0.2 : 0.75 - 0.4 * wet;
      if (eq >= 0.3 && e.chance(f)) return guard(potRaiseTo(e, wet < 0.3 ? 0.33 : 0.5));
    }
    if (e.stage === 'turn' && ctx.wasAggressor && !multiway && eq >= 0.4 && e.chance(0.3)) return guard(potRaiseTo(e, 0.55));
    if (river && !multiway && eq < 0.2 && e.chance((ip ? 0.11 : 0.075) * bluff)) return potRaiseTo(e, 0.66);
    return CHECK;
  }

  // Facing a bet
  let need = e.potOdds;
  if (draw) need *= 0.82; // implied odds
  need += 0.05 + 0.02 * Math.max(0, opps - 1) + off;
  if (e.call >= 0.8 * e.stack) need -= 0.02; // priced in already
  if (eq >= 0.85 && canRaise) {
    if (river && e.chance(0.25)) return guard(CALL);
    if (!river && e.chance(0.3)) return guard(CALL); // slow-play the monster
    return guard(potRaiseTo(e, e.chance(0.3) ? 1.25 : 0.75));
  }
  if (draw && !multiway && canRaise && !raised && eq >= need && e.chance(0.2)) return guard(potRaiseTo(e, 0.75));
  if (eq >= need) return guard(CALL);
  if (river && canRaise && !multiway && eq < 0.1 && e.betFrac < 0.6 && e.chance(0.05 * bluff)) return potRaiseTo(e, 0.9);
  return FOLD;
}
