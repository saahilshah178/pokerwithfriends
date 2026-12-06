import { describe, expect, it } from 'vitest';
import type { BetLimit, BotLevel } from '../protocol';
import { VARIANT_IDS, variantRules } from '../variants';
import { isLegal, simulate } from './simkit';

declare const console: { info(...args: unknown[]): void };
declare const performance: { now(): number };

const MIXED: BotLevel[] = ['hard', 'easy', 'medium', 'easy', 'hard', 'medium', 'medium', 'hard', 'easy', 'hard'];

/**
 * Every variant, both bet limits, heads-up, six-handed and full: bots of
 * mixed levels play complete hands through the real engine. The simulation
 * throws on any illegal action, invalid choice or stuck hand; chips must be
 * conserved.
 */
/** Hard bots against easy ones, seats alternating: hard must come out clearly ahead. */
describe('skill ordering in other games', () => {
  for (const variant of ['omaha', 'crazyPineapple'] as const) {
    it(`hard beats easy at ${variant}`, () => {
      const t0 = performance.now();
      const r = simulate(['hard', 'easy', 'hard', 'easy', 'hard', 'easy'], 2000, 2024, 100, 20, undefined, {
        variant,
        betLimit: variant === 'omaha' ? 'potLimit' : 'noLimit',
      });
      const bbPer100 = (l: BotLevel) => (r.net[l] / 20 / r.seatHands[l]) * 100;
      console.info(
        `${variant}: ${r.hands} hands (${(performance.now() - t0).toFixed(0)} ms), bb/100 per seat: hard ${bbPer100('hard').toFixed(1)}, easy ${bbPer100('easy').toFixed(1)}`,
      );
      expect(r.net.hard + r.net.easy).toBe(0);
      expect(bbPer100('hard')).toBeGreaterThan(20);
    }, 60_000);
  }
});

describe('self-play through the engine', () => {
  for (const variant of VARIANT_IDS) {
    for (const betLimit of ['noLimit', 'potLimit'] as BetLimit[]) {
      it(`${variant}, ${betLimit}`, () => {
        const full = Math.min(10, variantRules(variant).maxPlayers);
        const t0 = performance.now();
        let decisions = 0;
        let choices = 0;
        for (const [players, hands, stackBB] of [
          [2, 150, 40],
          [6, 150, 100],
          [full, 120, 25],
        ] as const) {
          const levels = MIXED.slice(0, players);
          const r = simulate(levels, hands, 1000 * players + variant.length, stackBB, 20, undefined, {
            variant,
            betLimit,
            redrawFeeBB: players === 2 ? 0 : 1,
            onDecision: (ctx, d) => {
              if (!isLegal(ctx, d)) throw new Error(`illegal ${JSON.stringify(d)}`);
            },
          });
          expect(r.net.easy + r.net.medium + r.net.hard).toBe(0);
          decisions += r.decisions;
          choices += r.choices;
        }
        const rules = variantRules(variant);
        if (rules.discard || rules.expose || rules.redraw) expect(choices).toBeGreaterThan(0);
        console.info(`${variant} ${betLimit}: ${decisions} decisions, ${choices} choices, ${(performance.now() - t0).toFixed(0)} ms`);
      }, 60_000);
    }
  }
});
