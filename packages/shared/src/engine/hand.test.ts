import { describe, expect, it } from 'vitest';
import {
  canRabbitHunt,
  canShowCards,
  chipsInMiddle,
  handViewFor,
  rabbitHunt,
  showCards,
  startHand,
  stackedDeck,
  type HandState,
} from './hand';
import { buildHandRecord, runoutEquity, summarizeHand, viewHandRecord } from './record';
import { seededRandomInt } from './deck';
import { Game, cards } from './testutil';

const total = (s: HandState) => s.seats.reduce((a, p) => a + p.stack, 0) + chipsInMiddle(s);

describe('positions and blinds', () => {
  it('heads-up: button is small blind and acts first preflop, last postflop', () => {
    const g = new Game({ players: [[0, 1000], [3, 1000]], button: 3 });
    expect(g.state.sbSeat).toBe(3);
    expect(g.state.bbSeat).toBe(0);
    expect(g.seat(3).bet).toBe(5);
    expect(g.seat(0).bet).toBe(10);
    expect(g.toAct).toBe(3);
    expect(g.legal(3)).toEqual({ canCheck: false, callAmount: 5, canRaise: true, minRaiseTo: 20, maxRaiseTo: 1000, maxIsAllIn: true });
    expect(g.legal(0)).toBeNull();
    expect(g.events.map((e) => e.t)).toEqual(['handStart', 'post', 'post', 'deal']);
    g.act(3, 'call');
    expect(g.toAct).toBe(0);
    expect(g.legal(0)).toMatchObject({ canCheck: true, callAmount: 0, canRaise: true, minRaiseTo: 20 });
    g.act(0, 'check');
    expect(g.state.waiting).toEqual({ kind: 'advance' });
    expect(g.lastEvents.map((e) => e.t)).toEqual(['action', 'collect']);
    expect(g.state.pots).toEqual([{ amount: 20, eligible: [0, 3] }]);
    g.advance();
    expect(g.lastEvents[0]).toMatchObject({ t: 'street', street: 'flop', board: 0 });
    expect(g.toAct).toBe(0);
    g.act(0, 'check').act(3, 'check').advance();
    expect(g.state.street).toBe('turn');
    expect(g.toAct).toBe(0);
  });

  it('three or more: blinds clockwise from the button, UTG first, first live after button postflop', () => {
    const g = new Game({ players: [[1, 1000], [4, 1000], [6, 1000], [8, 1000]], button: 4 });
    expect([g.state.sbSeat, g.state.bbSeat]).toEqual([6, 8]);
    expect(g.toAct).toBe(1);
    g.act(1, 'call').act(4, 'call').act(6, 'call');
    // Big blind option when limped to.
    expect(g.toAct).toBe(8);
    expect(g.legal(8)).toMatchObject({ canCheck: true, canRaise: true, minRaiseTo: 20 });
    g.act(8, 'check').advance();
    expect(g.toAct).toBe(6);
    g.act(6, 'fold').act(8, 'check').act(1, 'check').act(4, 'check').advance();
    expect(g.toAct).toBe(8);
  });

  it('no small blind when sb is 0', () => {
    const g = new Game({ players: [[0, 1000], [1, 1000], [2, 1000]], button: 0, blinds: { sb: 0 } });
    expect(g.state.sbSeat).toBeNull();
    expect(handViewFor(g.state, null).sbSeat).toBeNull();
    expect(g.ofType('post')).toEqual([{ t: 'post', seat: 2, kind: 'bb', amount: 10 }]);
  });

  it('wraps around the table', () => {
    const g = new Game({ players: [[1, 1000], [4, 1000], [6, 1000], [8, 1000]], button: 8 });
    expect([g.state.sbSeat, g.state.bbSeat]).toEqual([1, 4]);
    expect(g.toAct).toBe(6);
  });

  it('big blind raise after limps reopens the action', () => {
    const g = new Game({ players: [[0, 1000], [1, 1000], [2, 1000]], button: 0 });
    g.act(0, 'call').act(1, 'call').act(2, 40);
    expect(g.toAct).toBe(0);
    expect(g.legal(0)).toMatchObject({ canRaise: true, callAmount: 30, minRaiseTo: 70 });
  });

  it('three players: 3-handed the button is first to act preflop', () => {
    const g = new Game({ players: [[0, 1000], [1, 1000], [2, 1000]], button: 0 });
    expect([g.state.sbSeat, g.state.bbSeat, g.toAct]).toEqual([1, 2, 0]);
  });
});

