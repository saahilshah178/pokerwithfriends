import { describe, expect, it } from 'vitest';
import { createDeck, seededRandomInt, shuffleInPlace } from '../engine';
import type { BotLevel } from '../protocol';
import { VARIANT_IDS, variantRules } from '../variants';
import { decideBotAction, decideBotChoice, type BotChoiceContext, type BotContext } from './index';
import { isLegal, isValidChoice, mkCtx, randomContext } from './simkit';

declare const console: { info(...args: unknown[]): void };
declare const performance: { now(): number };

const LEVELS: BotLevel[] = ['easy', 'medium', 'hard'];

/** A choice the variant can ask, from a random context of that variant. */
function choiceContext(ctx: BotContext, rnd: (n: number) => number): BotChoiceContext | null {
  const rules = variantRules(ctx.variant);
  const base = {
    level: ctx.level,
    variant: ctx.variant,
    pot: ctx.pot,
    stack: ctx.stack,
    bigBlind: ctx.bigBlind,
    playersInHand: ctx.playersInHand,
    seatsFromButton: ctx.seatsFromButton,
    tableSize: ctx.tableSize,
    hole: ctx.hole,
  };
  if (rules.discard && ctx.discardsToCome > 0) {
    const board = rules.discard.after === 'flop' ? (ctx.board.length === 3 ? ctx.board : null) : ctx.board.length === 0 ? [] : null;
    if (!board) return null;
    return { ...base, kind: 'discard', count: rules.discard.count, cost: 0, board, boards: [board], street: ctx.street };
  }
  if (rules.expose > 0 && ctx.street === 'preflop') return { ...base, kind: 'expose', count: rules.expose, cost: 0, board: [], boards: [[]], street: 'preflop' };
  if (rules.redraw && ctx.street === 'preflop') {
    return { ...base, kind: 'redraw', count: 0, cost: ctx.bigBlind * rnd(3), board: [], boards: [[]], street: 'preflop' };
  }
  return null;
}

/**
 * Bots decide on the request path of the game server: every decision and
 * every choice must stay within a few milliseconds, for every variant, at
 * every table size. The bounds are generous so that a slow machine does not
 * fail them; a regression that multiplies the cost still does.
 */
describe('decision time per variant', () => {
  const report: string[] = [];
  for (const variant of VARIANT_IDS) {
    it(variant, () => {
      const rnd = seededRandomInt(4242 + variant.length);
      const ctxs: BotContext[] = [];
      for (let i = 0; i < 900; i++) ctxs.push(randomContext(rnd, LEVELS[i % 3]!, variant, i % 2 === 0 ? 'noLimit' : 'potLimit'));
      for (let i = 0; i < 60; i++) decideBotAction(ctxs[i]!, rnd); // warm up
      let total = 0;
      let max = 0;
      let cTotal = 0;
      let cMax = 0;
      let cN = 0;
      for (const ctx of ctxs) {
        const t0 = performance.now();
        const d = decideBotAction(ctx, rnd);
        const dt = performance.now() - t0;
        total += dt;
        max = Math.max(max, dt);
        if (!isLegal(ctx, d)) throw new Error(`illegal ${JSON.stringify(d)} for ${JSON.stringify(ctx)}`);
        const cc = choiceContext(ctx, rnd);
        if (cc) {
          const t1 = performance.now();
          const c = decideBotChoice(cc, rnd);
          const ct = performance.now() - t1;
          cTotal += ct;
          cMax = Math.max(cMax, ct);
          cN++;
          if (!isValidChoice(cc, c)) throw new Error(`invalid ${JSON.stringify(c)} for ${JSON.stringify(cc)}`);
        }
      }
      const avg = total / ctxs.length;
      report.push(
        `${variant}: avg ${avg.toFixed(3)} ms, max ${max.toFixed(2)} ms` + (cN ? `; choices avg ${(cTotal / cN).toFixed(3)} ms, max ${cMax.toFixed(2)} ms` : ''),
      );
      expect(avg).toBeLessThan(6);
      expect(max).toBeLessThan(60);
      if (cN) expect(cTotal / cN).toBeLessThan(6);
    }, 30_000);
  }
  it('worst spots: a full table, the last street, facing a re-raise', () => {
    for (const variant of VARIANT_IDS) {
      const rules = variantRules(variant);
      const deck = createDeck(rules.deck);
      const rnd = seededRandomInt(99 + variant.length);
      let max = 0;
      for (let i = 0; i < 40; i++) {
        shuffleInPlace(deck, rnd);
        const holeN = rules.discard ? rules.holeCards - rules.discard.count : rules.holeCards;
        const boardN = rules.redRiver ? 7 : 5;
        const players = Math.min(10, rules.maxPlayers);
        const ctx = mkCtx({
          level: i % 2 === 0 ? 'hard' : 'medium',
          variant,
          hole: deck.slice(0, holeN),
          board: deck.slice(holeN, holeN + boardN),
          board2: rules.boards === 2 ? deck.slice(holeN + boardN, holeN + 2 * boardN) : undefined,
          tableSize: players,
          playersInHand: players,
          pot: 3000,
          currentBet: 1200,
          myBet: 400,
          stack: 5000,
          raisesThisRound: 2,
        });
        const t0 = performance.now();
        decideBotAction(ctx, rnd);
        max = Math.max(max, performance.now() - t0);
      }
      report.push(`${variant} worst spot: max ${max.toFixed(2)} ms`);
      expect(max).toBeLessThan(60);
    }
  }, 30_000);

  it('report', () => console.info(`decision time per variant:\n  ${report.join('\n  ')}`));
});
