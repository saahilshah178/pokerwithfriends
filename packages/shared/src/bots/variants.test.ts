import { describe, expect, it } from 'vitest';
import { seededRandomInt } from '../engine';
import type { BotLevel } from '../protocol';
import { VARIANT_IDS, type VariantId } from '../variants';
import { madeHand } from './cardinfo';
import { variantEquity } from './equity';
import { decideBotAction, decideBotChoice, type BotChoiceContext, type BotContext, type BotDecision } from './index';
import { cs, isLegal, isValidChoice, mkCtx, randomContext, type CtxSpec } from './simkit';
import { startingHand } from './starting';

const LEVELS: BotLevel[] = ['easy', 'medium', 'hard'];

/** Share of `trials` seeded decisions for which `pick` holds. */
function rate(ctx: BotContext, trials: number, pick: (d: BotDecision) => boolean, seed0 = 1): number {
  let hits = 0;
  for (let i = 0; i < trials; i++) if (pick(decideBotAction(ctx, seededRandomInt(seed0 + i * 7919)))) hits++;
  return hits / trials;
}

const isFold = (d: BotDecision) => d.action === 'fold';
const isRaise = (d: BotDecision) => d.action === 'raise';
const ctxOf = (variant: VariantId, s: CtxSpec) => mkCtx({ ...s, variant });

function choiceCtx(c: Partial<BotChoiceContext> & Pick<BotChoiceContext, 'variant' | 'kind' | 'hole'>): BotChoiceContext {
  const board = c.board ?? [];
  return {
    level: 'medium',
    count: 0,
    cost: 0,
    board,
    boards: [board],
    street: board.length === 0 ? 'preflop' : 'flop',
    pot: 30,
    stack: 2000,
    bigBlind: 20,
    playersInHand: 3,
    seatsFromButton: 0,
    tableSize: 6,
    ...c,
  };
}

/** How often each set of discarded indexes is chosen. */
function discardShare(ctx: BotChoiceContext, trials: number): Map<string, number> {
  const out = new Map<string, number>();
  for (let i = 0; i < trials; i++) {
    const c = decideBotChoice(ctx, seededRandomInt(31 + i * 104729));
    expect(isValidChoice(ctx, c)).toBe(true);
    const key = c.kind === 'redraw' ? String(c.redraw) : c.cards.join(',');
    out.set(key, (out.get(key) ?? 0) + 1 / trials);
  }
  return out;
}