describe('bet sizing', () => {
  it('minimum raise is the last full raise size', () => {
    const g = new Game({ players: [[0, 1000], [3, 1000]], button: 3 });
    g.act(3, 30);
    expect(g.legal(0)).toMatchObject({ minRaiseTo: 50, callAmount: 20 });
    expect(g.try(0, { type: 'raise', amount: 49 }).ok).toBe(false);
    g.act(0, 50);
    expect(g.legal(3)!.minRaiseTo).toBe(70);
    const bad = g.try(3, { type: 'raise', amount: 60 });
    expect(bad).toMatchObject({ ok: false, code: 'illegal_action' });
    g.act(3, 70).act(0, 'call').advance();
    // Postflop: minimum bet is the big blind.
    expect(g.legal(0)).toMatchObject({ canCheck: true, minRaiseTo: 10, maxRaiseTo: 930 });
    expect(g.try(0, { type: 'raise', amount: 9 }).ok).toBe(false);
    expect(g.try(0, { type: 'raise', amount: 12.5 }).ok).toBe(false);
    expect(g.try(0, { type: 'call' }).ok).toBe(false);
    g.act(0, 15);
    expect(g.lastEvents[0]).toMatchObject({ t: 'action', action: 'bet', amount: 15 });
    expect(g.legal(3)).toMatchObject({ canCheck: false, callAmount: 15, minRaiseTo: 30 });
    expect(g.try(3, { type: 'check' }).ok).toBe(false);
    expect(g.try(3, { type: 'raise', amount: 29 }).ok).toBe(false);
    expect(g.try(0, { type: 'fold' })).toMatchObject({ ok: false, code: 'not_your_turn' });
    g.act(3, 30);
    expect(g.lastEvents[0]).toMatchObject({ t: 'action', action: 'raise', amount: 30 });
  });

  it('all-in for less than a min raise is allowed', () => {
    const g = new Game({ players: [[0, 1000], [3, 45]], button: 3 });
    g.act(3, 'call').act(0, 30);
    expect(g.legal(3)).toMatchObject({ canRaise: true, minRaiseTo: 45, maxRaiseTo: 45, callAmount: 20 });
    g.act(3, 45);
    expect(g.seat(3).allIn).toBe(true);
  });

  it('a short all-in raise does not reopen betting for players who already acted', () => {
    const g = new Game({ players: [[0, 1000], [1, 150], [2, 1000]], button: 0 });
    g.act(0, 100);
    g.act(1, 150); // all-in, raise of 50 < 90
    expect(g.legal(2)).toMatchObject({ canRaise: true, minRaiseTo: 240 });
    g.act(2, 'call');
    expect(g.toAct).toBe(0);
    expect(g.legal(0)).toEqual({ canCheck: false, callAmount: 50, canRaise: false, minRaiseTo: 0, maxRaiseTo: 0, maxIsAllIn: true });
    expect(g.try(0, { type: 'raise', amount: 1000 })).toMatchObject({ ok: false, code: 'illegal_action' });
    g.act(0, 'call');
    expect(g.state.waiting.kind).toBe('advance');
  });

  it('cumulative short all-ins totalling a full raise do reopen betting', () => {
    const g = new Game({ players: [[0, 150], [1, 200], [2, 1000], [3, 1000]], button: 3 });
    g.act(2, 100).act(3, 'call').act(0, 150).act(1, 200);
    expect(g.toAct).toBe(2);
    expect(g.legal(2)).toMatchObject({ canRaise: true, minRaiseTo: 290, callAmount: 100 });
    g.act(2, 290);
    expect(g.legal(3)).toMatchObject({ canRaise: true });
  });

  it('cumulative short all-ins totalling less than a full raise do not', () => {
    const g = new Game({ players: [[0, 150], [1, 180], [2, 1000], [3, 1000]], button: 3 });
    g.act(2, 100).act(3, 'call').act(0, 150).act(1, 180);
    expect(g.legal(2)).toMatchObject({ canRaise: false, callAmount: 80 });
    g.act(2, 'call');
    expect(g.legal(3)).toMatchObject({ canRaise: false, callAmount: 80 });
  });

  it('a check followed by a short all-in bet cannot be check-raised', () => {
    const g = new Game({ players: [[0, 1000], [3, 15]], button: 3 });
    g.act(3, 'call').act(0, 'check').advance();
    expect(g.legal(0)).toMatchObject({ canRaise: true });
    g.act(0, 'check');
    expect(g.legal(3)).toMatchObject({ canRaise: true, minRaiseTo: 5, maxRaiseTo: 5 });
    g.act(3, 5);
    // Seat 0 has no one to raise against anyway.
    expect(g.legal(0)).toMatchObject({ canRaise: false, callAmount: 5 });
  });
});

