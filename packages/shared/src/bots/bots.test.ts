import { describe, expect, it } from 'vitest';
import { createDeck, seededRandomInt } from '../engine';
import type { BotLevel } from '../protocol';
import { BOT_NAMES, botRunItTwiceVote, botThinkTimeMs, decideBotAction, type BotContext } from './index';
import { c2, cs, isLegal, mkCtx, randomContext, simulate } from './simkit';

declare const console: { info(...args: unknown[]): void };
declare const performance: { now(): number };

const LEVELS: BotLevel[] = ['easy', 'medium', 'hard'];

/** Share of `trials` seeded runs in which `pick` returns true. */
function rate(ctx: BotContext, trials: number, pick: (d: ReturnType<typeof decideBotAction>) => boolean, seed0 = 1): number {
  let hits = 0;
  for (let i = 0; i < trials; i++) if (pick(decideBotAction(ctx, seededRandomInt(seed0 + i * 7919)))) hits++;
  return hits / trials;
}

describe('legality fuzz', () => {
  for (const level of LEVELS) {
    it(`${level}: every decision is legal`, () => {
      const rnd = seededRandomInt(12345 + level.length);
      const n = 12000;
      for (let i = 0; i < n; i++) {
        const ctx = randomContext(rnd, level);
        const d = decideBotAction(ctx, rnd);
        if (!isLegal(ctx, d)) throw new Error(`illegal ${JSON.stringify(d)} for ${JSON.stringify(ctx)}`);
        if (ctx.legal.canCheck) expect(d.action).not.toBe('fold');
      }
    });
  }

  it('handles edge cases: one chip, all-in only, no raise allowed', () => {
    for (const level of LEVELS) {
      for (const street of [[], cs('2c 7d 9h'), cs('2c 7d 9h Ks'), cs('2c 7d 9h Ks Qd')]) {
        for (const stack of [1, 3, 10, 1e6]) {
          for (const currentBet of [0, 1, 50]) {
            const ctx = mkCtx({ level, hole: c2('7c', '2d'), board: street, stack, currentBet, bb: 10, canRaise: stack > 5 });
            for (let s = 0; s < 20; s++) expect(isLegal(ctx, decideBotAction(ctx, seededRandomInt(s)))).toBe(true);
          }
        }
      }
    }
  });
});

describe('determinism', () => {
  it('same context and seed give the same decision', () => {
    const rnd = seededRandomInt(99);
    for (const level of LEVELS) {
      for (let i = 0; i < 300; i++) {
        const ctx = randomContext(rnd, level);
        const seed = rnd(1e9);
        const a = decideBotAction(ctx, seededRandomInt(seed));
        const b = decideBotAction(ctx, seededRandomInt(seed));
        expect(b).toEqual(a);
        expect(botThinkTimeMs(ctx, seededRandomInt(seed))).toBe(botThinkTimeMs(ctx, seededRandomInt(seed)));
      }
    }
  });

  it('does not mutate its input', () => {
    const ctx = randomContext(seededRandomInt(4), 'hard');
    const copy = JSON.parse(JSON.stringify(ctx));
    decideBotAction(ctx, seededRandomInt(1));
    expect(ctx).toEqual(copy);
  });
});

