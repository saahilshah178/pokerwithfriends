import type { Card } from '../cards';
import { cardCode } from '../engine';
import { variantRules, type VariantId } from '../variants';
import type { MadeHand } from './cardinfo';
import { deckOf, evaluatorFor } from './cardinfo';
import type { Env } from './common';
import type { BotDecision } from './types';

/**
 * Nut awareness for the Omaha family. With four or five cards each, someone
 * often holds the best possible hand, and a bet that gets called multiway is
 * usually made with it: a non-nut flush, a low straight, a bare overpair or
 * top pair is a bluff-catcher there. Equity against random hands misses
 * that, so medium and hard bots also count the holdings that beat them now.
 */

const pairBuf = new Int32Array(2);
const heroBuf = new Int32Array(5);
const boardBuf = new Int32Array(8);

/**
 * Probability that at least one of `opps` opponents holds a hand that beats
 * the bot's on the current board, if their hands were random: every unseen
 * pair of cards is played with the board, and a hand of k cards holds
 * C(k, 2) such pairs.
 */
export function beatenNow(variant: VariantId, hole: readonly Card[], board: readonly Card[], opps: number): number {
  const rules = variantRules(variant);
  const ev = evaluatorFor(variant);
  const nh = Math.min(hole.length, 5);
  const nb = Math.min(board.length, 8);
  if (nb < 3 || nh < 2 || opps < 1) return 0;
  const used = new Uint8Array(52);
  for (let i = 0; i < nh; i++) used[(heroBuf[i] = cardCode(hole[i]!))] = 1;
  for (let i = 0; i < nb; i++) used[(boardBuf[i] = cardCode(board[i]!))] = 1;
  const mine = ev(heroBuf, nh, boardBuf, nb);
  const unseen: number[] = [];
  for (const c of deckOf(rules)) if (!used[c]) unseen.push(c);
  let beat = 0;
  let total = 0;
  for (let i = 0; i < unseen.length; i++) {
    pairBuf[0] = unseen[i]!;
    for (let j = i + 1; j < unseen.length; j++) {
      pairBuf[1] = unseen[j]!;
      if (ev(pairBuf, 2, boardBuf, nb) > mine) beat++;
      total++;
    }
  }
  if (total === 0) return 0;
  const pairsPerHand = (nh * (nh - 1)) / 2;
  return 1 - Math.pow(1 - beat / total, pairsPerHand * opps);
}

/**
 * Reins in a decision of a medium or hard bot in the Omaha family:
 * - never stack off multiway (or heads-up against a raise) with a hand that
 *   is likely beaten already, unless a big draw still has the equity for it;
 * - bet or raise for value only when few holdings beat the hand: the rest is
 *   checked, called or folded on equity.
 */
export function nutGuard(e: Env, d: BotDecision, eq: number, mh: MadeHand): BotDecision {
  if (!e.profile.nutGame || e.stage === 'preflop') return d;
  if (d.action !== 'raise' && d.action !== 'call') return d;
  const { ctx } = e;
  const added = d.action === 'raise' ? d.amount - ctx.myBet : e.call;
  const stackOff = added >= 0.35 * e.stack || added >= 0.8 * (e.pot + e.call);
  const multiway = e.opps >= 2;
  if (d.action === 'call' && !stackOff) return d;
  const danger = beatenNow(ctx.variant, ctx.hole, ctx.board, Math.min(e.opps, 4));
  // A big draw (a wrap, or the nut flush draw) is worth its equity while cards are to come.
  const bigDraw = !e.final && (mh.drawOuts >= 12 || mh.nutFlushDraw);
  const drawOk = bigDraw && eq >= e.potOdds + 0.08;
  if (stackOff) {
    const limit = multiway || ctx.raisesThisRound >= 2 ? 0.08 : 0.25;
    if (danger <= limit || drawOk) return d;
    // Beaten too often to stack off: check, or call only what is not itself a stack-off.
    if (!e.facing) return { action: 'check' };
    const callCommits = e.call >= 0.35 * e.stack || e.call >= 0.8 * e.pot;
    if (!callCommits) return { action: 'call' };
    return !multiway && danger <= 2 * limit ? { action: 'call' } : { action: 'fold' };
  }
  // A raise that does not commit the stack: value needs few holdings that beat it.
  const limit = multiway ? 0.25 : 0.45;
  if (danger <= limit || bigDraw) return d;
  return e.facing ? { action: 'call' } : { action: 'check' };
}