describe('pots', () => {
  it('multi-way side pots with three different all-in sizes', () => {
    const g = new Game({
      players: [[0, 150], [1, 300], [2, 1000], [3, 50]],
      button: 0,
      holes: { 3: 'As Ad', 0: 'Ks Kd', 1: 'Qs Qd', 2: '4h 3d' },
      board: '2c 7d 8h 9s Jc',
    });
    expect(g.toAct).toBe(3);
    g.act(3, 50).act(0, 150).act(1, 300);
    expect(g.legal(2)).toMatchObject({ canRaise: false, callAmount: 290 });
    g.act(2, 'call');
    expect(g.state.pots).toEqual([
      { amount: 200, eligible: [0, 1, 2, 3] },
      { amount: 300, eligible: [0, 1, 2] },
      { amount: 300, eligible: [1, 2] },
    ]);
    expect(g.state.stage).toBe('runout');
    expect(g.ofType('show').map((e) => e.seat)).toEqual([1, 2, 3, 0]);
    g.advanceAll();
    expect(g.state.waiting.kind).toBe('complete');
    expect(g.ofType('show')).toHaveLength(4);
    expect(g.ofType('muck')).toHaveLength(0);
    expect(g.stacks()).toEqual({ 0: 300, 1: 300, 2: 700, 3: 200 });
    expect(g.state.results!.map((r) => [r.potIndex, r.winners, r.handDesc])).toEqual([
      [0, [{ seat: 3, amount: 200 }], 'Pair of Aces'],
      [1, [{ seat: 0, amount: 300 }], 'Pair of Kings'],
      [2, [{ seat: 1, amount: 300 }], 'Pair of Queens'],
    ]);
    expect(g.state.results![0]!.winningCards).toHaveLength(5);
    expect(g.seat(3).won).toBe(200);
  });

  it('uncalled bet is returned and a fold-out shows no cards', () => {
    const g = new Game({ players: [[0, 1000], [3, 1000]], button: 3, board: '2c 7d 8h 9s Jc' });
    g.act(3, 'call').act(0, 'check').advance().act(0, 50).act(3, 'fold');
    expect(g.state.waiting.kind).toBe('complete');
    expect(g.stacks()).toEqual({ 0: 1010, 3: 990 });
    expect(g.state.results).toEqual([{ potIndex: 0, board: 0, amount: 20, winners: [{ seat: 0, amount: 20 }], handDesc: null, winningCards: [] }]);
    expect(g.ofType('show')).toHaveLength(0);
    // The whole bet was uncalled, so nothing is collected.
    expect(g.lastEvents.map((e) => e.t)).toEqual(['action', 'win', 'handEnd']);
    const spec = handViewFor(g.state, null);
    expect(spec.seats.find((s) => s.seat === 0)!.cards).toEqual([null, null]);
    expect(spec.seats.find((s) => s.seat === 3)!.cards).toBeNull();
    expect(spec.boards).toEqual([cards('2c 7d 8h')]);
  });

  it('uncalled part of an all-in is returned', () => {
    const g = new Game({ players: [[0, 300], [3, 1000]], button: 3 });
    g.act(3, 1000).act(0, 'call');
    expect(g.seat(3).stack).toBe(700);
    expect(g.seat(3).allIn).toBe(false);
    expect(g.state.pots).toEqual([{ amount: 600, eligible: [0, 3] }]);
    expect(g.state.stage).toBe('runout');
    g.advanceAll();
    expect(total(g.state)).toBe(1300);
  });

  it('split pot with the odd chip going to the first winner clockwise from the button', () => {
    const g = new Game({ players: [[0, 1000], [1, 1000], [2, 1000]], button: 0, board: 'Ah Kh Qh Jh Th' });
    g.act(0, 'call').act(1, 'fold').act(2, 'check');
    for (let i = 0; i < 3; i++) g.advance().act(2, 'check').act(0, 'check');
    g.advance();
    expect(g.state.results).toEqual([
      {
        potIndex: 0,
        board: 0,
        amount: 25,
        winners: [
          { seat: 2, amount: 13 },
          { seat: 0, amount: 12 },
        ],
        handDesc: 'Royal Flush',
        winningCards: cards('Ah Kh Qh Jh Th'),
      },
    ]);
    expect(g.stacks()).toEqual({ 0: 1002, 1: 995, 2: 1003 });
  });
});