describe('robustness in every variant', () => {
  it('every decision is legal for random contexts of every variant, street and bet limit', () => {
    const rnd = seededRandomInt(777);
    for (const variant of VARIANT_IDS) {
      for (const level of LEVELS) {
        for (let i = 0; i < 400; i++) {
          const ctx = randomContext(rnd, level, variant, i % 2 === 0 ? 'noLimit' : 'potLimit');
          const d = decideBotAction(ctx, rnd);
          if (!isLegal(ctx, d)) throw new Error(`illegal ${JSON.stringify(d)} for ${JSON.stringify(ctx)}`);
          if (ctx.legal.canCheck) expect(d.action).not.toBe('fold');
        }
      }
    }
  }, 30_000);

  it('is deterministic for a given seed and leaves its input alone', () => {
    const rnd = seededRandomInt(31);
    for (const variant of VARIANT_IDS) {
      for (let i = 0; i < 30; i++) {
        const ctx = randomContext(rnd, LEVELS[i % 3]!, variant, i % 2 ? 'potLimit' : 'noLimit');
        const copy = JSON.parse(JSON.stringify(ctx));
        const seed = rnd(1e9);
        expect(decideBotAction(ctx, seededRandomInt(seed))).toEqual(decideBotAction(ctx, seededRandomInt(seed)));
        expect(ctx).toEqual(copy);
      }
    }
    const choice = choiceCtx({ level: 'hard', variant: 'irish', kind: 'discard', count: 2, hole: cs('Ah Kh 9c 9d'), board: cs('9s 5c 2d') });
    const copy = JSON.parse(JSON.stringify(choice));
    expect(decideBotChoice(choice, seededRandomInt(8))).toEqual(decideBotChoice(choice, seededRandomInt(8)));
    expect(choice).toEqual(copy);
  });

  it('survives contexts no real hand produces', () => {
    const odd: BotContext[] = [
      { ...mkCtx({ hole: cs('As Kd Qh Jc Tc'), board: cs('2c 3d 4h 5s 6c 7d 8h') }), variant: 'omaha' },
      { ...mkCtx({ hole: cs('As'), board: cs('2c 3d 4h') }), variant: 'bigO' },
      { ...mkCtx({ hole: cs('2c 3c'), board: [] }), variant: 'shortDeck' },
      { ...mkCtx({ hole: cs('As Ad'), board: cs('As Kd 2c') }), variant: 'doubleBoard', boards: [] },
      { ...mkCtx({ hole: cs('As Ad Ac'), board: cs('Kd 2c 3h'), discardsToCome: 5 }), variant: 'irish' },
      { ...mkCtx({ hole: cs('As Ad'), board: cs('Kd 2c 3h') }), opponentsShown: [cs('As'), cs('Kd Qd Jd')], opponentsRedrew: -4 },
    ];
    for (const ctx of odd) {
      for (const level of LEVELS) {
        const c = { ...ctx, level };
        for (let s = 0; s < 10; s++) expect(isLegal(c, decideBotAction(c, seededRandomInt(s)))).toBe(true);
      }
    }
    const choices: BotChoiceContext[] = [
      choiceCtx({ variant: 'irish', kind: 'discard', count: 2, hole: cs('As Ad'), board: cs('Kd 2c 3h') }),
      choiceCtx({ variant: 'faceUp', kind: 'expose', count: 3, hole: cs('As Kd') }),
      choiceCtx({ variant: 'pineapple', kind: 'discard', count: 1, hole: cs('As Ad 7c'), board: cs('Kd 2c 3h 4h 5h 6h') }),
      choiceCtx({ variant: 'hollywood', kind: 'redraw', hole: cs('As'), cost: -5 }),
    ];
    for (const ctx of choices) {
      for (const level of LEVELS) {
        const c = { ...ctx, level };
        const want = Math.min(c.count, c.hole.length);
        const r = decideBotChoice(c, seededRandomInt(3));
        expect(r.kind).toBe(c.kind);
        if (r.kind !== 'redraw') {
          expect(new Set(r.cards).size).toBe(want);
          expect(r.cards.every((i) => i >= 0 && i < c.hole.length)).toBe(true);
        }
      }
    }
  });
});

