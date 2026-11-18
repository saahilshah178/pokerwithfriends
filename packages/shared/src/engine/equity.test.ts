import { describe, expect, it } from 'vitest';
import type { Card } from '../cards';
import { seededRandomInt } from './deck';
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
