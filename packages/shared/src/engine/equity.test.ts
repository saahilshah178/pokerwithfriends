import { describe, expect, it } from 'vitest';
import type { Card } from '../cards';
import { createDeck, seededRandomInt } from './deck';
import { computeEquity } from './equity';

const h = (s: string) => s.split(' ') as Card[];
const hand = (s: string) => h(s) as [Card, Card];

describe('computeEquity', () => {
  it('AA vs KK preflop is about 82/18', () => {
    const eq = computeEquity([hand('As Ah'), hand('Kd Kc')], [], seededRandomInt(1), { samples: 20000 });
    expect(eq[0]!).toBeGreaterThan(0.79);
    expect(eq[0]!).toBeLessThan(0.85);
    expect(eq[0]! + eq[1]!).toBeCloseTo(1, 10);
  });

  it('AKs vs QQ preflop is roughly a coin flip (about 46/54)', () => {
    const eq = computeEquity([hand('As Ks'), hand('Qd Qc')], [], seededRandomInt(2), { samples: 20000 });
    expect(eq[0]!).toBeGreaterThan(0.43);
    expect(eq[0]!).toBeLessThan(0.5);
  });

  it('exact on the turn: two outs out of 44', () => {
    const eq = computeEquity([hand('Ah Ad'), hand('Kh Kd')], h('2c 7s 9h Ks'), seededRandomInt(3));
    expect(eq[0]!).toBeCloseTo(2 / 44, 12);
    expect(eq[1]!).toBeCloseTo(42 / 44, 12);
  });

  it('exact on the river (no cards to come) and chops split', () => {
    expect(computeEquity([hand('Ah Ad'), hand('Kh Kd')], h('2c 7s 9h Ks 3d'), seededRandomInt(3))).toEqual([0, 1]);
    expect(computeEquity([hand('Ah 2d'), hand('Ad 3h')], h('Kc Qs Jh Ts 9d'), seededRandomInt(3))).toEqual([0.5, 0.5]);
  });

  it('exact on the flop: sums to 1, three-way', () => {
    const eq = computeEquity([hand('Ah Ad'), hand('Kh Kd'), hand('7c 8c')], h('2c 6c 9h'), seededRandomInt(4));
    expect(eq.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 10);
    // Deterministic regardless of RNG when enumerating.
    expect(computeEquity([hand('Ah Ad'), hand('Kh Kd'), hand('7c 8c')], h('2c 6c 9h'), seededRandomInt(99))).toEqual(eq);
  });

  it('respects dead cards', () => {
    // Both remaining aces dead: AA cannot improve against the set of kings.
    const eq = computeEquity([hand('Ah Ad'), hand('Kh Kd')], h('2c 7s 9h Ks'), seededRandomInt(3), { dead: h('Ac As') });
    expect(eq[0]!).toBe(0);
  });

  it('many players preflop sums to 1', () => {
    const eq = computeEquity(
      [hand('As Ah'), hand('Kd Kc'), hand('7h 2c'), hand('Ts 9s'), hand('5d 5h')],
      [],
      seededRandomInt(5),
      { samples: 3000 },
    );
    expect(eq.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 10);
    expect(eq[0]!).toBeGreaterThan(eq[2]!);
  });
});