describe('showdown order and mucking', () => {
  const setup = (autoMuck: boolean) =>
    new Game({
      players: [[0, 1000], [1, 1000], [2, 1000]],
      button: 0,
      options: { autoMuck },
      holes: { 0: 'As Ad', 1: 'Ks Kd', 2: 'Qs Qd' },
      board: '2c 5d 8h 9s 3c',
    });
  const toRiver = (g: Game) => {
    g.act(0, 'call').act(1, 'call').act(2, 'check');
    for (let i = 0; i < 2; i++) g.advance().act(1, 'check').act(2, 'check').act(0, 'check');
    g.advance();
    return g;
  };

  it('river checked through: first live player left of the button shows first; losers muck with autoMuck', () => {
    const g = toRiver(setup(true));
    g.act(1, 'check').act(2, 'check').act(0, 'check');
    expect(g.state.stage).toBe('showdown');
    g.advance();
    expect(g.lastEvents.filter((e) => e.t === 'show' || e.t === 'muck').map((e) => [e.t, (e as { seat: number }).seat])).toEqual([
      ['show', 1],
      ['muck', 2],
      ['show', 0],
    ]);
    const spec = handViewFor(g.state, null);
    expect(spec.seats.find((s) => s.seat === 2)!.cards).toBeNull();
    expect(spec.seats.find((s) => s.seat === 0)!.handDesc).toBe('Pair of Aces');
    expect(handViewFor(g.state, 2).seats.find((s) => s.seat === 2)!.cards).toEqual(cards('Qs Qd'));
    expect(g.state.log.filter((a) => a.street === 'showdown').map((a) => [a.type, a.seat])).toEqual([
      ['show', 1],
      ['muck', 2],
      ['show', 0],
    ]);
  });

  it('autoMuck off: everyone shows', () => {
    const g = toRiver(setup(false));
    g.act(1, 'check').act(2, 'check').act(0, 'check').advance();
    expect(g.ofType('show').map((e) => e.seat)).toEqual([1, 2, 0]);
    expect(g.ofType('muck')).toHaveLength(0);
  });

  it('river bet: last aggressor shows first', () => {
    const g = toRiver(setup(true));
    g.act(1, 'check').act(2, 10).act(0, 'call').act(1, 'call').advance();
    expect(g.lastEvents.filter((e) => e.t === 'show' || e.t === 'muck').map((e) => [e.t, (e as { seat: number }).seat])).toEqual([
      ['show', 2],
      ['show', 0],
      ['muck', 1],
    ]);
  });

  it('a player who can still win a side pot shows', () => {
    const g = new Game({
      players: [[0, 100], [1, 1000], [2, 1000]],
      button: 0,
      options: { autoMuck: true },
      holes: { 0: 'As Ad', 1: 'Ks Kd', 2: 'Qs Qd' },
      board: '2c 5d 8h 9s 3c',
    });
    g.act(0, 100).act(1, 'call').act(2, 'call').advance();
    g.act(1, 100).act(2, 'call').advance();
    g.act(1, 'check').act(2, 'check').advance();
    g.act(1, 'check').act(2, 'check').advance();
    expect(g.lastEvents.filter((e) => e.t === 'show' || e.t === 'muck').map((e) => [e.t, (e as { seat: number }).seat])).toEqual([
      ['show', 1],
      ['muck', 2],
      ['show', 0],
    ]);
    expect(g.stacks()).toEqual({ 0: 300, 1: 1000, 2: 800 });
    expect(g.state.results!.map((r) => r.winners)).toEqual([[{ seat: 0, amount: 300 }], [{ seat: 1, amount: 200 }]]);
  });
});

describe('antes', () => {
  it('classic: everyone posts; all-in on the ante and on the big blind', () => {
    const g = new Game({
      players: [[0, 1000], [1, 3], [2, 12]],
      button: 0,
      blinds: { ante: 5, anteType: 'classic' },
      holes: { 1: 'As Ad', 2: 'Ks Kd', 0: 'Qs Qd' },
      board: '2c 5d 8h 9s 3c',
    });
    expect(g.ofType('post')).toEqual([
      { t: 'post', seat: 1, kind: 'ante', amount: 3 },
      { t: 'post', seat: 2, kind: 'ante', amount: 5 },
      { t: 'post', seat: 0, kind: 'ante', amount: 5 },
      { t: 'post', seat: 2, kind: 'bb', amount: 7 },
    ]);
    expect(g.state.pots).toEqual([{ amount: 13, eligible: [0, 1, 2] }]);
    expect(g.seat(2).bet).toBe(7);
    expect(g.seat(2).committed).toBe(12);
    expect(g.toAct).toBe(0);
    expect(g.legal(0)).toMatchObject({ callAmount: 7, canRaise: false });
    g.act(0, 'call');
    // Seat 1 is all-in for 3 of its 5 ante: it can win only 3 from each player.
    expect(g.state.pots).toEqual([
      { amount: 9, eligible: [0, 1, 2] },
      { amount: 18, eligible: [0, 2] },
    ]);
    g.advanceAll();
    expect(g.stacks()).toEqual({ 0: 988, 1: 9, 2: 18 });
  });

  it('classic: amount to call is still the full big blind when the big blind is short', () => {
    const g = new Game({ players: [[0, 1000], [1, 1000], [2, 4]], button: 0 });
    expect(g.seat(2).allIn).toBe(true);
    expect(g.legal(0)).toMatchObject({ callAmount: 10, minRaiseTo: 20 });
  });

  it('big blind ante: blind first, then ante from what is left', () => {
    const g = new Game({ players: [[0, 1000], [1, 1000], [2, 15]], button: 0, blinds: { ante: 10, anteType: 'bigBlind' } });
    expect(g.ofType('post')).toEqual([
      { t: 'post', seat: 1, kind: 'sb', amount: 5 },
      { t: 'post', seat: 2, kind: 'bb', amount: 10 },
      { t: 'post', seat: 2, kind: 'ante', amount: 5 },
    ]);
    expect(g.seat(2).allIn).toBe(true);
    expect(g.state.pots).toEqual([{ amount: 5, eligible: [0, 1, 2] }]);
    expect(g.legal(0)).toMatchObject({ callAmount: 10 });
    g.act(0, 'call').act(1, 'call');
    expect(g.state.pots).toEqual([{ amount: 35, eligible: [0, 1, 2] }]);
    expect(g.state.waiting.kind).toBe('advance');
    expect(g.state.runout).toBe(false);
    g.advance();
    expect(g.toAct).toBe(1);
  });

  it('big blind ante with a full stack', () => {
    const g = new Game({ players: [[0, 1000], [1, 1000], [2, 1000]], button: 0, blinds: { ante: 10, anteType: 'bigBlind' } });
    expect(g.seat(2).stack).toBe(980);
    expect(g.seat(0).committed).toBe(0);
  });
});