describe('sanity per level', () => {
  const spots: { name: string; ctx: (level: BotLevel) => BotContext }[] = [
    { name: 'button, unopened', ctx: (level) => mkCtx({ level, hole: c2('As', 'Ah'), tableSize: 6, seatsFromButton: 0, playersInHand: 6 }) },
    { name: 'UTG, unopened', ctx: (level) => mkCtx({ level, hole: c2('Ac', 'Ad'), tableSize: 9, seatsFromButton: 6, playersInHand: 9, playersBehind: 8 }) },
    {
      name: 'facing a 3x raise',
      ctx: (level) => mkCtx({ level, hole: c2('Ah', 'Ac'), tableSize: 6, seatsFromButton: 1, currentBet: 30, pot: 45, playersInHand: 3 }),
    },
    {
      name: 'facing a 3-bet',
      ctx: (level) => mkCtx({ level, hole: c2('Ah', 'Ac'), tableSize: 6, seatsFromButton: 1, currentBet: 90, myBet: 30, pot: 135, raisesThisRound: 2 }),
    },
    {
      name: 'facing a shove',
      ctx: (level) => mkCtx({ level, hole: c2('Ah', 'Ac'), stack: 600, currentBet: 1000, pot: 1045, raisesThisRound: 1, playersInHand: 2 }),
    },
    { name: 'short stack', ctx: (level) => mkCtx({ level, hole: c2('As', 'Ad'), stack: 70, tableSize: 6, seatsFromButton: 3 }) },
  ];
  for (const level of LEVELS) {
    for (const spot of spots) {
      it(`${level} never folds aces preflop (${spot.name})`, () => {
        const ctx = spot.ctx(level);
        expect(rate(ctx, 150, (d) => d.action === 'fold')).toBe(0);
      });
    }
    it(`${level} mostly raises or calls aces on the button`, () => {
      expect(rate(spots[0]!.ctx(level), 200, (d) => d.action === 'raise' || d.action === 'call')).toBeGreaterThan(0.6);
    });
  }

  it('medium and hard fold 72o facing a raise from early position', () => {
    for (const level of ['medium', 'hard'] as const) {
      for (const seatsFromButton of [0, 1, 2, 3, 4]) {
        const ctx = mkCtx({ level, hole: c2('7c', '2d'), tableSize: 9, seatsFromButton, currentBet: 30, pot: 45, playersInHand: 3, raisesThisRound: 1 });
        expect(rate(ctx, 300, (d) => d.action === 'fold')).toBeGreaterThanOrEqual(0.97);
      }
    }
  });

  it('easy does not shove 72o and folds junk to big bets', () => {
    const open = mkCtx({ level: 'easy', hole: c2('7c', '2d'), tableSize: 6, seatsFromButton: 0 });
    expect(rate(open, 300, (d) => d.action === 'raise')).toBe(0);
    const big = mkCtx({ level: 'easy', hole: c2('7c', '2d'), tableSize: 6, seatsFromButton: 0, currentBet: 120, pot: 135, raisesThisRound: 1 });
    expect(rate(big, 300, (d) => d.action === 'fold')).toBeGreaterThan(0.95);
    const flop = mkCtx({ level: 'easy', hole: c2('7c', '2d'), board: cs('Kh Qs 9d'), currentBet: 200, pot: 300 });
    expect(rate(flop, 300, (d) => d.action === 'fold')).toBeGreaterThan(0.9);
  });

  it('hard opens more hands on the button than under the gun', () => {
    const deck = createDeck();
    const openShare = (seatsFromButton: number, level: BotLevel) => {
      let opened = 0;
      let total = 0;
      for (let i = 0; i < deck.length; i++) {
        for (let j = i + 1; j < deck.length; j++) {
          const ctx = mkCtx({ level, hole: [deck[i]!, deck[j]!], tableSize: 9, seatsFromButton, playersBehind: seatsFromButton === 0 ? 2 : 8, playersInHand: 9 });
          const d = decideBotAction(ctx, seededRandomInt(i * 52 + j + 1));
          total++;
          if (d.action !== 'fold') opened++;
        }
      }
      return opened / total;
    };
    const btn = openShare(0, 'hard');
    const utg = openShare(6, 'hard');
    expect(btn).toBeGreaterThan(utg * 1.8);
    expect(openShare(0, 'medium')).toBeGreaterThan(openShare(6, 'medium') * 1.5);
    // the three levels have different appetites: easy loosest, medium tightest under the gun
    expect(openShare(6, 'easy')).toBeGreaterThan(openShare(6, 'medium') * 1.5);
    console.info(`open share (9-handed): hard btn ${btn.toFixed(2)} utg ${utg.toFixed(2)}; medium btn ${openShare(0, 'medium').toFixed(2)} utg ${openShare(6, 'medium').toFixed(2)}; easy utg ${openShare(6, 'easy').toFixed(2)}`);
  });

  it('nobody folds when a check is free', () => {
    const rnd = seededRandomInt(2024);
    for (const level of LEVELS) {
      for (let i = 0; i < 3000; i++) {
        const ctx = randomContext(rnd, level);
        if (!ctx.legal.canCheck) continue;
        expect(decideBotAction(ctx, rnd).action).not.toBe('fold');
      }
    }
  });

  it('nobody folds the nuts on the river', () => {
    const boards: [string, string][] = [
      ['As Ks Qs 2d 3c', 'Js Ts'], // royal flush
      ['9c 9d 9h 2d 3c', '9s Kd'], // quads
      ['Kc Kd 5h 5d 2c', 'Ks 5s'], // full house, top set of kings
    ];
    for (const level of LEVELS) {
      for (const [board, hole] of boards) {
        const [a, b] = cs(hole) as [string, string];
        for (const [currentBet, pot] of [[50, 150], [200, 300], [900, 1000], [3000, 3100]] as const) {
          const ctx = mkCtx({ level, hole: c2(a, b), board: cs(board), stack: 3000, currentBet, pot, playersInHand: 3, raisesThisRound: 1 });
          expect(rate(ctx, 60, (d) => d.action === 'fold'), `${level} ${board} ${hole} bet ${currentBet}`).toBe(0);
        }
      }
    }
  });

  it('easy calls more often than medium in marginal spots', () => {
    const hands: [string, string][] = [['Kc', '7d'], ['Qh', '8c'], ['Jd', '9s'], ['Th', '6h'], ['9c', '8d'], ['Ac', '4d']];
    const calls = (level: BotLevel) => {
      let c = 0;
      let t = 0;
      for (const [a, b] of hands) {
        const ctx = mkCtx({ level, hole: c2(a, b), tableSize: 6, seatsFromButton: 2, currentBet: 30, pot: 45, playersInHand: 3, raisesThisRound: 1 });
        c += rate(ctx, 100, (d) => d.action === 'call');
        t++;
      }
      return c / t;
    };
    const easy = calls('easy');
    const medium = calls('medium');
    expect(easy).toBeGreaterThan(medium + 0.3);

    // postflop: bottom pair facing a half-pot bet
    const flopCalls = (level: BotLevel) =>
      rate(mkCtx({ level, hole: c2('5h', '4c'), board: cs('Kd 5s 9c'), currentBet: 250, pot: 500, playersInHand: 2 }), 400, (d) => d.action === 'call');
    expect(flopCalls('easy')).toBeGreaterThan(flopCalls('medium') + 0.1);
  });

  it('value-bets strong hands and does not bluff much at the easy level', () => {
    const strong = mkCtx({ level: 'easy', hole: c2('Ah', 'Ad'), board: cs('Ac 7d 2s'), pot: 100 });
    expect(rate(strong, 200, (d) => d.action === 'raise')).toBeGreaterThan(0.4);
    const air = mkCtx({ level: 'easy', hole: c2('Jh', '3d'), board: cs('Ac 7d 2s Kd 9c'), pot: 100 });
    expect(rate(air, 300, (d) => d.action === 'raise')).toBeLessThan(0.06);
  });

  it('hard semi-bluffs flush draws and bets monsters, medium folds air to aggression', () => {
    const draw = mkCtx({ level: 'hard', hole: c2('Ah', '5h'), board: cs('Kh 9h 2c'), pot: 100, wasAggressor: true });
    expect(rate(draw, 200, (d) => d.action === 'raise')).toBeGreaterThan(0.3);
    const air = mkCtx({ level: 'medium', hole: c2('Jh', '3d'), board: cs('Ac 7d 2s Kd'), currentBet: 150, pot: 250 });
    expect(rate(air, 100, (d) => d.action === 'fold')).toBeGreaterThan(0.9);
  });
});