describe('Omaha and Big O: nut awareness', () => {
  // River, three opponents, a pot-sized bet that would commit 40% of the stack.
  const river = cs('Kh 9h 4h 2c 7d');
  const spot = (level: BotLevel, hole: string, variant: VariantId = 'omaha') =>
    ctxOf(variant, { level, hole: cs(hole), board: river, pot: 1200, currentBet: 600, stack: 1500, playersInHand: 4, raisesThisRound: 1, betLimit: 'potLimit' });

  it('medium and hard do not stack off with a bare non-nut flush multiway', () => {
    for (const level of ['medium', 'hard'] as const) {
      expect(rate(spot(level, 'Qh Jh 8c 3s'), 120, isFold), level).toBeGreaterThan(0.9);
      expect(rate(spot(level, 'Qh Jh 8c 3s Td', 'bigO'), 80, isFold), `${level} Big O`).toBeGreaterThan(0.9);
    }
  });

  it('never folds the nut flush there, and raises it', () => {
    for (const level of LEVELS) {
      const ctx = spot(level, 'Ah Jh 8c 3s');
      expect(rate(ctx, 120, isFold), level).toBe(0);
      if (level !== 'easy') expect(rate(ctx, 120, isRaise), level).toBeGreaterThan(0.4);
    }
  });

  it('does not get it in with a bare overpair against a multiway raise', () => {
    for (const level of ['medium', 'hard'] as const) {
      const ctx = ctxOf('omaha', {
        level,
        hole: cs('As Ad 7c 2h'),
        board: cs('Kh Ts 8d'),
        pot: 2400,
        currentBet: 1000,
        myBet: 200,
        stack: 1600,
        playersInHand: 3,
        raisesThisRound: 2,
      });
      expect(rate(ctx, 100, isFold), level).toBeGreaterThan(0.85);
    }
  });

  it('values a big wrap on the flop', () => {
    // Q-J-T-8 on 9-7-2: thirteen-plus outs to a straight
    for (const level of ['medium', 'hard'] as const) {
      const ctx = ctxOf('omaha', { level, hole: cs('Qs Jd Tc 8h'), board: cs('9d 7s 2c'), pot: 200, currentBet: 100, stack: 2000, playersInHand: 2 });
      expect(rate(ctx, 100, isFold), level).toBeLessThan(0.1);
    }
  });

  it('caps no-limit bets at the pot when deep, and opens preflop to a pot-sized raise at most', () => {
    for (const level of ['medium', 'hard'] as const) {
      const ctx = ctxOf('omaha', { level, hole: cs('As Ah Ks Kh'), currentBet: 60, pot: 90, stack: 4000, bb: 20, raisesThisRound: 1, tableSize: 6, seatsFromButton: 0 });
      for (let s = 0; s < 60; s++) {
        const d = decideBotAction(ctx, seededRandomInt(s));
        expect(d.action).not.toBe('fold');
        if (d.action === 'raise') expect(d.amount).toBeLessThanOrEqual(60 + 90 + 60);
      }
    }
  });

  it('plays more hands than in Hold’em and ranks starting hands by Hutchison points', () => {
    expect(startingHand('omaha', cs('As Ah Ks Kh')).pct).toBeGreaterThan(0.99);
    expect(startingHand('omaha', cs('Js Ts 9h 8h')).pct).toBeGreaterThan(startingHand('omaha', cs('As Ad Ac 2s')).pct);
    expect(startingHand('omaha', cs('Ks 9h 7d 2c')).pct).toBeLessThan(0.3);
    expect(startingHand('bigO', cs('As Ah Ks Kh 2c')).pct).toBeGreaterThan(startingHand('bigO', cs('9s 7h 5d 3c 2d')).pct);
  });
});