describe('short blinds heads-up', () => {
  it('big blind all-in for less: small blind only has to match it', () => {
    const g = new Game({ players: [[0, 7], [3, 1000]], button: 3 });
    expect(g.toAct).toBe(3);
    expect(g.legal(3)).toEqual({ canCheck: false, callAmount: 2, canRaise: false, minRaiseTo: 0, maxRaiseTo: 0, maxIsAllIn: true });
    g.act(3, 'call');
    expect(g.state.pots).toEqual([{ amount: 14, eligible: [0, 3] }]);
    expect(g.state.stage).toBe('runout');
  });

  it('small blind all-in for less than the small blind: nobody acts, uncalled chips return', () => {
    const g = new Game({ players: [[0, 1000], [3, 3]], button: 3 });
    expect(g.state.waiting).toEqual({ kind: 'advance' });
    expect(g.state.stage).toBe('runout');
    expect(g.seat(0).stack).toBe(997);
    expect(g.state.pots).toEqual([{ amount: 6, eligible: [0, 3] }]);
    g.advanceAll();
    expect(g.state.boards[0]).toHaveLength(5);
    expect(total(g.state)).toBe(1003);
  });
});

describe('run it twice', () => {
  const allInHU = (opt: 'always' | 'ask' | 'off') =>
    new Game({
      players: [[0, 1000], [3, 1000]],
      button: 3,
      options: { runItTwice: opt },
      deck: stackedDeck([0, 3], 3, { 0: ['As', 'Ad'], 3: ['Ks', 'Kd'] }, cards('2c 7d 9h Ts 3c'), cards('Kc 4d 5s 8c Jd')),
    })
      .act(3, 1000)
      .act(0, 'call');

  it("'always' runs two boards and splits the pot", () => {
    const g = allInHU('always');
    expect(g.lastEvents.map((e) => e.t)).toEqual(['action', 'collect', 'show', 'show', 'ritResult']);
    expect(g.state.boards).toEqual([[], []]);
    expect(g.state.stage).toBe('runout');
    g.advanceAll();
    expect(g.ofType('street').map((e) => [e.street, e.board])).toEqual([
      ['flop', 0],
      ['turn', 0],
      ['river', 0],
      ['flop', 1],
      ['turn', 1],
      ['river', 1],
    ]);
    expect(g.state.boards).toEqual([cards('2c 7d 9h Ts 3c'), cards('Kc 4d 5s 8c Jd')]);
    expect(g.state.street).toBe('river');
    expect(handViewFor(g.state, null).results!.map((r) => r.handDesc)).toEqual(['Pair of Aces', 'Three of a Kind, Kings']);
    expect(g.state.results!.map((r) => [r.board, r.winners])).toEqual([
      [0, [{ seat: 0, amount: 1000 }]],
      [1, [{ seat: 3, amount: 1000 }]],
    ]);
    expect(g.stacks()).toEqual({ 0: 1000, 3: 1000 });
    expect(canRabbitHunt(g.state)).toBe(false);
  });

  it('shared cards are identical on both boards and the odd chip goes to board 0', () => {
    const g = new Game({
      players: [[0, 1000], [1, 1000], [2, 500]],
      button: 0,
      options: { runItTwice: 'always' },
      holes: { 0: 'As Ad', 2: 'Ks Kd', 1: '7c 2d' },
      board: '2c 7d 9h Ts 3c',
    });
    g.act(0, 25).act(1, 'fold').act(2, 500).act(0, 'call');
    expect(g.state.pots).toEqual([{ amount: 1005, eligible: [0, 2] }]);
    // Run twice from the flop: first deal the flop then go all in.
    g.advanceAll();
    const [b0, b1] = g.state.boards as [string[], string[]];
    expect(b0).toHaveLength(5);
    expect(b1).toHaveLength(5);
    expect(g.state.results!.map((r) => r.amount)).toEqual([503, 502]);
    expect(total(g.state)).toBe(2500);
  });

  it('shared flop on both boards when all-in on the flop', () => {
    const g = new Game({
      players: [[0, 1000], [3, 1000]],
      button: 3,
      options: { runItTwice: 'always' },
      holes: { 0: 'As Ad', 3: 'Ks Kd' },
      board: '2c 7d 9h Ts 3c',
    });
    g.act(3, 'call').act(0, 'check').advance().act(0, 990).act(3, 'call');
    expect(g.state.boards).toEqual([cards('2c 7d 9h'), cards('2c 7d 9h')]);
    g.advanceAll();
    expect(g.state.boards[0]!.slice(0, 3)).toEqual(g.state.boards[1]!.slice(0, 3));
    expect(g.state.boards[1]!.slice(3)).not.toEqual(g.state.boards[0]!.slice(3));
  });

  it("'ask': runs twice when everyone agrees", () => {
    const g = allInHU('ask');
    expect(g.lastEvents.map((e) => e.t)).toEqual(['action', 'collect', 'show', 'show', 'ritAsk']);
    expect(g.state.waiting).toEqual({ kind: 'ritVote', seats: [0, 3] });
    expect(handViewFor(g.state, null).ritVote).toEqual({
      votes: [
        { seat: 0, agree: null },
        { seat: 3, agree: null },
      ],
      deadline: 0,
    });
    expect(handViewFor(g.state, null).stage).toBe('ritVote');
    g.vote(0, true);
    expect(g.state.waiting).toEqual({ kind: 'ritVote', seats: [3] });
    expect(g.try(0, { type: 'fold' }).ok).toBe(false);
    g.vote(3, true);
    expect(g.lastEvents).toEqual([{ t: 'ritResult', twice: true }]);
    expect(g.state.runTwice).toBe(true);
    g.advanceAll();
    expect(g.state.results).toHaveLength(2);
  });

  it("'ask': one 'no' means once", () => {
    const g = allInHU('ask');
    g.vote(3, false);
    expect(g.lastEvents).toEqual([{ t: 'ritResult', twice: false }]);
    expect(g.state.waiting).toEqual({ kind: 'advance' });
    g.advanceAll();
    expect(g.state.boards).toHaveLength(1);
    expect(g.stacks()).toEqual({ 0: 2000, 3: 0 });
  });

  it("'ask': timeout declines", () => {
    const g = allInHU('ask');
    g.vote(0, true).decline();
    expect(g.lastEvents).toEqual([{ t: 'ritResult', twice: false }]);
    expect(g.state.runTwice).toBe(false);
  });

  it('not offered when all-in on the river (no cards to come)', () => {
    const g = new Game({ players: [[0, 1000], [3, 1000]], button: 3, options: { runItTwice: 'always' } });
    g.act(3, 'call').act(0, 'check');
    for (let i = 0; i < 3; i++) g.advance().act(0, 'check').act(3, 'check');
    expect(g.state.stage).toBe('showdown');
    expect(g.ofType('ritResult')).toHaveLength(0);
  });

  it('runoutEquity during the runout', () => {
    const g = allInHU('off');
    const eq = runoutEquity(g.state, seededRandomInt(1), { samples: 4000 })!;
    expect(eq.map((e) => e.seat)).toEqual([0, 3]);
    expect(eq[0]!.equity).toBeGreaterThan(0.75);
    g.advance().advance();
    const turnEq = runoutEquity(g.state, seededRandomInt(1))!;
    expect(turnEq[0]!.equity + turnEq[1]!.equity).toBeCloseTo(1, 10);
  });
});