describe('think time and other votes', () => {
  it('is quick for trivial decisions and slow for big ones', () => {
    const rnd = seededRandomInt(5);
    const trivial = mkCtx({ hole: c2('7c', '2d'), board: cs('Ks 9d 3h'), currentBet: 0, pot: 60 });
    const big = mkCtx({ hole: c2('Ah', 'Kd'), board: cs('Ks 9d 3h'), currentBet: 600, pot: 700, stack: 700 });
    const small = mkCtx({ hole: c2('Ah', 'Kd'), board: cs('Ks 9d 3h'), currentBet: 10, pot: 400, stack: 5000 });
    let tMin = Infinity;
    let tMax = 0;
    let bMin = Infinity;
    let bMax = 0;
    let bSum = 0;
    let tSum = 0;
    for (let i = 0; i < 500; i++) {
      const t = botThinkTimeMs(trivial, rnd);
      const b = botThinkTimeMs(big, rnd);
      tMin = Math.min(tMin, t);
      tMax = Math.max(tMax, t);
      bMin = Math.min(bMin, b);
      bMax = Math.max(bMax, b);
      bSum += b;
      tSum += t;
      expect(botThinkTimeMs(small, rnd)).toBeLessThanOrEqual(1400);
    }
    expect(tMin).toBeGreaterThanOrEqual(600);
    expect(tMax).toBeLessThanOrEqual(1800);
    expect(bMax).toBeLessThanOrEqual(3500);
    expect(bMin).toBeGreaterThanOrEqual(2000);
    expect(bSum / 500).toBeGreaterThan(tSum / 500 + 1200);
    expect(tMax).toBeGreaterThan(tMin + 300); // randomised
  });

  it('always returns a bounded duration', () => {
    const rnd = seededRandomInt(8);
    for (let i = 0; i < 5000; i++) {
      const ms = botThinkTimeMs(randomContext(rnd, LEVELS[i % 3]!), rnd);
      expect(ms).toBeGreaterThanOrEqual(600);
      expect(ms).toBeLessThanOrEqual(3500);
    }
  });

  it('run-it-twice votes vary by level but are never certain', () => {
    const share = (level: BotLevel) => {
      const rnd = seededRandomInt(77);
      let y = 0;
      for (let i = 0; i < 2000; i++) if (botRunItTwiceVote(level, rnd)) y++;
      return y / 2000;
    };
    const [e, m, h] = [share('easy'), share('medium'), share('hard')];
    for (const s of [e, m, h]) {
      expect(s).toBeGreaterThan(0.3);
      expect(s).toBeLessThan(0.85);
    }
    expect(e).toBeGreaterThan(h);
  });

  it('has enough distinct short names', () => {
    expect(BOT_NAMES.length).toBeGreaterThanOrEqual(20);
    expect(new Set(BOT_NAMES).size).toBe(BOT_NAMES.length);
    for (const n of BOT_NAMES) {
      expect(n.length).toBeGreaterThan(0);
      expect(n.length).toBeLessThanOrEqual(20);
    }
  });
});