describe('Pineapple family and Irish', () => {
  it('Crazy Pineapple keeps the card that makes trips', () => {
    const ctx = choiceCtx({ variant: 'crazyPineapple', kind: 'discard', count: 1, hole: cs('Ah Kh 7c'), board: cs('7d 7s 2c') });
    // either big card may go, never the seven
    for (const level of ['medium', 'hard'] as const) expect(discardShare({ ...ctx, level }, 30).get('2') ?? 0, level).toBe(0);
    // a beginner sometimes keeps the pretty suited cards
    const easy = discardShare({ ...ctx, level: 'easy' }, 300);
    expect(easy.get('2') ?? 0).toBeGreaterThan(0.1);
    expect(easy.get('2') ?? 0).toBeLessThan(0.5);
  });

  it('Irish keeps the set over two big hearts, and the nut flush draw over junk', () => {
    const set = choiceCtx({ variant: 'irish', kind: 'discard', count: 2, hole: cs('Ah Kh 9c 9d'), board: cs('9s 5c 2d') });
    const draw = choiceCtx({ variant: 'irish', kind: 'discard', count: 2, hole: cs('7c Ah 2d 3h'), board: cs('Kh 8h 4s') });
    for (const level of ['medium', 'hard'] as const) {
      expect(discardShare({ ...set, level }, 20).get('0,1') ?? 0, level).toBeGreaterThan(0.95);
      expect(discardShare({ ...draw, level }, 20).get('0,2') ?? 0, level).toBeGreaterThan(0.9);
    }
  });

  it('Pineapple keeps the best two cards before the flop', () => {
    const ctx = choiceCtx({ variant: 'pineapple', kind: 'discard', count: 1, hole: cs('7c As Ad') });
    for (const level of LEVELS) expect(discardShare({ ...ctx, level }, 20).get('0') ?? 0, level).toBeGreaterThan(0.9);
  });

  it('counts the options of a three-card hand', () => {
    expect(startingHand('crazyPineapple', cs('As Ks Qh')).pct).toBeGreaterThan(startingHand('crazyPineapple', cs('As Ks 2d')).pct);
    expect(startingHand('lazyPineapple', cs('7c 2d 9h')).pct).toBeLessThan(0.2);
  });

  it('bets the flop with the best hand it will keep, knowing the discard is coming', () => {
    // set of sevens with an ace: keeps 7 and A, a monster on 7-7-2
    const ctx = ctxOf('crazyPineapple', { level: 'medium', hole: cs('Ah Kh 7c'), board: cs('7d 7s 2c'), discardsToCome: 1, pot: 100 });
    expect(rate(ctx, 100, isRaise)).toBeGreaterThan(0.5);
    const eq = variantEquity({ variant: 'crazyPineapple', hole: cs('Ah Kh 7c'), boards: [cs('7d 7s 2c')], opps: 1, samples: 400, rnd: seededRandomInt(5), minPct: 0, discardsToCome: 1 });
    expect(eq.keeps).not.toBeNull();
    expect(eq.eq).toBeGreaterThan(0.85);
  });

  it('Lazy Pineapple uses at most two hole cards', () => {
    // three spades in hand and two on the board: a flush needs only two of them
    const mh = madeHand('lazyPineapple', cs('As Ks Qs'), cs('Js 2s 3s 4h 9c'), false);
    expect(mh.category).toBe(5);
    expect(madeHand('lazyPineapple', cs('As Ks Qs'), cs('Js 2d 3d 4h 9c'), false).category).toBeLessThan(5);
  });
});

describe('Short Deck', () => {
  it('knows that a flush beats a full house', () => {
    const board = cs('Ks Kd 9s 6s 7h');
    const hole = cs('As Ts');
    const shortEq = variantEquity({ variant: 'shortDeck', hole, boards: [board], opps: 3, samples: 600, rnd: seededRandomInt(1), minPct: 0.4 }).eq;
    expect(shortEq).toBeGreaterThan(0.85);
    for (const level of ['medium', 'hard'] as const) {
      const ctx = ctxOf('shortDeck', { level, hole, board, pot: 3000, currentBet: 1500, stack: 1500, playersInHand: 2, raisesThisRound: 1 });
      expect(rate(ctx, 60, isFold), level).toBe(0);
    }
  });

  it('values pairs higher and starts from the six', () => {
    expect(startingHand('shortDeck', cs('7c 7d')).pct).toBeGreaterThan(startingHand('shortDeck', cs('Kc Td')).pct);
    expect(startingHand('shortDeck', cs('As 6s')).pct).toBeGreaterThan(startingHand('shortDeck', cs('Ks 6s')).pct);
  });
});