describe('7-2 bounty', () => {
  it('a 7-2 winner shows and collects from everyone', () => {
    const g = new Game({
      players: [[0, 1000], [1, 1000], [2, 30]],
      button: 0,
      options: { sevenDeuceBounty: 50 },
      holes: { 0: '7h 2c' },
    });
    g.act(0, 30).act(1, 'fold').act(2, 'fold');
    expect(g.lastEvents.map((e) => e.t)).toEqual(['action', 'collect', 'win', 'show', 'bounty', 'handEnd']);
    expect(g.ofType('bounty')).toEqual([{ t: 'bounty', seat: 0, amount: 70 }]);
    expect(g.stacks()).toEqual({ 0: 1000 + 15 + 70, 1: 945, 2: 0 });
    expect(handViewFor(g.state, null).seats[0]!.cards).toEqual(cards('7h 2c'));
    expect(g.seat(0).won).toBe(25);
  });

  it('no bounty for a losing 7-2 or when disabled', () => {
    const g = new Game({ players: [[0, 1000], [1, 1000]], button: 0, holes: { 0: '7h 2c' } });
    g.act(0, 30).act(1, 'fold');
    expect(g.ofType('bounty')).toHaveLength(0);
    const g2 = new Game({ players: [[0, 1000], [1, 1000]], button: 0, holes: { 0: '7h 2c' }, options: { sevenDeuceBounty: 50 } });
    g2.act(0, 'fold');
    expect(g2.ofType('bounty')).toHaveLength(0);
  });
});