describe('speed', () => {
  it('decides well within the CPU budget', () => {
    const rnd = seededRandomInt(31337);
    const ctxs: BotContext[] = [];
    for (let i = 0; i < 3000; i++) ctxs.push(randomContext(rnd, LEVELS[i % 3]!));
    // warm up
    for (let i = 0; i < 100; i++) decideBotAction(ctxs[i]!, rnd);
    let total = 0;
    let max = 0;
    const per: Record<string, { t: number; n: number }> = { easy: { t: 0, n: 0 }, medium: { t: 0, n: 0 }, hard: { t: 0, n: 0 } };
    for (const ctx of ctxs) {
      const t0 = performance.now();
      decideBotAction(ctx, rnd);
      const dt = performance.now() - t0;
      total += dt;
      max = Math.max(max, dt);
      per[ctx.level]!.t += dt;
      per[ctx.level]!.n++;
    }
    const avg = total / ctxs.length;
    console.info(
      `decision time: avg ${avg.toFixed(3)} ms, max ${max.toFixed(2)} ms; ` +
        LEVELS.map((l) => `${l} ${(per[l]!.t / per[l]!.n).toFixed(3)} ms`).join(', '),
    );
    expect(avg).toBeLessThan(20);
    expect(max).toBeLessThan(50);
  });
});

describe('strength ordering (engine simulation)', () => {
  it('hard wins chips from easy at a mixed table', () => {
    const table: BotLevel[] = ['hard', 'easy', 'medium', 'hard', 'easy', 'medium'];
    const t0 = performance.now();
    let net = { easy: 0, medium: 0, hard: 0 };
    let seatHands = { easy: 0, medium: 0, hard: 0 };
    let hands = 0;
    for (const seed of [11, 22, 33]) {
      const r = simulate(table, 1500, seed);
      for (const l of LEVELS) {
        net[l] += r.net[l];
        seatHands[l] += r.seatHands[l];
      }
      hands += r.hands;
    }
    const bbPer100 = (l: BotLevel) => (net[l] / 20 / seatHands[l]) * 100;
    const ms = performance.now() - t0;
    console.info(
      `simulation: ${hands} hands (${ms.toFixed(0)} ms), bb/100 per seat: ` +
        LEVELS.map((l) => `${l} ${bbPer100(l).toFixed(1)}`).join(', ') +
        `; chips net: ${JSON.stringify(net)}`,
    );
    expect(net.easy + net.medium + net.hard).toBe(0);
    expect(net.hard).toBeGreaterThan(0);
    expect(net.hard).toBeGreaterThan(net.easy);
    expect(net.easy).toBeLessThan(0);
  });
});