describe('Red River', () => {
  it('keeps a draw alive on a red river and treats a black river as final', () => {
    const hole = cs('Ah Qh');
    const red = cs('Kh 9h 2c 3s 5d'); // red river: another card comes
    const black = cs('Kh 9h 2c 3s 5s');
    const opts = { variant: 'redRiver' as const, hole, opps: 1, samples: 1500, rnd: seededRandomInt(2), minPct: 0 };
    const onRed = variantEquity({ ...opts, boards: [red] }).eq;
    const onBlack = variantEquity({ ...opts, boards: [black] }).eq;
    expect(onRed).toBeGreaterThan(onBlack + 0.05);
    // a flush draw facing a small bet on a red river: hard calls
    const ctx = ctxOf('redRiver', { level: 'hard', hole: cs('Ah Th'), board: red, pot: 400, currentBet: 100, playersInHand: 2 });
    expect(ctx.street).toBe('river');
    expect(rate(ctx, 100, isFold)).toBeLessThan(0.2);
  });

  it('plays the red streets with up to eight board cards', () => {
    for (const board of [cs('Kh 9h 2c 3s 5d 6h'), cs('Kh 9h 2c 3s 5d 6h 8d'), cs('Kh 9h 2c 3s 5d 6h 8d 4h')]) {
      for (const level of LEVELS) {
        const ctx = ctxOf('redRiver', { level, hole: cs('Ac 7d'), board, pot: 400, currentBet: 200 });
        for (let s = 0; s < 20; s++) expect(isLegal(ctx, decideBotAction(ctx, seededRandomInt(s)))).toBe(true);
      }
    }
  });
});

describe('Double Board', () => {
  it('values strength on both boards far above strength on one', () => {
    const board1 = cs('Ah Kd 7c 4s 2h');
    const both = cs('Ac Kh 9d 5s 3c');
    const dead = cs('9s 9d 8h 7s 6h'); // ace-king high where almost anything beats it
    const eqOf = (b2: string[]) =>
      variantEquity({ variant: 'doubleBoard', hole: cs('As Ks'), boards: [board1, b2 as never], opps: 1, samples: 3000, rnd: seededRandomInt(3), minPct: 0 }).eq;
    expect(eqOf(both)).toBeGreaterThan(0.85);
    expect(eqOf(dead)).toBeLessThan(0.7);
    expect(eqOf(dead)).toBeGreaterThan(0.4);
    for (const level of ['medium', 'hard'] as const) {
      const spot = (b2: string[]) =>
        ctxOf('doubleBoard', { level, hole: cs('As Ks'), board: board1, board2: b2 as never, pot: 600, currentBet: 300, stack: 3000, playersInHand: 2 });
      const raiseBoth = rate(spot(both), 200, isRaise);
      const raiseOne = rate(spot(dead), 200, isRaise);
      expect(raiseBoth, level).toBeGreaterThan(0.3);
      expect(raiseOne, level).toBeLessThan(raiseBoth / 3);
    }
  });
});

describe('Face-Up Hold’em', () => {
  it('shows the lower card more often than not, but not always', () => {
    for (const level of ['medium', 'hard'] as const) {
      const ctx = choiceCtx({ level, variant: 'faceUp', kind: 'expose', count: 1, hole: cs('Kd Qc') });
      const low = discardShare(ctx, 400).get('1') ?? 0;
      expect(low, level).toBeGreaterThan(0.65);
      expect(low, level).toBeLessThan(0.97);
    }
    const easy = discardShare(choiceCtx({ level: 'easy', variant: 'faceUp', kind: 'expose', count: 1, hole: cs('Kd 4c') }), 400).get('1') ?? 0;
    expect(easy).toBeGreaterThan(0.35);
    expect(easy).toBeLessThan(0.65);
  });

  it('reads the opponents’ shown cards', () => {
    const opts = { variant: 'faceUp' as const, hole: cs('Kc Kd'), boards: [[]], opps: 1, samples: 3000, minPct: 0 };
    const vsAce = variantEquity({ ...opts, rnd: seededRandomInt(4), shown: [cs('As')] }).eq;
    const vsDeuce = variantEquity({ ...opts, rnd: seededRandomInt(4), shown: [cs('2c')] }).eq;
    expect(vsDeuce).toBeGreaterThan(vsAce + 0.1);
  });

  it('hard bluffs less when its shown card does not fit the board', () => {
    // the six of hearts tells of a flush on this board; the three of clubs tells of nothing
    const board = cs('Ah Kh 9h 8d 2c');
    const base = { level: 'hard' as const, hole: cs('6h 3c'), board, pot: 200, playersInHand: 2, playersBehind: 0 };
    const fits = rate(ctxOf('faceUp', { ...base, holeShown: [true, false] }), 3000, isRaise);
    const odd = rate(ctxOf('faceUp', { ...base, holeShown: [false, true] }), 3000, isRaise);
    expect(fits).toBeGreaterThan(odd * 1.8);
  });
});

