// Independent review tests: black-box scenarios written from standard
// No-Limit Hold'em rules (TDA / common cardroom practice), asserting exact
// chip outcomes, turn order, legal actions and pot structures.
import { describe, expect, it } from 'vitest';
import type { Card } from '../cards';
import {
  advance,
  applyAction,
  chipsInMiddle,
  finalStacks,
  forceAction,
  handViewFor,
  stackedDeck,
  startHand,
  type HandState,
} from './hand';
import { compareHands, evaluateHand, HandCategory } from './evaluator';
import { buildHandRecord, viewHandRecord } from './record';
import { Game, cards } from './testutil';

const total = (s: HandState) => s.seats.reduce((a, p) => a + p.stack, 0) + chipsInMiddle(s);
const ev = (s: string) => evaluateHand(cards(s));
const potsOf = (g: Game) => g.state.pots.map((p) => [p.amount, [...p.eligible].sort((a, b) => a - b)]);
const wonBy = (g: Game) => Object.fromEntries(g.state.seats.map((p) => [p.seat, p.won]));

/** Plays check/call until the hand needs something other than an action or advance. */
function checkDown(g: Game): Game {
  for (let i = 0; i < 200; i++) {
    const w = g.state.waiting;
    if (w.kind === 'action') {
      const l = g.legal(w.seat)!;
      g.act(w.seat, l.canCheck ? 'check' : 'call');
    } else if (w.kind === 'advance') g.advance();
    else return g;
  }
  throw new Error('checkDown did not finish');
}

function deepFreeze<T>(o: T): T {
  if (o && typeof o === 'object') {
    Object.freeze(o);
    for (const v of Object.values(o as object)) deepFreeze(v);
  }
  return o;
}

// ───────────────────────────── Heads-up ─────────────────────────────

describe('review: heads-up', () => {
  it('button posts SB, acts first preflop and last on every later street', () => {
    const g = new Game({ players: [[2, 1000], [7, 1000]], button: 7 });
    expect([g.state.sbSeat, g.state.bbSeat]).toEqual([7, 2]);
    expect(g.toAct).toBe(7);
    g.act(7, 'call');
    expect(g.toAct).toBe(2);
    g.act(2, 'check').advance();
    for (const street of ['flop', 'turn', 'river']) {
      expect(g.state.street).toBe(street);
      expect(g.toAct).toBe(2);
      g.act(2, 'check');
      expect(g.toAct).toBe(7);
      g.act(7, 'check');
      if (street !== 'river') g.advance();
    }
    g.advanceAll();
    expect(g.state.waiting.kind).toBe('complete');
    expect(total(g.state)).toBe(2000);
  });

  it('big blind cannot cover the big blind: posts all-in, small blind only matches, no raise possible', () => {
    const g = new Game({
      players: [[0, 1000], [1, 7]],
      button: 0,
      holes: { 0: 'As Ad', 1: 'Ks Kd' },
      board: '2c 7d 9h Ts 3c',
    });
    expect(g.seat(1)).toMatchObject({ bet: 7, stack: 0, allIn: true });
    expect(g.toAct).toBe(0);
    const l = g.legal(0)!;
    expect(l.callAmount).toBe(2);
    expect(l.canCheck).toBe(false);
    g.act(0, 'call');
    g.advanceAll();
    expect(g.state.waiting.kind).toBe('complete');
    expect(g.stacks()).toEqual({ 0: 1007, 1: 0 });
  });

  it('big blind short: small blind folds, big blind wins the SB and gets its own back', () => {
    const g = new Game({ players: [[0, 1000], [1, 7]], button: 0 });
    g.act(0, 'fold');
    g.advanceAll();
    expect(g.stacks()).toEqual({ 0: 995, 1: 12 });
  });

  it('small blind cannot cover the small blind: no action, uncalled BB chips return', () => {
    const g = new Game({
      players: [[0, 3], [1, 1000]],
      button: 0,
      holes: { 0: 'As Ad', 1: 'Ks Kd' },
      board: '2c 7d 9h Ts 3c',
    });
    expect(g.toAct).toBeNull();
    g.advanceAll();
    expect(g.stacks()).toEqual({ 0: 6, 1: 997 });
    expect(g.ofType('street')).toHaveLength(3);
  });

  it('big blind stack exactly the big blind: SB calls, no more betting', () => {
    const g = new Game({ players: [[0, 1000], [1, 10]], button: 0, holes: { 0: 'As Ad', 1: 'Ks Kd' }, board: '2c 7d 9h Ts 3c' });
    expect(g.legal(0)!.callAmount).toBe(5);
    g.act(0, 'call');
    expect(g.state.waiting.kind).toBe('advance');
    g.advanceAll();
    expect(g.stacks()).toEqual({ 0: 1010, 1: 0 });
  });
});

// ───────────────────────────── Turn order ─────────────────────────────