describe('after the hand', () => {
  const foldOnFlop = () =>
    new Game({
      players: [[0, 1000], [1, 1000], [2, 1000]],
      button: 0,
      holes: { 0: 'As Ad', 1: 'Ks Kd', 2: 'Qs Qd' },
      board: '2c 5d 8h 9s 3c',
    })
      .act(0, 'call')
      .act(1, 'fold')
      .act(2, 'check')
      .advance()
      .act(2, 20)
      .act(0, 'fold');

  it('showCards lets folded and winning players reveal once', () => {
    const g = foldOnFlop();
    expect(showCards(g.state, 9, 'both').ok).toBe(false);
    expect(canShowCards(g.state, 1)).toBe(true);
    g.show(1, 0);
    expect(g.lastEvents).toEqual([{ t: 'show', seat: 1, cards: ['Ks', null] }]);
    expect(handViewFor(g.state, null).seats[1]!.cards).toEqual(['Ks', null]);
    expect(handViewFor(g.state, null).seats[1]!.handDesc).toBeNull();
    expect(showCards(g.state, 1, 0)).toMatchObject({ ok: false });
    g.show(1, 'both');
    expect(handViewFor(g.state, null).seats[1]!.cards).toEqual(['Ks', 'Kd']);
    expect(handViewFor(g.state, 0).seats[1]!.handDesc).toBe('Pair of Kings');
    expect(canShowCards(g.state, 1)).toBe(false);
    g.show(2, 'both');
    const rec = buildHandRecord(g.state, { names: { p0: 'Ann', p1: 'Bob', p2: 'Cy' }, startedAt: 1, endedAt: 2, level: 1 });
    const v = viewHandRecord(rec, null);
    expect(v.players.map((p) => p.cards)).toEqual([null, ['Ks', 'Kd'], ['Qs', 'Qd']]);
    expect(viewHandRecord(rec, 'p0').players[0]!.cards).toEqual(['As', 'Ad']);
    expect('hole' in v.players[0]!).toBe(false);
  });

  it('showCards is not allowed during the hand', () => {
    const g = new Game({ players: [[0, 1000], [1, 1000]], button: 0 });
    expect(showCards(g.state, 0, 'both')).toMatchObject({ ok: false, code: 'not_allowed' });
  });

  it('rabbitHunt reveals the cards that would have come', () => {
    const g = foldOnFlop();
    expect(canRabbitHunt(g.state)).toBe(true);
    const r = rabbitHunt(g.state);
    if (!r.ok) throw new Error(r.error);
    expect(r.events).toEqual([{ t: 'rabbit', cards: cards('9s 3c') }]);
    expect(handViewFor(r.state, null).rabbit).toEqual(cards('9s 3c'));
    expect(r.state.boards[0]).toEqual(cards('2c 5d 8h'));
    expect(rabbitHunt(r.state).ok).toBe(false);
  });

  it('rabbitHunt not possible with a full board or during the hand', () => {
    const g = new Game({ players: [[0, 1000], [3, 1000]], button: 3 });
    expect(rabbitHunt(g.state).ok).toBe(false);
    g.act(3, 'call').act(0, 'check');
    for (let i = 0; i < 3; i++) g.advance().act(0, 'check').act(3, 'check');
    g.advance();
    expect(g.state.waiting.kind).toBe('complete');
    expect(rabbitHunt(g.state).ok).toBe(false);
  });
});

describe('forced actions', () => {
  it('folds when facing a bet, checks when possible, marked auto', () => {
    const g = new Game({ players: [[0, 1000], [1, 1000], [3, 1000]], button: 3 });
    g.force();
    expect(g.lastEvents[0]).toEqual({ t: 'action', seat: 3, action: 'fold', amount: 0, allIn: false, auto: true });
    g.act(0, 'call');
    g.force();
    expect(g.lastEvents[0]).toEqual({ t: 'action', seat: 1, action: 'check', amount: 0, allIn: false, auto: true });
    expect(g.state.log.filter((a) => a.auto).map((a) => a.type)).toEqual(['fold', 'check']);
  });
});