describe('Hollywood Hold’em', () => {
  const redraw = (level: BotLevel, hole: string, cost: number, extra: Partial<BotChoiceContext> = {}) => {
    const ctx = choiceCtx({ level, variant: 'hollywood', kind: 'redraw', hole: cs(hole), cost, ...extra });
    return discardShare(ctx, 200).get('true') ?? 0;
  };

  it('swaps 7-2 offsuit for a cheap fee and keeps aces', () => {
    for (const level of ['medium', 'hard'] as const) {
      expect(redraw(level, '7c 2d', 5), level).toBeGreaterThan(0.85); // a quarter of a big blind
      expect(redraw(level, 'As Ad', 5), level).toBe(0);
      expect(redraw(level, 'As Ad', 0), level).toBe(0);
      expect(redraw(level, '8c 3d', 0, { seatsFromButton: 4 }), level).toBeGreaterThan(0.999); // free: every below-average hand
    }
  });

  it('never swaps when the fee is most of the stack', () => {
    for (const level of LEVELS) expect(redraw(level, '7c 2d', 40, { stack: 60 }), level).toBe(0);
  });

  it('easy swaps by gut feeling', () => {
    const junk = redraw('easy', '7c 2d', 10);
    const good = redraw('easy', 'Kc Qd', 10);
    expect(junk).toBeGreaterThan(0.2);
    expect(junk).toBeLessThan(0.8);
    expect(good).toBeGreaterThan(0);
  });

  it('knows an opponent who swapped holds a random hand', () => {
    const opts = { variant: 'hollywood' as const, hole: cs('Ac 7d'), boards: [[]], opps: 1, samples: 3000, minPct: 0.8 };
    const vsKept = variantEquity({ ...opts, rnd: seededRandomInt(9), keptFloor: 0.12 }).eq;
    const vsSwapped = variantEquity({ ...opts, rnd: seededRandomInt(9), keptFloor: 0.12, randomOpps: 1 }).eq;
    expect(vsSwapped).toBeGreaterThan(vsKept + 0.02);
  });
});

describe('pot-limit', () => {
  it('raises within the cap and never assumes an all-in', () => {
    const rnd = seededRandomInt(55);
    let capped = 0;
    for (const variant of VARIANT_IDS) {
      for (let i = 0; i < 300; i++) {
        const ctx = randomContext(rnd, LEVELS[i % 3]!, variant, 'potLimit');
        const d = decideBotAction(ctx, rnd);
        expect(isLegal(ctx, d)).toBe(true);
        if (d.action === 'raise') {
          expect(d.amount).toBeLessThanOrEqual(ctx.legal.maxRaiseTo);
          if (!ctx.legal.maxIsAllIn) capped++;
        }
      }
    }
    expect(capped).toBeGreaterThan(20);
  });

  it('a short stack that wanted to push keeps going after a pot-sized re-raise', () => {
    for (const level of ['medium', 'hard'] as const) {
      // opened to the pot (70) with 9 big blinds, re-raised to 210
      const ctx = mkCtx({ level, hole: cs('Ah Kd'), betLimit: 'potLimit', bb: 20, myBet: 70, currentBet: 210, stack: 110, pot: 310, raisesThisRound: 2, tableSize: 6, seatsFromButton: 1 });
      expect(rate(ctx, 50, isFold), level).toBe(0);
    }
  });
});