describe('computeEquity per variant', () => {
  const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

  it('Omaha: one suited hole card with four on the board is no flush', () => {
    const hands = [h('Ah Kc 7d 2s'), h('Qs Qd 5c 6c')];
    const board = h('Th 9h 8h 3h 4c');
    expect(computeEquity(hands, board, seededRandomInt(1), { variant: 'omaha' })).toEqual([0, 1]);
    expect(computeEquity([h('Ah Kc'), h('Qs Qd')], board, seededRandomInt(1))).toEqual([1, 0]);
  });

  it('Omaha on the flop is enumerated exactly and is fast', () => {
    const hands = [h('Ah Ad Ks Qs'), h('Jh Th 9c 8c'), h('7d 7s 2h 3h')];
    const t0 = Date.now();
    const a = computeEquity(hands, h('Js 9d 2c'), seededRandomInt(1), { variant: 'omaha' });
    const ms = Date.now() - t0;
    expect(computeEquity(hands, h('Js 9d 2c'), seededRandomInt(2), { variant: 'omaha' })).toEqual(a);
    expect(sum(a)).toBeCloseTo(1, 10);
    expect(ms).toBeLessThan(200);
  });

  it('short deck: a flush beats a full house', () => {
    const hands = [h('Ah 7h'), h('Kd Ks')];
    const board = h('Kh Qh 9h Qd 6c');
    expect(computeEquity(hands, board, seededRandomInt(1), { variant: 'shortDeck' })).toEqual([1, 0]);
    expect(computeEquity(hands, board, seededRandomInt(1))).toEqual([0, 1]);
    // Preflop the unseen cards come from the 36-card deck only.
    const pre = computeEquity(hands, [], seededRandomInt(3), { variant: 'shortDeck', samples: 4000 });
    expect(sum(pre)).toBeCloseTo(1, 10);
    expect(() => computeEquity([h('2h 7h'), h('Kd Ks')], [], seededRandomInt(1), { variant: 'shortDeck' })).toThrow();
  });

  it('Lazy Pineapple: three suited hole cards need three on the board', () => {
    const hands = [h('As Ks 8s'), h('2d 2c 7h')];
    const board = h('3s 4s 9d Td Jc');
    expect(computeEquity(hands, board, seededRandomInt(1), { variant: 'lazyPineapple' })).toEqual([0, 1]);
    expect(computeEquity(hands, board, seededRandomInt(1), { variant: 'crazyPineapple' })).toEqual([1, 0]);
  });

  it('Red River: a black river ends the board; a red one continues the chain', () => {
    const hands = [h('Ah Ad'), h('Kc Kd')];
    expect(computeEquity(hands, h('2c 7s 9h Ks 3c'), seededRandomInt(1), { variant: 'redRiver' })).toEqual([0, 1]);
    // Red river: aces still have outs on the extra cards.
    const a = computeEquity(hands, h('2c 7s 9h Ks 3d'), seededRandomInt(1), { variant: 'redRiver' });
    const b = computeEquity(hands, h('2c 7s 9h Ks 3d'), seededRandomInt(99), { variant: 'redRiver' });
    expect(a).toEqual(b); // exact enumeration of the chain
    expect(a[0]!).toBeGreaterThan(0.02);
    expect(a[0]!).toBeLessThan(0.15);
    const mc = computeEquity(hands, h('2c 7s 9h Ks 3d'), seededRandomInt(5), { variant: 'redRiver', exactLimit: 0, samples: 40000 });
    expect(Math.abs(mc[0]! - a[0]!)).toBeLessThan(0.01);
    // In Hold'em the same board is final.
    expect(computeEquity(hands, h('2c 7s 9h Ks 3d'), seededRandomInt(1))).toEqual([0, 1]);
    // Eight cards (the cap) or a black extra end it.
    expect(computeEquity(hands, h('2c 7s 9h Ks 3d 4h 4d Jh'), seededRandomInt(1), { variant: 'redRiver' })).toEqual([0, 1]);
    expect(computeEquity(hands, h('2c 7s 9h Ks 3d 4c'), seededRandomInt(1), { variant: 'redRiver' })).toEqual([0, 1]);
    // From the flop: Monte Carlo through the chain, and it sums to 1.
    const flop = computeEquity(hands, h('2c 7s 9h'), seededRandomInt(1), { variant: 'redRiver' });
    expect(sum(flop)).toBeCloseTo(1, 10);
  });

  it('stays fast enough to run inside a request', () => {
    const rnd = seededRandomInt(8);
    const timed = (f: () => number[]) => {
      const t0 = Date.now();
      const eq = f();
      expect(sum(eq)).toBeCloseTo(1, 10);
      return Date.now() - t0;
    };
    const bigO9 = Array.from({ length: 9 }, (_, i) => createDeck().slice(i * 5, i * 5 + 5));
    const omaha6 = Array.from({ length: 6 }, (_, i) => createDeck().slice(i * 4, i * 4 + 4));
    const times = [
      timed(() => computeEquity(omaha6, [], rnd, { variant: 'omaha' })),
      timed(() => computeEquity(bigO9.slice(0, 4), [], rnd, { variant: 'bigO' })),
      timed(() => computeEquity(bigO9, createDeck().slice(45, 48), rnd, { variant: 'bigO' })),
      timed(() => computeEquity([h('As Ks Qs'), h('2d 2c 7h'), h('Jd Th 9c')], [], rnd, { variant: 'lazyPineapple' })),
      timed(() => computeEquity([h('Ah Ad'), h('Kc Kd'), h('Qs Js')], h('2c 7s 9h Ks 3d'), rnd, { variant: 'redRiver' })),
    ];
    for (const ms of times) expect(ms).toBeLessThan(400);
  });
});