describe('views and records', () => {
  it('a viewer sees only their own hole cards and handDesc', () => {
    const g = new Game({ players: [[0, 1000], [1, 1000]], button: 0, holes: { 0: 'As Ks', 1: '7h 7d' }, board: '7c 2d 9s Ah 3c' });
    const v0 = handViewFor(g.state, 0);
    expect(v0.seats[0]!.cards).toEqual(['As', 'Ks']);
    expect(v0.seats[0]!.handDesc).toBe('Ace-King suited');
    expect(v0.seats[1]!.cards).toEqual([null, null]);
    expect(v0.seats[1]!.handDesc).toBeNull();
    expect(v0.toAct).toBe(0);
    expect(v0.totalPot).toBe(15);
    expect(v0.seats[0]!.lastAction).toEqual({ type: 'sb', amount: 5, allIn: false });
    expect(v0.minRaiseTo).toBe(20);
    g.act(0, 'call').act(1, 'check').advance();
    expect(handViewFor(g.state, 1).seats[1]!.handDesc).toBe('Three of a Kind, Sevens');
    expect(handViewFor(g.state, 1).seats[1]!.lastAction).toBeNull();
  });

  it('builds a record with every action and a summary per viewer', () => {
    const g = new Game({
      players: [[0, 1000], [1, 1000], [2, 1000]],
      button: 0,
      blinds: { ante: 1 },
      holes: { 0: 'As Ad', 1: 'Ks Kd', 2: 'Qs Qd' },
      board: '2c 5d 8h 9s 3c',
    });
    g.act(0, 30).act(1, 'call').act(2, 'fold').advance();
    g.act(1, 'check').act(0, 50).act(1, 'call').advance();
    g.act(1, 'check').act(0, 'check').advance();
    g.act(1, 'check').act(0, 'check').advance();
    expect(g.state.waiting.kind).toBe('complete');
    const rec = buildHandRecord(g.state, { names: { p0: 'Ann', p1: 'Bob' }, startedAt: 10, endedAt: 20, level: 3 });
    expect(rec.actions.map((a) => `${a.street}:${a.seat}:${a.type}:${a.amount}:${a.to}`)).toEqual([
      'preflop:1:ante:1:0',
      'preflop:2:ante:1:0',
      'preflop:0:ante:1:0',
      'preflop:1:sb:5:5',
      'preflop:2:bb:10:10',
      'preflop:0:raise:30:30',
      'preflop:1:call:25:30',
      'preflop:2:fold:0:10',
      'flop:1:check:0:0',
      'flop:0:bet:50:50',
      'flop:1:call:50:50',
      'turn:1:check:0:0',
      'turn:0:check:0:0',
      'river:1:check:0:0',
      'river:0:check:0:0',
      'showdown:1:show:0:0',
      'showdown:0:show:0:0',
    ]);
    expect(rec.totalPot).toBe(173);
    expect(rec.players.map((p) => [p.name, p.startStack, p.endStack])).toEqual([
      ['Ann', 1000, 1092],
      ['Bob', 1000, 919],
      ['p2', 1000, 989],
    ]);
    const s2 = summarizeHand(rec, 'p2');
    expect(s2).toEqual({
      n: 1,
      variant: 'holdem',
      endedAt: 20,
      totalPot: 173,
      board: cards('2c 5d 8h 9s 3c'),
      winners: [{ playerId: 'p0', name: 'Ann', amount: 173 }],
      yourCards: ['Qs', 'Qd'],
      yourNet: -11,
    });
    expect(summarizeHand(rec, null).yourCards).toBeNull();
    expect(viewHandRecord(rec, 'p2').players.map((p) => p.cards)).toEqual([
      ['As', 'Ad'],
      ['Ks', 'Kd'],
      ['Qs', 'Qd'],
    ]);
    expect(viewHandRecord(rec, null).players[2]!.cards).toBeNull();
  });

  it('startHand rejects invalid input', () => {
    const base = {
      n: 1,
      players: [
        { seat: 0, playerId: 'a', stack: 100 },
        { seat: 1, playerId: 'b', stack: 100 },
      ],
      buttonSeat: 0,
      blinds: { sb: 1, bb: 2, ante: 0, anteType: 'classic' as const },
      deck: stackedDeck([0, 1], 0, {}),
      options: { runItTwice: 'off' as const, autoMuck: false, sevenDeuceBounty: 0 },
    };
    expect(() => startHand({ ...base, buttonSeat: 5 })).toThrow();
    expect(() => startHand({ ...base, players: base.players.slice(0, 1) })).toThrow();
    expect(() => startHand({ ...base, players: [{ seat: 0, playerId: 'a', stack: 0 }, base.players[1]!] })).toThrow();
    expect(() => startHand({ ...base, deck: base.deck.slice(1) })).toThrow();
    expect(() => startHand(base)).not.toThrow();
  });
});