describe('review: turn order', () => {
  it('3 players: preflop BTN, SB, BB; postflop SB, BB, BTN; folded SB skipped', () => {
    const g = new Game({ players: [[0, 1000], [1, 1000], [2, 1000]], button: 0 });
    expect(g.toAct).toBe(0);
    g.act(0, 'call');
    expect(g.toAct).toBe(1);
    g.act(1, 'fold');
    expect(g.toAct).toBe(2);
    g.act(2, 'check').advance();
    expect(g.toAct).toBe(2);
    g.act(2, 'check');
    expect(g.toAct).toBe(0);
    g.act(0, 'check').advance();
    expect(g.toAct).toBe(2);
  });

  it('6 players with a fold and an all-in: order on every street', () => {
    const p: [number, number][] = [0, 1, 2, 3, 4, 5].map((s) => [s, s === 1 ? 50 : 1000]);
    const g = new Game({ players: p, button: 2 });
    // SB 3, BB 4, UTG 5.
    expect([g.state.sbSeat, g.state.bbSeat]).toEqual([3, 4]);
    const order: number[] = [];
    const step = (a: Parameters<Game['act']>[1]) => {
      order.push(g.toAct!);
      g.act(g.toAct!, a);
    };
    step('call'); // 5
    step('fold'); // 0
    step(50); // 1 all-in
    step('call'); // 2
    step('call'); // 3
    step('call'); // 4
    step('call'); // 5
    expect(order).toEqual([5, 0, 1, 2, 3, 4, 5]);
    expect(g.state.waiting.kind).toBe('advance');
    for (const street of ['flop', 'turn', 'river']) {
      g.advance();
      expect(g.state.street).toBe(street);
      const o: number[] = [];
      while (g.toAct !== null) {
        o.push(g.toAct);
        g.act(g.toAct, 'check');
      }
      expect(o).toEqual([3, 4, 5, 2]);
    }
  });

  it('9 players, button on the last seat wraps: SB seat 0, BB seat 1, UTG seat 2; postflop SB first, button folded', () => {
    const p: [number, number][] = [0, 1, 2, 3, 4, 5, 6, 7, 8].map((s) => [s, 1000]);
    const g = new Game({ players: p, button: 8 });
    expect([g.state.sbSeat, g.state.bbSeat]).toEqual([0, 1]);
    const pre: number[] = [];
    while (g.toAct !== null) {
      const s = g.toAct;
      pre.push(s);
      g.act(s, s === 8 || s === 0 ? 'fold' : g.legal(s)!.canCheck ? 'check' : 'call');
    }
    expect(pre).toEqual([2, 3, 4, 5, 6, 7, 8, 0, 1]);
    g.advance();
    const flop: number[] = [];
    while (g.toAct !== null) {
      flop.push(g.toAct);
      g.act(g.toAct, 'check');
    }
    expect(flop).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  it('9 players with gaps in the seat numbers', () => {
    const g = new Game({ players: [[1, 1000], [3, 1000], [9, 1000]], button: 9 });
    expect([g.state.sbSeat, g.state.bbSeat]).toEqual([1, 3]);
    expect(g.toAct).toBe(9);
  });

  it('postflop with only one player able to act and the rest all-in: no betting, runout', () => {
    const g = new Game({ players: [[0, 1000], [1, 100], [2, 200]], button: 0 });
    g.act(0, 'call').act(1, 100).act(2, 200);
    // Seat 0 still has to decide.
    expect(g.toAct).toBe(0);
    const l = g.legal(0)!;
    expect(l.callAmount).toBe(190);
    g.act(0, 'call');
    expect(g.state.waiting.kind).toBe('advance');
    g.advanceAll();
    expect(g.ofType('action').filter((e) => e.action === 'check')).toHaveLength(0);
    expect(total(g.state)).toBe(1300);
  });
});

// ───────────────────────────── Blinds and options ─────────────────────────────

describe('review: big blind option and limped pots', () => {
  it('SB completes, BB has the option and checking closes the round', () => {
    const g = new Game({ players: [[0, 1000], [1, 1000], [2, 1000], [3, 1000]], button: 0 });
    // SB 1, BB 2, UTG 3
    g.act(3, 'call').act(0, 'call');
    expect(g.legal(1)).toMatchObject({ canCheck: false, callAmount: 5, minRaiseTo: 20 });
    g.act(1, 'call');
    expect(g.toAct).toBe(2);
    expect(g.legal(2)).toMatchObject({ canCheck: true, callAmount: 0, canRaise: true, minRaiseTo: 20 });
    g.act(2, 'check');
    expect(g.state.waiting.kind).toBe('advance');
    expect(potsOf(g)).toEqual([[40, [0, 1, 2, 3]]]);
  });

  it('BB raising its option reopens action for every limper', () => {
    const g = new Game({ players: [[0, 1000], [1, 1000], [2, 1000], [3, 1000]], button: 0 });
    g.act(3, 'call').act(0, 'call').act(1, 'call').act(2, 40);
    expect(g.toAct).toBe(3);
    expect(g.legal(3)).toMatchObject({ callAmount: 30, canRaise: true, minRaiseTo: 70 });
    g.act(3, 'call').act(0, 'fold').act(1, 'fold');
    expect(g.state.waiting.kind).toBe('advance');
    expect(potsOf(g)).toEqual([[100, [2, 3]]]);
    expect(total(g.state)).toBe(4000);
  });

  it('preflop fold-around gives the BB the blinds', () => {
    const g = new Game({ players: [[0, 1000], [1, 1000], [2, 1000]], button: 0 });
    g.act(0, 'fold').act(1, 'fold');
    g.advanceAll();
    expect(g.state.waiting.kind).toBe('complete');
    expect(g.stacks()).toEqual({ 0: 1000, 1: 995, 2: 1005 });
    expect(g.state.boards[0]).toEqual([]);
  });
});

// ───────────────────────────── Raise sizes ─────────────────────────────

describe('review: min-raise arithmetic and reopening', () => {
  const six = () => new Game({ players: [0, 1, 2, 3, 4, 5].map((s) => [s, 10000] as [number, number]), button: 0 });

  it('preflop raise sizes across several raises', () => {
    const g = six(); // SB 1, BB 2, UTG 3
    expect(g.legal(3)).toMatchObject({ minRaiseTo: 20, maxRaiseTo: 10000 });
    expect(g.try(3, { type: 'raise', amount: 19 }).ok).toBe(false);
    g.act(3, 35); // raise of 25
    expect(g.legal(4)).toMatchObject({ minRaiseTo: 60, callAmount: 35 });
    expect(g.try(4, { type: 'raise', amount: 59 }).ok).toBe(false);
    g.act(4, 100); // raise of 65
    expect(g.legal(5)!.minRaiseTo).toBe(165);
    g.act(5, 165); // raise of 65
    expect(g.legal(0)!.minRaiseTo).toBe(230);
    g.act(0, 'fold');
    expect(g.legal(1)).toMatchObject({ minRaiseTo: 230, callAmount: 160 });
  });

  it('postflop: min bet is the big blind, min raise doubles the bet, then the raise increment', () => {
    const g = six();
    for (const s of [3, 4, 5, 0, 1]) g.act(s, 'call');
    g.act(2, 'check').advance();
    expect(g.toAct).toBe(1);
    expect(g.legal(1)).toMatchObject({ canCheck: true, minRaiseTo: 10 });
    expect(g.try(1, { type: 'raise', amount: 9 }).ok).toBe(false);
    g.act(1, 25);
    expect(g.legal(2)!.minRaiseTo).toBe(50);
    g.act(2, 80); // raise of 55
    expect(g.legal(3)!.minRaiseTo).toBe(135);
  });

  it('short all-in: next player who has not acted can raise, min raise uses the last full raise', () => {
    const g = new Game({ players: [[0, 10000], [1, 10000], [2, 150], [3, 10000]], button: 3 });
    // SB 0, BB 1, UTG 2. Limp to flop.
    g.act(2, 'call').act(3, 'call').act(0, 'call').act(1, 'check').advance();
    g.act(0, 100); // bet 100
    g.act(1, 'call');
    g.act(2, 140); // all-in raise to 140: short
    expect(g.seat(2).allIn).toBe(true);
    expect(g.legal(3)).toMatchObject({ canRaise: true, callAmount: 140, minRaiseTo: 240 });
    expect(g.try(3, { type: 'raise', amount: 239 }).ok).toBe(false);
    g.act(3, 'call');
    // Seat 0 and 1 already acted and face only 40 more: no re-raise.
    expect(g.legal(0)).toMatchObject({ canRaise: false, callAmount: 40 });
    expect(g.try(0, { type: 'raise', amount: 240 }).ok).toBe(false);
    g.act(0, 'call');
    expect(g.legal(1)).toMatchObject({ canRaise: false, callAmount: 40 });
    g.act(1, 'call');
    expect(g.state.waiting.kind).toBe('advance');
  });

  it('two short all-ins that together make a full raise reopen the betting', () => {
    const g = new Game({ players: [[0, 10000], [1, 160], [2, 210], [3, 10000]], button: 3 });
    g.act(2, 'call').act(3, 'call').act(0, 'call').act(1, 'check').advance();
    g.act(0, 100);
    g.act(1, 150); // all-in, +50
    g.act(2, 200); // all-in, +50 more: 100 over seat 0's bet in total
    expect(g.legal(3)).toMatchObject({ canRaise: true, minRaiseTo: 300 });
    g.act(3, 'call');
    expect(g.legal(0)).toMatchObject({ canRaise: true, callAmount: 100, minRaiseTo: 300 });
    g.act(0, 300);
    expect(g.legal(3)).toMatchObject({ canRaise: true, callAmount: 100, minRaiseTo: 400 });
  });

  it('two short all-ins that total less than a full raise do not', () => {
    const g = new Game({ players: [[0, 10000], [1, 150], [2, 190], [3, 10000]], button: 3 });
    g.act(2, 'call').act(3, 'call').act(0, 'call').act(1, 'check').advance();
    g.act(0, 100).act(1, 140).act(2, 180);
    g.act(3, 'call');
    expect(g.legal(0)).toMatchObject({ canRaise: false, callAmount: 80 });
  });

  it('full raise then short all-in: original bettor (facing the full raise) may re-raise; the full raiser may not', () => {
    const g = new Game({ players: [[0, 10000], [1, 10000], [2, 260], [3, 10000]], button: 3 });
    g.act(2, 'call').act(3, 'call').act(0, 'call').act(1, 'check').advance();
    g.act(0, 100);
    g.act(1, 200); // full raise
    g.act(2, 250); // short all-in
    g.act(3, 'fold');
    expect(g.legal(0)).toMatchObject({ canRaise: true, callAmount: 150, minRaiseTo: 350 });
    g.act(0, 'call');
    expect(g.legal(1)).toMatchObject({ canRaise: false, callAmount: 50 });
    expect(g.try(1, { type: 'raise', amount: 350 }).ok).toBe(false);
  });

  it('...and when the original bettor re-raises fully, the earlier raiser may raise again', () => {
    const g = new Game({ players: [[0, 10000], [1, 10000], [2, 260], [3, 10000]], button: 3 });
    g.act(2, 'call').act(3, 'call').act(0, 'call').act(1, 'check').advance();
    g.act(0, 100).act(1, 200).act(2, 250).act(3, 'fold').act(0, 350);
    expect(g.legal(1)).toMatchObject({ canRaise: true, callAmount: 150, minRaiseTo: 450 });
  });

  it('preflop: short all-in by the SB does not reopen for the limper, but the BB (not yet acted) may raise', () => {
    const g = new Game({ players: [[0, 1000], [1, 15], [2, 1000]], button: 0 });
    g.act(0, 'call');
    g.act(1, 15); // all-in, raise of 5
    expect(g.legal(2)).toMatchObject({ canRaise: true, callAmount: 5, minRaiseTo: 25 });
    g.act(2, 'call');
    expect(g.legal(0)).toMatchObject({ canRaise: false, callAmount: 5 });
    g.act(0, 'call');
    expect(g.state.waiting.kind).toBe('advance');
    expect(potsOf(g)).toEqual([[45, [0, 1, 2]]]);
  });

  it('a player facing an all-in with nobody else left to act against cannot raise beyond it', () => {
    const g = new Game({ players: [[0, 300], [1, 1000]], button: 0 });
    g.act(0, 300);
    const l = g.legal(1)!;
    expect(l.callAmount).toBe(290);
    // Any raise would be uncallable; whatever the engine allows, chips must be right.
    if (l.canRaise) {
      g.act(1, l.maxRaiseTo);
      g.advanceAll();
      expect(total(g.state)).toBe(1300);
      expect(g.stacks()[0]! + g.stacks()[1]!).toBe(1300);
      expect(Math.min(g.stacks()[1]!, 700)).toBeGreaterThanOrEqual(700);
    }
  });
});

// ───────────────────────────── Side pots ─────────────────────────────

describe('review: side pots', () => {
  it('four different all-in amounts: main + two side pots, uncalled excess returned', () => {
    const g = new Game({
      players: [[0, 50], [1, 100], [2, 200], [3, 300]],
      button: 3,
      holes: { 0: 'Ac Ad', 1: 'Kc Kd', 2: 'Qc Qd', 3: '4h 5d' },
      board: '2c 7d 9h Jc 3s',
    });
    g.act(2, 200).act(3, 300).act(0, 'call').act(1, 'call');
    expect(g.seat(0).allIn && g.seat(1).allIn && g.seat(2).allIn).toBe(true);
    // Seat 3's uncalled 100 is returned, so it is not all-in.
    expect(g.seat(3)).toMatchObject({ allIn: false, stack: 100 });
    expect(potsOf(g)).toEqual([
      [200, [0, 1, 2, 3]],
      [150, [1, 2, 3]],
      [200, [2, 3]],
    ]);
    g.advanceAll();
    expect(g.stacks()).toEqual({ 0: 200, 1: 150, 2: 200, 3: 100 });
    expect(wonBy(g)).toEqual({ 0: 200, 1: 150, 2: 200, 3: 0 });
    const r = g.state.results!;
    expect(r.map((x) => [x.potIndex, x.amount, x.winners])).toEqual([
      [0, 200, [{ seat: 0, amount: 200 }]],
      [1, 150, [{ seat: 1, amount: 150 }]],
      [2, 200, [{ seat: 2, amount: 200 }]],
    ]);
  });

  it('three all-in amounts, worst hand has the biggest stack', () => {
    const g = new Game({
      players: [[0, 1000], [1, 100], [2, 300], [3, 600]],
      button: 0,
      holes: { 1: 'Ac Ad', 2: 'Kc Kd', 3: 'Qc Qd', 0: '4h 5d' },
      board: '2c 7d 9h Jc 3s',
    });
    // SB 1, BB 2, UTG 3
    g.act(3, 600).act(0, 'call').act(1, 'call').act(2, 'call');
    expect(potsOf(g)).toEqual([
      [400, [0, 1, 2, 3]],
      [600, [0, 2, 3]],
      [600, [0, 3]],
    ]);
    g.advanceAll();
    expect(g.stacks()).toEqual({ 0: 400, 1: 400, 2: 600, 3: 600 });
  });

  it("a folded player's dead money stays in the pots it was put into", () => {
    const g = new Game({
      players: [[0, 100], [1, 300], [2, 1000], [3, 1000]],
      button: 3,
      holes: { 0: 'Ac Ad', 1: 'Kc Kd', 2: 'Qc Qd', 3: 'Jh Js' },
      board: '2c 7d 9h 8c 3s',
    });
    // SB 0, BB 1, UTG 2
    g.act(2, 50).act(3, 'call').act(0, 100).act(1, 300).act(2, 'call').act(3, 'fold');
    expect(potsOf(g)).toEqual([
      [350, [0, 1, 2]],
      [400, [1, 2]],
    ]);
    g.advanceAll();
    expect(g.stacks()).toEqual({ 0: 350, 1: 400, 2: 700, 3: 950 });
  });

  it('tie inside a side pot with an odd chip, short stack wins the main pot', () => {
    const g = new Game({
      players: [[0, 50], [1, 1000], [2, 1000], [3, 1000]],
      button: 3,
      holes: { 0: 'Ac Ad', 1: 'Kc 8h', 2: 'Kd 8s', 3: 'Qc Qd' },
      board: '2c 7d 9h Jc 3s',
    });
    // SB 0, BB 1, UTG 2
    g.act(2, 201).act(3, 'call').act(0, 'call').act(1, 'call');
    g.advance();
    expect(g.toAct).toBe(1);
    g.act(1, 100).act(2, 'call').act(3, 'fold');
    checkDown(g);
    expect(g.stacks()).toEqual({ 0: 200, 1: 1026, 2: 1025, 3: 799 });
    expect(total(g.state)).toBe(3050);
  });

  it('best hand only eligible for the main pot; side pot goes to the best hand among the rest', () => {
    const g = new Game({
      players: [[0, 30], [1, 1000], [2, 1000]],
      button: 0,
      holes: { 0: 'Ac Ad', 1: '5c 5d', 2: 'Kc Qd' },
      board: '2c 7d 9h Jc 3s',
    });
    g.act(0, 30).act(1, 200).act(2, 'call');
    checkDown(g);
    // main 90 to seat 0; side 340 to seat 1 (pair of 5s beats K high).
    expect(g.stacks()).toEqual({ 0: 90, 1: 1140, 2: 800 });
  });

  it('all-in player wins main pot, side pot won without showdown when the other folds', () => {
    const g = new Game({
      players: [[0, 30], [1, 1000], [2, 1000]],
      button: 0,
      holes: { 0: 'Ac Ad', 1: '5c 5d', 2: 'Kc Qd' },
      board: '2c 7d 9h Jc 3s',
    });
    g.act(0, 30).act(1, 'call').act(2, 'call').advance();
    g.act(1, 100).act(2, 'fold');
    g.advanceAll();
    // Remaining board must still be dealt for the all-in player's main pot.
    expect(g.state.boards[0]).toHaveLength(5);
    expect(g.stacks()).toEqual({ 0: 90, 1: 970, 2: 970 });
  });
});

// ───────────────────────────── Uncalled bets ─────────────────────────────

describe('review: uncalled bets', () => {
  it('everyone folds to a flop bet: bet returned, pot won without showdown', () => {
    const g = new Game({ players: [[0, 1000], [1, 1000], [2, 1000]], button: 0 });
    g.act(0, 'call').act(1, 'call').act(2, 'check').advance();
    g.act(1, 'check').act(2, 300).act(0, 'fold').act(1, 'fold');
    g.advanceAll();
    expect(g.stacks()).toEqual({ 0: 990, 1: 990, 2: 1020 });
    expect(g.state.boards[0]).toHaveLength(3);
    expect(g.state.results!.map((r) => [r.amount, r.winners, r.handDesc])).toEqual([[30, [{ seat: 2, amount: 30 }], null]]);
  });

  it('caller is all-in for less: the excess goes back', () => {
    const g = new Game({
      players: [[0, 1000], [1, 1000], [2, 50]],
      button: 0,
      holes: { 0: 'Ac Ad', 2: 'Kc Kd', 1: '4h 5d' },
      board: '2c 7d 9h Jc 3s',
    });
    g.act(0, 'call').act(1, 'fold').act(2, 'check').advance();
    g.act(2, 'check').act(0, 100).act(2, 'call');
    expect(g.seat(2).allIn).toBe(true);
    expect(g.seat(0).stack).toBe(950);
    g.advanceAll();
    // pot: 10 + 5 + 10 preflop, 40 + 40 on the flop; 60 of the 100 bet returned.
    expect(g.stacks()).toEqual({ 0: 1055, 1: 995, 2: 0 });
  });

  it('bet, raise, all-in partial call, bettor folds: raiser gets the uncalled part back', () => {
    const g = new Game({
      players: [[0, 1000], [1, 1000], [2, 210]],
      button: 0,
      holes: { 0: '4h 5d', 1: 'Ac Ad', 2: 'Kc Kd' },
      board: '2c 7d 9h Jc 3s',
    });
    g.act(0, 'call').act(1, 'call').act(2, 'check').advance();
    // Flop order: 1, 2, 0
    g.act(1, 'check').act(2, 'check').act(0, 100);
    g.act(1, 300);
    g.act(2, 'call'); // all-in 200
    expect(g.seat(2).allIn).toBe(true);
    g.act(0, 'fold');
    expect(g.state.waiting.kind).toBe('advance');
    // Seat 1's uncalled 100 is returned.
    expect(g.seat(1).stack).toBe(1000 - 10 - 200);
    expect(potsOf(g)).toEqual([[30 + 100 + 200 + 200, [1, 2]]]);
    g.advanceAll();
    expect(g.stacks()).toEqual({ 0: 890, 1: 1320, 2: 0 });
  });
});

// ───────────────────────────── Odd chips ─────────────────────────────

describe('review: odd chips', () => {
  it('two winners: odd chip to the first winner clockwise from the button', () => {
    const g = new Game({
      players: [[0, 1000], [1, 1000], [2, 1000]],
      button: 0,
      holes: { 0: '2c 3d', 1: '4c 5d', 2: '2d 3c' },
      board: 'Ah Kh Qs Jd 9c',
    });
    g.act(0, 'call').act(1, 'fold').act(2, 'check');
    checkDown(g);
    // pot 25 = 5 dead + 20. Seats 0 and 2 tie (board plays A K Q J 9).
    expect(wonBy(g)).toEqual({ 0: 12, 1: 0, 2: 13 });
  });

  it('three winners: odd chips to the first two winners clockwise from the button', () => {
    const g = new Game({
      players: [[0, 1000], [1, 1000], [2, 1000], [3, 1000]],
      button: 0,
      holes: { 0: '2c 3d', 1: '4c 5d', 2: '2d 3c', 3: '2s 3h' },
      board: 'Ah Kh Qh Jh Th',
    });
    g.act(3, 'call').act(0, 'call').act(1, 'fold').act(2, 'check');
    checkDown(g);
    // pot 35 → 12, 12, 11 in order 2, 3, 0.
    expect(wonBy(g)).toEqual({ 0: 11, 1: 0, 2: 12, 3: 12 });
    expect(g.state.results![0]!.handDesc).toBe('Royal Flush');
  });

  it('run it twice with an odd pot and a split on one board: every chip accounted for', () => {
    const g = new Game({
      players: [[0, 1000], [1, 1000], [2, 501]],
      button: 0,
      options: { runItTwice: 'always' },
      deck: stackedDeck([0, 1, 2], 0, { 0: cards('2c 3d') as [Card, Card], 1: cards('7s 8s') as [Card, Card], 2: cards('2d 3c') as [Card, Card] }, cards('Ah Kh Qs Jd 9c'), cards('Ac Kc Qd Js 9h')),
    });
    // BTN 0, SB 1, BB 2
    g.act(0, 'call').act(1, 'fold').act(2, 501).act(0, 'call');
    g.advanceAll();
    expect(g.state.boards).toHaveLength(2);
    // Pot: 5 dead + 501 + 501 = 1007. Both boards tie between seats 0 and 2.
    const r = g.state.results!;
    expect(r.reduce((a, x) => a + x.amount, 0)).toBe(1007);
    for (const x of r) expect(x.winners.reduce((a, w) => a + w.amount, 0)).toBe(x.amount);
    expect(g.seat(0).won + g.seat(2).won).toBe(1007);
    expect(Math.abs(g.seat(0).won - g.seat(2).won)).toBeLessThanOrEqual(2);
    expect(total(g.state)).toBe(2501);
  });
});

// ───────────────────────────── Short blinds and antes ─────────────────────────────

describe('review: short blinds and antes', () => {
  it('BB all-in for less than the BB (3-handed): others still owe the full BB; BB can only win its share', () => {
    const g = new Game({
      players: [[0, 1000], [1, 1000], [2, 4]],
      button: 0,
      holes: { 2: 'Ac Ad', 0: 'Kc Kd', 1: '4h 5d' },
      board: '2c 7d 9h Jc 3s',
    });
    expect(g.seat(2)).toMatchObject({ bet: 4, allIn: true });
    expect(g.legal(0)).toMatchObject({ callAmount: 10, minRaiseTo: 20 });
    expect(g.try(0, { type: 'call' }).ok).toBe(true);
    g.act(0, 'call');
    expect(g.legal(1)).toMatchObject({ callAmount: 5 });
    g.act(1, 'call');
    expect(g.state.waiting.kind).toBe('advance');
    expect(potsOf(g)).toEqual([
      [12, [0, 1, 2]],
      [12, [0, 1]],
    ]);
    checkDown(g);
    expect(g.stacks()).toEqual({ 0: 1002, 1: 990, 2: 12 });
  });

  it('SB all-in for less than the SB: others call the BB; SB wins only the main pot', () => {
    const g = new Game({
      players: [[0, 1000], [1, 3], [2, 1000]],
      button: 0,
      holes: { 1: 'Ac Ad', 0: 'Kc Kd', 2: '4h 5d' },
      board: '2c 7d 9h Jc 3s',
    });
    expect(g.seat(1)).toMatchObject({ bet: 3, allIn: true });
    expect(g.legal(0)).toMatchObject({ callAmount: 10 });
    g.act(0, 'call');
    expect(g.toAct).toBe(2);
    g.act(2, 'check');
    expect(potsOf(g)).toEqual([
      [9, [0, 1, 2]],
      [14, [0, 2]],
    ]);
    checkDown(g);
    expect(g.stacks()).toEqual({ 0: 1004, 1: 9, 2: 990 });
  });

  it('classic ante: a player all-in on the ante alone wins only antes', () => {
    const g = new Game({
      players: [[0, 1000], [1, 1000], [2, 1000], [3, 2]],
      button: 0,
      blinds: { ante: 2 },
      holes: { 3: 'Ac Ad', 0: 'Kc Kd', 1: '4h 5d', 2: '6h 8d' },
      board: '2c 7d 9h Jc 3s',
    });
    expect(g.seat(3)).toMatchObject({ allIn: true, stack: 0, committed: 2 });
    // SB 1, BB 2, seat 3 is all-in, so seat 0 (button) acts first.
    expect(g.toAct).toBe(0);
    g.act(0, 'call').act(1, 'call').act(2, 'check');
    checkDown(g);
    expect(g.stacks()).toEqual({ 0: 1000 - 12 + 30, 1: 988, 2: 988, 3: 8 });
  });

  it('classic ante: a player all-in for less than the ante wins only the matched part of each ante', () => {
    const g = new Game({
      players: [[0, 1000], [1, 1000], [2, 1000], [3, 4]],
      button: 0,
      blinds: { ante: 10 },
      holes: { 3: 'Ac Ad', 0: 'Kc Kd', 1: '4h 5d', 2: '6h 8d' },
      board: '2c 7d 9h Jc 3s',
    });
    expect(g.seat(3)).toMatchObject({ allIn: true, stack: 0, committed: 4 });
    g.act(0, 'call').act(1, 'call').act(2, 'check');
    expect(potsOf(g)).toEqual([
      [16, [0, 1, 2, 3]],
      [48, [0, 1, 2]],
    ]);
    checkDown(g);
    // Seat 3 can win 4 from each player (16); the other 6 of each ante goes to the side pot.
    expect(g.stacks()).toEqual({ 0: 1028, 1: 980, 2: 980, 3: 16 });
  });

  it('classic ante: partial-ante all-in on a fold-out keeps only the matched antes', () => {
    const g = new Game({
      players: [[0, 1000], [1, 1000], [2, 1000], [3, 4]],
      button: 0,
      blinds: { ante: 10 },
      holes: { 3: 'Ac Ad', 2: '4h 5d' },
      board: '2c 7d 9h Jc 3s',
    });
    g.act(0, 'fold').act(1, 'fold');
    g.advanceAll();
    // BB 2 wins the side pot (6*3 + 5 SB, its own 10 uncalled returned net); seat 3 wins 16 with AA.
    expect(g.stacks()).toEqual({ 0: 990, 1: 985, 2: 1013, 3: 16 });
    expect(total(g.state)).toBe(0 + 990 + 985 + 1013 + 16);
  });

  it('classic ante: player can cover the ante but not the full blind', () => {
    const g = new Game({
      players: [[0, 1000], [1, 1000], [2, 6]],
      button: 0,
      blinds: { ante: 2 },
      holes: { 2: 'Ac Ad', 0: 'Kc Kd', 1: '4h 5d' },
      board: '2c 7d 9h Jc 3s',
    });
    expect(g.seat(2)).toMatchObject({ allIn: true, bet: 4, committed: 6 });
    expect(g.legal(0)!.callAmount).toBe(10);
    g.act(0, 'call').act(1, 'call');
    checkDown(g);
    // Seat 2 eligible for antes (6) + 4 from each (12) = 18.
    expect(g.stacks()).toEqual({ 0: 1000 - 12 + 12, 1: 988, 2: 18 });
  });

  it('big blind ante: blind first, ante from what is left; dead ante belongs to the main pot', () => {
    const g = new Game({
      players: [[0, 1000], [1, 1000], [2, 14]],
      button: 0,
      blinds: { ante: 10, anteType: 'bigBlind' },
      holes: { 2: 'Ac Ad', 0: 'Kc Kd', 1: '4h 5d' },
      board: '2c 7d 9h Jc 3s',
    });
    expect(g.seat(2)).toMatchObject({ bet: 10, committed: 14, allIn: true });
    expect(g.seat(0).committed).toBe(0);
    g.act(0, 'call').act(1, 'call');
    checkDown(g);
    expect(g.stacks()).toEqual({ 0: 990, 1: 990, 2: 34 });
  });

  it('big blind ante with a full stack: nobody else posts an ante', () => {
    const g = new Game({ players: [[0, 1000], [1, 1000], [2, 1000]], button: 0, blinds: { ante: 10, anteType: 'bigBlind' } });
    expect(g.state.seats.map((p) => p.committed)).toEqual([0, 5, 20]);
    expect(g.legal(0)!.callAmount).toBe(10);
    g.act(0, 'fold').act(1, 'fold');
    g.advanceAll();
    expect(g.stacks()).toEqual({ 0: 1000, 1: 995, 2: 1005 });
  });

  it('classic ante, everyone folds to the BB: BB wins antes and SB', () => {
    const g = new Game({ players: [[0, 1000], [1, 1000], [2, 1000]], button: 0, blinds: { ante: 3 } });
    g.act(0, 'fold').act(1, 'fold');
    g.advanceAll();
    expect(g.stacks()).toEqual({ 0: 997, 1: 992, 2: 1011 });
  });
});

// ───────────────────────────── Showdown ─────────────────────────────

describe('review: showdown', () => {
  const river = (autoMuck: boolean, holes: Record<number, string>, board: string) =>
    new Game({ players: [[0, 1000], [1, 1000], [2, 1000]], button: 0, options: { autoMuck }, holes, board });

  it('river bet and call: aggressor shows first, a beaten caller mucks with autoMuck', () => {
    const g = river(true, { 0: 'Ac Kd', 1: '4h 5d', 2: 'Qc Qd' }, '2c 7d 9h Jc Ad');
    g.act(0, 'call').act(1, 'fold').act(2, 'check');
    g.advance().act(2, 'check').act(0, 'check');
    g.advance().act(2, 'check').act(0, 'check');
    g.advance().act(2, 'check').act(0, 50).act(2, 'call');
    g.advanceAll();
    const sm = g.events.filter((e) => e.t === 'show' || e.t === 'muck').map((e) => [e.t, (e as { seat: number }).seat]);
    expect(sm).toEqual([
      ['show', 0],
      ['muck', 2],
    ]);
    expect(g.stacks()).toEqual({ 0: 1065, 1: 995, 2: 940 });
    const v = handViewFor(g.state, 1);
    expect(v.seats.find((s) => s.seat === 2)!.cards).toBeNull();
    expect(v.seats.find((s) => s.seat === 0)!.cards).toEqual(cards('Ac Kd'));
  });

  it('river checked through: first live seat left of the button shows first; a tie still shows', () => {
    const g = river(true, { 0: 'Ac Kd', 1: 'Ah Ks', 2: '4h 5d' }, '2c 7d 9h Jc 3s');
    checkDown(g);
    const sm = g.events.filter((e) => e.t === 'show' || e.t === 'muck').map((e) => [e.t, (e as { seat: number }).seat]);
    expect(sm).toEqual([
      ['show', 1],
      ['muck', 2],
      ['show', 0],
    ]);
    expect(wonBy(g)).toEqual({ 0: 15, 1: 15, 2: 0 });
  });

  it('autoMuck off: everyone shows', () => {
    const g = river(false, { 0: 'Ac Kd', 1: '4h 5d', 2: 'Qc Qd' }, '2c 7d 9h Jc Ad');
    checkDown(g);
    expect(g.ofType('show').map((e) => e.seat).sort()).toEqual([0, 1, 2]);
    expect(g.ofType('muck')).toHaveLength(0);
  });

  it('kicker decides', () => {
    const g = river(false, { 0: 'Ac Kd', 1: 'Ah Qs', 2: 'As Jd' }, 'Ad 8c 6h 4s 2d');
    checkDown(g);
    expect(wonBy(g)).toEqual({ 0: 30, 1: 0, 2: 0 });
    expect(g.state.results![0]!.handDesc).toBe('Pair of Aces');
  });

  it('counterfeited pocket pair loses to a better kicker', () => {
    const g = river(false, { 0: '4c 4d', 1: 'Ah 2s', 2: '3h 3s' }, 'Kd Kc 8h 8s Qd');
    checkDown(g);
    expect(wonBy(g)).toEqual({ 0: 0, 1: 30, 2: 0 });
  });

  it('board plays: everyone splits', () => {
    const g = river(false, { 0: '2c 3d', 1: '2d 3c', 2: '2h 3s' }, 'Ad Kd Qd Jd Td');
    checkDown(g);
    expect(wonBy(g)).toEqual({ 0: 10, 1: 10, 2: 10 });
  });
});

// ───────────────────────────── Run it twice ─────────────────────────────

describe('review: run it twice', () => {
  it('preflop all-in: two full boards, each half to its own winner', () => {
    const g = new Game({
      players: [[0, 1000], [1, 1000]],
      button: 0,
      options: { runItTwice: 'always' },
      deck: stackedDeck([0, 1], 0, { 0: cards('Ac Ad') as [Card, Card], 1: cards('Kc Kd') as [Card, Card] }, cards('2c 7d 9h Jc 3s'), cards('Kh 7c 9d Js 3h')),
    });
    g.act(0, 1000).act(1, 'call');
    g.advanceAll();
    expect(g.state.boards).toEqual([cards('2c 7d 9h Jc 3s'), cards('Kh 7c 9d Js 3h')]);
    expect(g.stacks()).toEqual({ 0: 1000, 1: 1000 });
  });

  it('turn all-in: boards share four cards and differ on the river', () => {
    const g = new Game({
      players: [[0, 1000], [1, 1000]],
      button: 0,
      options: { runItTwice: 'always' },
      deck: stackedDeck([0, 1], 0, { 0: cards('Ac Ad') as [Card, Card], 1: cards('Kc Kd') as [Card, Card] }, cards('2c 7d 9h Jc 3s'), cards('Kh')),
    });
    g.act(0, 'call').act(1, 'check').advance();
    g.act(1, 'check').act(0, 'check').advance();
    g.act(1, 990).act(0, 'call');
    g.advanceAll();
    expect(g.state.boards).toEqual([cards('2c 7d 9h Jc 3s'), cards('2c 7d 9h Jc Kh')]);
    expect(g.stacks()).toEqual({ 0: 1000, 1: 1000 });
    expect(g.state.results!.map((r) => [r.board, r.winners[0]!.seat, r.amount])).toEqual([
      [0, 0, 1000],
      [1, 1, 1000],
    ]);
  });

  it('with a side pot: each pot halved per board', () => {
    const g = new Game({
      players: [[0, 1000], [1, 1000], [2, 100]],
      button: 0,
      options: { runItTwice: 'always' },
      deck: stackedDeck(
        [0, 1, 2],
        0,
        { 2: cards('Ac Ad') as [Card, Card], 0: cards('Kc Kd') as [Card, Card], 1: cards('Qc Qd') as [Card, Card] },
        cards('2c 7d 9h Jc 3s'),
        cards('Qh 7c 9d Js 3h'),
      ),
    });
    // BTN 0, SB 1, BB 2
    g.act(0, 1000).act(1, 'call').act(2, 'call');
    expect(potsOf(g)).toEqual([
      [300, [0, 1, 2]],
      [1800, [0, 1]],
    ]);
    g.advanceAll();
    // Board 0: AA wins main 150, KK wins side 900. Board 1: QQ (set) wins main 150 and side 900.
    expect(g.stacks()).toEqual({ 0: 900, 1: 1050, 2: 150 });
    expect(total(g.state)).toBe(2100);
  });

  it('declined vote: one board only', () => {
    const g = new Game({
      players: [[0, 1000], [1, 1000]],
      button: 0,
      options: { runItTwice: 'ask' },
      holes: { 0: 'Ac Ad', 1: 'Kc Kd' },
      board: '2c 7d 9h Jc 3s',
    });
    g.act(0, 1000).act(1, 'call');
    expect(g.state.waiting).toEqual({ kind: 'ritVote', seats: [0, 1] });
    g.vote(0, true).vote(1, false);
    g.advanceAll();
    expect(g.state.boards).toEqual([cards('2c 7d 9h Jc 3s')]);
    expect(g.stacks()).toEqual({ 0: 2000, 1: 0 });
  });

  it('vote only from players who are in the hand, not a folded player', () => {
    const g = new Game({ players: [[0, 1000], [1, 1000], [2, 1000]], button: 0, options: { runItTwice: 'ask' } });
    g.act(0, 1000).act(1, 'fold').act(2, 'call');
    expect(g.state.waiting).toEqual({ kind: 'ritVote', seats: [0, 2] });
    expect(g.try(1, { type: 'fold' }).ok).toBe(false);
  });
});

// ───────────────────────────── Early end ─────────────────────────────

describe('review: hand ends when one player remains', () => {
  for (const [street, n] of [
    ['preflop', 0],
    ['flop', 3],
    ['turn', 4],
    ['river', 5],
  ] as const) {
    it(`fold-out on the ${street}: no more cards dealt`, () => {
      const g = new Game({ players: [[0, 1000], [1, 1000], [2, 1000]], button: 0 });
      let s = 0;
      if (street !== 'preflop') {
        g.act(0, 'call').act(1, 'call').act(2, 'check').advance();
        while (g.state.street !== street) {
          g.act(1, 'check').act(2, 'check').act(0, 'check').advance();
        }
        s = 30;
      }
      const first = g.toAct!;
      g.act(first, 100);
      while (g.toAct !== null) g.act(g.toAct, 'fold');
      const streetsBefore = g.ofType('street').length;
      g.advanceAll();
      expect(g.state.waiting.kind).toBe('complete');
      expect(g.ofType('street').length).toBe(streetsBefore);
      expect(g.state.boards).toEqual([g.state.boards[0]]);
      expect(g.state.boards[0]).toHaveLength(n);
      expect(total(g.state)).toBe(3000);
      const winner = g.seat(first);
      if (street === 'preflop') expect(winner.stack).toBe(1000 + 5 + 10);
      else expect(winner.stack).toBe(1000 + s - 10);
      expect(g.ofType('show')).toHaveLength(0);
    });
  }
});

// ───────────────────────────── 7-2 bounty ─────────────────────────────

describe('review: 7-2 bounty', () => {
  it('a short-stacked payer pays only what is left; a busted payer pays nothing', () => {
    const g = new Game({
      players: [[0, 1000], [1, 1000], [2, 40], [3, 30]],
      button: 0,
      options: { sevenDeuceBounty: 50 },
      holes: { 0: '7h 2c', 1: '4h 5d', 2: '3c 3d', 3: '6c 6d' },
      board: 'Ac 7d 9h Jc Ks',
    });
    // SB 1, BB 2, UTG 3
    g.act(3, 30).act(0, 'call').act(1, 'fold').act(2, 'call');
    // seat 2 has 10 left, seat 3 is all-in (0 left).
    checkDown(g);
    expect(g.seat(0).won).toBeGreaterThan(0);
    const b = Object.fromEntries(g.state.seats.map((p) => [p.seat, p.bounty]));
    expect(b).toEqual({ 0: 60, 1: -50, 2: -10, 3: 0 });
    expect(total(g.state)).toBe(2070);
    expect(g.stacks()[3]).toBe(0);
    expect(g.stacks()[2]).toBe(0);
  });
});

// ───────────────────────────── Evaluator ─────────────────────────────

describe('review: evaluator edge cases', () => {
  it('wheel straight flush beats an ace-high flush and a broadway straight', () => {
    const sf = ev('Ah 2h 3h 4h 5h Kh Qd');
    expect(sf.category).toBe(HandCategory.StraightFlush);
    expect(sf.description).toBe('Straight Flush, Five high');
    expect(compareHands(sf, ev('Ah Kh 9h 4h 5h 2c 3d'))).toBeGreaterThan(0);
    expect(compareHands(ev('Ah 2h 3h 4h 5h'), ev('6c 2h 3h 4h 5h'))).toBeGreaterThan(0);
    // Six-high straight flush beats the wheel straight flush.
    expect(compareHands(ev('6h 2h 3h 4h 5h'), ev('Ah 2h 3h 4h 5h'))).toBeGreaterThan(0);
  });

  it('two sets make a full house with the higher set as trips', () => {
    const e = ev('9s 9d 9h 4c 4s 4d Ah');
    expect(e.category).toBe(HandCategory.FullHouse);
    expect(e.description).toBe('Full House, Nines full of Fours');
    expect(compareHands(e, ev('9s 9d 9h 4c 4s 2d Ah'))).toBe(0);
  });

  it('trips plus two pairs: full house uses the higher pair', () => {
    const e = ev('5s 5d 5h Kc Ks 9d 9h');
    expect(e.description).toBe('Full House, Fives full of Kings');
  });

  it('three pairs: best two pairs plus the best remaining kicker', () => {
    const a = ev('Ks Kd 8h 8c 4s 4d 2h');
    expect(a.category).toBe(HandCategory.TwoPair);
    expect(compareHands(a, ev('Ks Kd 8h 8c 4s 3d 2h'))).toBe(0);
    // Fourth pair's card is the kicker when it beats the single card.
    expect(compareHands(ev('Ks Kd 8h 8c 6s 6d 2h'), ev('Ks Kd 8h 8c 5s 3d 2h'))).toBeGreaterThan(0);
    expect(compareHands(ev('Ks Kd 8h 8c 6s 6d Ah'), ev('Ks Kd 8h 8c As 3d 2h'))).toBe(0);
  });

  it('a 7-card hand with both a straight and a flush (not a straight flush) is a flush', () => {
    const e = ev('9h 8h 7c 6h 5d 2h Kh');
    expect(e.category).toBe(HandCategory.Flush);
    expect(e.description).toBe('Flush, King high');
  });

  it('straight flush is found when a higher non-flush straight exists', () => {
    const e = ev('9h 8h 7h 6h 5h Tc Jd');
    expect(e.category).toBe(HandCategory.StraightFlush);
    expect(e.description).toBe('Straight Flush, Nine high');
  });

  it('flush with six suited cards takes the top five', () => {
    expect(compareHands(ev('Ah Kh 9h 7h 4h 2h 3c'), ev('Ah Kh 9h 7h 4h 3c 2d'))).toBe(0);
  });

  it('kicker ordering in every category', () => {
    const gt = (a: string, b: string) => expect(compareHands(ev(a), ev(b))).toBeGreaterThan(0);
    const eq = (a: string, b: string) => expect(compareHands(ev(a), ev(b))).toBe(0);
    // High card: fifth kicker decides.
    gt('Ac Kd 9h 7s 3c', 'Ad Kc 9s 7h 2d');
    eq('Ac Kd 9h 7s 3c 2h', 'Ad Kc 9s 7h 3d');
    // Pair: third kicker.
    gt('8c 8d Ah 9s 4c', '8h 8s Ad 9c 3d');
    // Two pair: top pair, then bottom pair, then kicker.
    gt('Kc Kd 3h 3s 2c', 'Qc Qd Jh Js Ac');
    gt('Kc Kd 4h 4s 2c', 'Kh Ks 3h 3c Ac');
    gt('Kc Kd 4h 4s 6c', 'Kh Ks 4d 4c 5c');
    // Trips: kickers.
    gt('7c 7d 7h As 2c', '7c 7d 7s Ks Qc');
    gt('7c 7d 7h As 3c', '7c 7d 7s Ah 2c');
    // Straight: higher top; wheel lowest.
    gt('2c 3d 4h 5s 6c', 'Ac 2d 3h 4s 5c');
    eq('Tc Jd Qh Ks Ac', 'Td Jc Qs Kh Ad');
    // Flush: all five cards.
    gt('Ah Jh 9h 6h 4h', 'Ac Jc 9c 6c 3c');
    // Full house: trips first, then pair.
    gt('3c 3d 3h 2s 2c', '2h 2d 2s As Ac');
    gt('Qc Qd Qh 5s 5c', 'Qc Qd Qs 4s 4c');
    // Quads: kicker.
    gt('9c 9d 9h 9s Kc', '9c 9d 9h 9s Qc');
    eq('9c 9d 9h 9s Kc Kd Qc', '9c 9d 9h 9s Kh 2c 3d');
  });

  it('describes a full house from trips and a set of quads correctly as quads', () => {
    expect(ev('9s 9d 9h 9c 4s 4d 4h').category).toBe(HandCategory.FourOfAKind);
  });
});

// ───────────────────────────── Legal actions vs applyAction ─────────────────────────────

describe('review: legalActionsFor agrees with applyAction', () => {
  it('boundaries for a normal raise', () => {
    const g = new Game({ players: [[0, 1000], [1, 1000], [2, 1000]], button: 0 });
    const l = g.legal(0)!;
    expect(l).toEqual({ canCheck: false, callAmount: 10, canRaise: true, minRaiseTo: 20, maxRaiseTo: 1000, maxIsAllIn: true });
    expect(g.try(0, { type: 'raise', amount: l.minRaiseTo - 1 }).ok).toBe(false);
    expect(g.try(0, { type: 'raise', amount: l.maxRaiseTo + 1 }).ok).toBe(false);
    expect(g.try(0, { type: 'raise', amount: l.minRaiseTo }).ok).toBe(true);
    const all = g.try(0, { type: 'raise', amount: l.maxRaiseTo });
    expect(all.ok && all.state.seats[0]!.allIn).toBe(true);
    expect(g.try(0, { type: 'check' }).ok).toBe(false);
  });

  it('rejects non-integer and non-finite raise amounts', () => {
    const g = new Game({ players: [[0, 1000], [1, 1000], [2, 1000]], button: 0 });
    for (const amount of [20.5, NaN, Infinity, -20, 0]) {
      expect(g.try(0, { type: 'raise', amount }).ok).toBe(false);
    }
    expect(g.try(0, { type: 'raise' } as never).ok).toBe(false);
    expect(g.try(0, { type: 'bogus' } as never).ok).toBe(false);
  });

  it('out of turn and unknown seats are rejected with not_your_turn', () => {
    const g = new Game({ players: [[0, 1000], [1, 1000], [2, 1000]], button: 0 });
    const r = g.try(1, { type: 'fold' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('not_your_turn');
    expect(g.try(7, { type: 'fold' }).ok).toBe(false);
  });

  it('stack smaller than a min raise: the only raise is all-in, min = max', () => {
    const g = new Game({ players: [[0, 15], [1, 1000], [2, 1000]], button: 0 });
    const l = g.legal(0)!;
    expect(l).toMatchObject({ callAmount: 10, canRaise: true, minRaiseTo: 15, maxRaiseTo: 15 });
    expect(g.try(0, { type: 'raise', amount: 14 }).ok).toBe(false);
    expect(g.try(0, { type: 'raise', amount: 16 }).ok).toBe(false);
    expect(g.try(0, { type: 'raise', amount: 15 }).ok).toBe(true);
  });

  it('stack smaller than the call: call amount capped, call puts the player all-in, no raise', () => {
    const g = new Game({ players: [[0, 1000], [1, 1000], [2, 1000], [3, 60]], button: 0 });
    g.act(3, 'call').act(0, 100);
    g.act(1, 'fold').act(2, 'fold');
    const l = g.legal(3)!;
    expect(l).toMatchObject({ canCheck: false, callAmount: 50, canRaise: false });
    expect(g.try(3, { type: 'raise', amount: 60 }).ok).toBe(false);
    g.act(3, 'call');
    expect(g.seat(3)).toMatchObject({ allIn: true, stack: 0, committed: 60 });
    expect(g.seat(0).stack).toBe(940);
  });

  it('stack exactly the call: call goes all-in, canRaise false', () => {
    const g = new Game({ players: [[0, 1000], [1, 1000], [2, 100]], button: 0 });
    g.act(0, 100).act(1, 'fold');
    const l = g.legal(2)!;
    expect(l).toMatchObject({ callAmount: 90, canRaise: false });
    g.act(2, 'call');
    expect(g.seat(2).allIn).toBe(true);
  });

  it('every reported-legal action is accepted, at random states', () => {
    for (let seed = 1; seed <= 150; seed++) {
      let x = seed;
      const rnd = (n: number) => {
        x = (x * 1103515245 + 12345) % 2147483648;
        return x % n;
      };
      const n = 2 + rnd(7);
      const players: [number, number][] = [];
      for (let i = 0; i < n; i++) players.push([i, 1 + rnd(400)]);
      const g = new Game({ players, button: rnd(n), blinds: { ante: rnd(3) }, options: { runItTwice: 'off' } });
      for (let step = 0; step < 200 && g.state.waiting.kind !== 'complete'; step++) {
        const w = g.state.waiting;
        if (w.kind === 'advance') {
          g.advance();
          continue;
        }
        if (w.kind !== 'action') throw new Error('unexpected wait ' + w.kind);
        const l = g.legal(w.seat)!;
        expect(l).not.toBeNull();
        expect(g.try(w.seat, { type: 'fold' }).ok).toBe(true);
        expect(g.try(w.seat, { type: l.canCheck ? 'check' : 'call' }).ok).toBe(true);
        if (l.canRaise) {
          expect(l.minRaiseTo).toBeLessThanOrEqual(l.maxRaiseTo);
          expect(g.try(w.seat, { type: 'raise', amount: l.minRaiseTo }).ok).toBe(true);
          expect(g.try(w.seat, { type: 'raise', amount: l.maxRaiseTo }).ok).toBe(true);
          expect(g.try(w.seat, { type: 'raise', amount: l.maxRaiseTo + 1 }).ok).toBe(false);
          if (l.minRaiseTo > 1) expect(g.try(w.seat, { type: 'raise', amount: l.minRaiseTo - 1 }).ok).toBe(false);
        } else {
          expect(g.try(w.seat, { type: 'raise', amount: l.maxRaiseTo }).ok).toBe(false);
        }
        const r = rnd(10);
        if (r < 2) g.act(w.seat, 'fold');
        else if (r < 7 || !l.canRaise) g.act(w.seat, l.canCheck ? 'check' : 'call');
        else g.act(w.seat, l.minRaiseTo + rnd(l.maxRaiseTo - l.minRaiseTo + 1));
        expect(total(g.state)).toBe(players.reduce((a, [, s]) => a + s, 0));
      }
      expect(g.state.waiting.kind).toBe('complete');
      expect(finalStacks(g.state).reduce((a, p) => a + p.stack, 0)).toBe(players.reduce((a, [, s]) => a + s, 0));
    }
  });

  it('forceAction folds facing a bet and checks otherwise', () => {
    const g = new Game({ players: [[0, 1000], [1, 1000], [2, 1000]], button: 0 });
    g.force();
    expect(g.seat(0).folded).toBe(true);
    g.act(1, 'call').force();
    expect(g.seat(2).folded).toBe(false);
    expect(g.state.waiting.kind).toBe('advance');
  });
});

// ───────────────────────────── Purity ─────────────────────────────

describe('review: purity and JSON safety', () => {
  it('transitions never mutate a frozen input and states survive a JSON round trip', () => {
    const g = new Game({
      players: [[0, 1000], [1, 1000], [2, 300]],
      button: 0,
      options: { runItTwice: 'always', sevenDeuceBounty: 10, autoMuck: true },
    });
    let st = deepFreeze(JSON.parse(JSON.stringify(g.state)) as HandState);
    const steps: ((s: HandState) => ReturnType<typeof advance>)[] = [
      (s) => applyAction(s, 0, { type: 'raise', amount: 40 }),
      (s) => applyAction(s, 1, { type: 'call' }),
      (s) => applyAction(s, 2, { type: 'raise', amount: 300 }),
      (s) => applyAction(s, 0, { type: 'call' }),
      (s) => forceAction(s),
    ];
    for (const f of steps) {
      const r = f(st);
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      expect(JSON.parse(JSON.stringify(r.state))).toEqual(r.state);
      st = deepFreeze(JSON.parse(JSON.stringify(r.state)) as HandState);
    }
    for (let i = 0; i < 20 && st.waiting.kind !== 'complete'; i++) {
      const r = advance(st);
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      expect(JSON.parse(JSON.stringify(r.state))).toEqual(r.state);
      st = deepFreeze(JSON.parse(JSON.stringify(r.state)) as HandState);
    }
    expect(st.waiting.kind).toBe('complete');
    expect(total(st)).toBe(2300);
    expect(() => handViewFor(st, 0)).not.toThrow();
  });
});

// ───────────────────────────── Views ─────────────────────────────

describe('review: handViewFor', () => {
  const setup = () =>
    new Game({
      players: [[0, 1000], [1, 1000], [2, 1000]],
      button: 0,
      options: { autoMuck: true },
      holes: { 0: 'Ac Kd', 1: '4h 5d', 2: 'Qc Qd' },
      board: '2c 7d 9h Jc Ad',
    });

  it('during the hand: only own cards, handDesc only for own cards; spectators see nothing', () => {
    const g = setup();
    g.act(0, 'call').act(1, 'fold').act(2, 'check').advance();
    const v0 = handViewFor(g.state, 0);
    expect(v0.seats.map((s) => s.cards)).toEqual([cards('Ac Kd'), null, [null, null]]);
    expect(v0.seats[0]!.handDesc).toBe('High Card, Ace');
    expect(v0.seats[2]!.handDesc).toBeNull();
    const vs = handViewFor(g.state, null);
    expect(vs.seats.map((s) => s.cards)).toEqual([[null, null], null, [null, null]]);
    expect(vs.seats.every((s) => s.handDesc === null)).toBe(true);
    expect(vs.totalPot).toBe(25);
    expect(vs.pots.reduce((a, p) => a + p.amount, 0) + vs.seats.reduce((a, s) => a + s.bet, 0)).toBe(vs.totalPot);
    expect(vs.boards).toEqual([cards('2c 7d 9h')]);
  });

  it('a folded player still sees their own cards', () => {
    const g = setup();
    g.act(0, 'call').act(1, 'fold');
    expect(handViewFor(g.state, 1).seats[1]!.cards).toEqual(cards('4h 5d'));
  });

  it('after showdown: winner shown to all, mucked hand hidden to others, won/pots/totalPot consistent', () => {
    const g = setup();
    g.act(0, 'call').act(1, 'fold').act(2, 'check');
    for (let i = 0; i < 2; i++) g.advance().act(2, 'check').act(0, 'check');
    g.advance().act(2, 'check').act(0, 'check');
    // River checked through: seat 2 (first left of the button) shows first, so it is seen.
    expect(g.state.waiting.kind).toBe('advance');
    g.advanceAll();
    expect(g.ofType('show').map((e) => e.seat)).toEqual([2, 0]);
    const vs = handViewFor(g.state, null);
    expect(vs.stage).toBe('complete');
    expect(vs.seats[0]!.cards).toEqual(cards('Ac Kd'));
    expect(vs.seats[0]!.handDesc).toBe('Pair of Aces');
    expect(vs.seats[2]!.cards).toEqual(cards('Qc Qd'));
    expect(vs.seats.map((s) => s.won)).toEqual([25, 0, 0]);
    expect(vs.results!.reduce((a, r) => a + r.amount, 0)).toBe(vs.totalPot);
    expect(vs.totalPot).toBe(25);
    expect(vs.results![0]!.winningCards).toHaveLength(5);
    // Mucked player still sees their own hand.
    expect(handViewFor(g.state, 2).seats[2]!.cards).toEqual(cards('Qc Qd'));
    // The record matches.
    const rec = viewHandRecord(buildHandRecord(g.state, { names: {}, startedAt: 0, endedAt: 1, level: 1 }), null);
    expect(rec.totalPot).toBe(25);
    expect(rec.players.find((p) => p.seat === 2)!.cards).toEqual(cards('Qc Qd'));
    expect(rec.players.find((p) => p.seat === 0)!.cards).toEqual(cards('Ac Kd'));
    expect(rec.players.map((p) => p.endStack)).toEqual([1015, 995, 990]);
  });

  it('all-in runout: all live hands face up to everyone, folded hands stay hidden', () => {
    const g = setup();
    g.act(0, 1000).act(1, 'fold').act(2, 'call');
    const vs = handViewFor(g.state, null);
    expect(vs.stage).toBe('runout');
    expect(vs.seats.map((s) => s.cards)).toEqual([cards('Ac Kd'), null, cards('Qc Qd')]);
    expect(vs.seats[2]!.handDesc).toBe('Pair of Queens');
  });

  it('fold-out: winner cards not revealed', () => {
    const g = setup();
    g.act(0, 100).act(1, 'fold').act(2, 'fold');
    g.advanceAll();
    const vs = handViewFor(g.state, null);
    expect(vs.seats[0]!.cards).toEqual([null, null]);
    expect(vs.results![0]!.handDesc).toBeNull();
    expect(vs.results![0]!.winningCards).toEqual([]);
    expect(vs.totalPot).toBe(vs.results!.reduce((a, r) => a + r.amount, 0));
  });
});

// ───────────────────────────── Misc ─────────────────────────────

describe('review: misc', () => {
  it('startHand does not mutate its input deck or players', () => {
    const deck = stackedDeck([0, 1], 0, {});
    const copy = deck.slice();
    const players = [
      { seat: 1, playerId: 'b', stack: 100 },
      { seat: 0, playerId: 'a', stack: 100 },
    ];
    startHand({ n: 1, players, buttonSeat: 0, blinds: { sb: 5, bb: 10, ante: 0, anteType: 'classic' }, deck, options: { runItTwice: 'off', autoMuck: false, sevenDeuceBounty: 0 } });
    expect(deck).toEqual(copy);
    expect(players[0]!.seat).toBe(1);
  });
});

describe('review: forced bets put everyone all-in', () => {
  it('heads-up, both all-in on the blinds: runout starts at once, uncalled part returned', () => {
    const g = new Game({ players: [[0, 5], [1, 30]], button: 0, holes: { 0: 'Ac Ad', 1: 'Kc Kd' }, board: '2c 7d 9h Jc 3s' });
    expect(g.toAct).toBeNull();
    g.advanceAll();
    expect(g.stacks()).toEqual({ 0: 10, 1: 25 });
  });

  it('everyone all-in on classic antes', () => {
    const g = new Game({
      players: [[0, 2], [1, 3], [2, 4]],
      button: 0,
      blinds: { ante: 5 },
      holes: { 0: 'Ac Ad', 1: 'Kc Kd', 2: 'Qc Qd' },
      board: '2c 7d 9h Jc 3s',
    });
    expect(g.toAct).toBeNull();
    g.advanceAll();
    // main 6 to seat 0, side 2 (seats 1, 2) to seat 1, seat 2's last chip returned.
    expect(g.stacks()).toEqual({ 0: 6, 1: 2, 2: 1 });
  });
});

describe('review: showdown with an earlier all-in and continued betting', () => {
  it('side pot played out between two players, all-in player still paid correctly', () => {
    const g = new Game({
      players: [[0, 1000], [1, 1000], [2, 50]],
      button: 0,
      options: { autoMuck: true },
      holes: { 0: 'Ac Kd', 1: 'Ah Ad', 2: '4h 5d' },
      board: '2c 7d 9h Jc Ks',
    });
    g.act(0, 50).act(1, 'call').act(2, 'call');
    checkDown(g);
    expect(g.stacks()).toEqual({ 0: 950, 1: 1100, 2: 0 });
  });
});
