// Scenario tests for every variant: deals, choice phases, runouts, showdowns, pot-limit, records.
import { describe, expect, it } from 'vitest';
import type { GameEvent } from '../protocol';
import { VARIANT_IDS, variantRules, type VariantId } from '../variants';
import { createDeck, seededRandomInt, shuffleDeck } from './deck';
import {
  advance,
  applyAction,
  applyChoice,
  canRabbitHunt,
  choiceFor,
  chipsInMiddle,
  defaultChoice,
  forceChoices,
  handViewFor,
  rabbitHunt,
  showCards,
  stackedDeck,
  startHand,
  upgradeHandState,
  type HandState,
  type StartHandInput,
} from './hand';
import { buildHandRecord, runoutEquity, summarizeHand, viewHandRecord, type StoredHandRecord } from './record';
import { Game, cards, keepOrder } from './testutil';

const META = { names: {}, startedAt: 0, endedAt: 1, level: 1 };
const seatOf = (g: Game, seat: number) => g.state.seats.find((p) => p.seat === seat)!;
const viewSeat = (s: HandState, viewer: number | null, seat: number) => handViewFor(s, viewer).seats.find((v) => v.seat === seat)!;
const types = (evs: GameEvent[]) => evs.map((e) => e.t);
const total = (s: HandState) => s.seats.reduce((a, p) => a + p.stack, 0) + chipsInMiddle(s);

function input(variant: VariantId, nPlayers: number, extra: Partial<StartHandInput> = {}): StartHandInput {
  const rules = variantRules(variant);
  return {
    n: 7,
    variant,
    players: Array.from({ length: nPlayers }, (_, i) => ({ seat: i, playerId: `p${i}`, stack: 1000 })),
    buttonSeat: 0,
    blinds: { sb: 5, bb: 10, ante: 0, anteType: 'classic' },
    deck: shuffleDeck(seededRandomInt(nPlayers), rules.deck),
    options: { runItTwice: 'off', autoMuck: false, sevenDeuceBounty: 0 },
    ...extra,
  };
}

describe('deal', () => {
  it.each(VARIANT_IDS)('%s: hole cards, boards and deck follow the rules', (variant) => {
    const rules = variantRules(variant);
    const n = Math.min(6, rules.maxPlayers);
    const inp = input(variant, n);
    const { state, events } = startHand(inp);
    expect(events[0]).toEqual({ t: 'handStart', n: 7, variant });
    expect(state.variant).toBe(variant);
    expect(state.boards).toHaveLength(rules.boards);
    for (const p of state.seats) {
      expect(p.cards).toHaveLength(rules.holeCards);
      expect(p.shown).toEqual(new Array(rules.holeCards).fill(false));
    }
    expect(state.deckPos).toBe(n * rules.holeCards);
    // One at a time clockwise from the seat after the button, `holeCards` passes.
    for (let pass = 0; pass < rules.holeCards; pass++) {
      for (let k = 0; k < n; k++) expect(state.seats[(k + 1) % n]!.cards[pass]).toBe(inp.deck[pass * n + k]);
    }
    const view = handViewFor(state, 1);
    expect(view.variant).toBe(variant);
    expect(view.betLimit).toBe('noLimit');
    expect(view.seats[1]!.cards).toHaveLength(rules.holeCards);
    expect(view.seats[2]!.cards).toEqual(new Array(rules.holeCards).fill(null));
  });

  it('rejects a deck of the wrong kind and too many players', () => {
    expect(() => startHand(input('shortDeck', 2, { deck: shuffleDeck(seededRandomInt(1)) }))).toThrow();
    expect(() => startHand(input('holdem', 2, { deck: shuffleDeck(seededRandomInt(1), 'short') }))).toThrow();
    expect(() => startHand(input('shortDeck', 2))).not.toThrow();
    expect(() => startHand(input('bigO', 10, { deck: shuffleDeck(seededRandomInt(1)) }))).toThrow(/at most 9/);
    expect(() => startHand(input('bigO', 9, { deck: shuffleDeck(seededRandomInt(1)) }))).not.toThrow();
    expect(() => startHand(input('omaha', 10, { deck: shuffleDeck(seededRandomInt(1)) }))).not.toThrow();
    expect(() => startHand(input('holdem', 2, { options: { runItTwice: 'off', autoMuck: false, sevenDeuceBounty: 0, redrawFee: 1.5 } }))).toThrow();
    expect(() =>
      startHand(input('holdem', 2, { options: { runItTwice: 'off', autoMuck: false, sevenDeuceBounty: 0, betLimit: 'x' as never } })),
    ).toThrow();
  });

  it('stackedDeck deals holes of any length, two boards and the short deck', () => {
    const deck = stackedDeck([0, 1], 0, { 0: cards('As Ks Qs Js'), 1: cards('2c 3c 4c 5c') }, [cards('6h 7h 8h 9h Th'), cards('6d 7d 8d 9d Td')]);
    expect(deck.slice(0, 8)).toEqual(cards('2c As 3c Ks 4c Qs 5c Js'));
    expect(deck.slice(8, 18)).toEqual(cards('6h 7h 8h 6d 7d 8d 9h 9d Th Td'));
    expect(new Set(deck).size).toBe(52);
    const short = stackedDeck([0, 1], 0, { 0: cards('As 6s') }, [], [], { kind: 'short' });
    expect(short).toHaveLength(36);
    expect(() => stackedDeck([0, 1], 0, { 0: cards('As 2s') }, [], [], { kind: 'short' })).toThrow();
    expect(() => stackedDeck([0, 1], 0, { 0: cards('As Ks'), 1: cards('As Qs') })).toThrow();
  });
});

describe('Omaha and Big O showdowns', () => {
  it('a four-flush on the board with one suited hole card loses to a pair', () => {
    const g = new Game({
      variant: 'omaha',
      players: [[0, 1000], [1, 1000]],
      button: 0,
      holes: { 0: 'Ah Kc 7d 2s', 1: 'Qs Qd 5c 6c' },
      board: 'Th 9h 8h 3h 4c',
    }).checkDown();
    expect(g.state.waiting.kind).toBe('complete');
    const r = g.state.results![0]!;
    expect(r.winners).toEqual([{ seat: 1, amount: 20 }]);
    expect(r.handDesc).toBe('Pair of Queens');
    expect(r.winningCards.filter((c) => cards('Qs Qd 5c 6c').includes(c))).toHaveLength(2);
    expect(r.winningCards.filter((c) => cards('Th 9h 8h 3h 4c').includes(c))).toHaveLength(3);
  });

  it('a board straight needing two hole cards: one ten is not enough', () => {
    const g = new Game({
      variant: 'omaha',
      players: [[0, 1000], [1, 1000]],
      button: 0,
      holes: { 0: 'Tc 2d 2c 3s', 1: 'Jc Jd 3d 4h' },
      board: '9h 8d 7s 6c Kd',
    }).checkDown();
    expect(g.state.results![0]!.winners).toEqual([{ seat: 1, amount: 20 }]);
    expect(g.state.results![0]!.handDesc).toBe('Pair of Jacks');
    // handDesc follows the same rule; nothing before the flop.
    const pre = new Game({ variant: 'omaha', players: [[0, 1000], [1, 1000]], button: 0, holes: { 0: 'Tc 2d 2c 3s' } });
    expect(viewSeat(pre.state, 0, 0).handDesc).toBeNull();
    pre.act(0, 'call').act(1, 'check').advance();
    expect(viewSeat(pre.state, 0, 0).handDesc).not.toBeNull();
  });

  it('Big O: five hole cards, exactly two of them play', () => {
    const g = new Game({
      variant: 'bigO',
      players: [[0, 1000], [1, 1000], [2, 1000]],
      button: 0,
      holes: { 0: 'Ah Kh 2c 3d 4s', 1: 'Qs Qd Jc Tc 9c', 2: 'Ac Ad Kc Kd 7h' },
      board: 'Qh Jh 8h 5d 2h',
    }).checkDown();
    // Seat 0: A-K of hearts with three board hearts = nut flush.
    expect(g.state.results![0]!.winners).toEqual([{ seat: 0, amount: 30 }]);
    expect(g.state.results![0]!.handDesc).toBe('Flush, Ace high');
    expect(g.state.results![0]!.winningCards.sort()).toEqual(cards('Ah Kh Qh Jh 8h').sort());
  });
});

describe('Lazy Pineapple', () => {
  it('three suited hole cards do not make a flush with two suited board cards', () => {
    const g = new Game({
      variant: 'lazyPineapple',
      players: [[0, 1000], [1, 1000]],
      button: 0,
      holes: { 0: 'As Ks 8s', 1: '2d 2c 7h' },
      board: '3s 4s 9d Td Jc',
    }).checkDown();
    expect(g.state.results![0]!.winners).toEqual([{ seat: 1, amount: 20 }]);
    expect(seatOf(g, 0).cards).toHaveLength(3);
    expect(g.ofType('choiceAsk')).toHaveLength(0);
  });
});

describe('discards', () => {
  it('Pineapple: after the preflop round, before the flop; hidden until everyone decided', () => {
    const g = new Game({
      variant: 'pineapple',
      players: [[0, 1000], [1, 1000], [2, 1000], [3, 1000]],
      button: 0,
      holes: { 0: 'As Ad 2c', 1: 'Ks Kd 3c', 2: 'Qs Qd 4c', 3: '7h 8h 9h' },
      board: 'Jc Tc 5d 6s 2d',
    });
    g.act(3, 'fold').act(0, 'call').act(1, 'call').act(2, 'check');
    expect(g.state.waiting).toEqual({ kind: 'choice', choice: 'discard', seats: [0, 1, 2] });
    expect(g.state.stage).toBe('choice');
    expect(g.lastEvents.at(-1)).toEqual({ t: 'choiceAsk', kind: 'discard', seats: [0, 1, 2] });
    expect(g.state.boards[0]).toEqual([]);
    expect(choiceFor(g.state, 0)).toEqual({ kind: 'discard', count: 1, cost: 0 });
    expect(choiceFor(g.state, 3)).toBeNull();
    expect(handViewFor(g.state, null).choice).toEqual({ kind: 'discard', count: 1, cost: 0, pending: [0, 1, 2], deadline: null, totalMs: null });
    const before = g.state.deckPos;
    g.discard(2, 2);
    expect(g.lastEvents).toEqual([]);
    expect(choiceFor(g.state, 2)).toBeNull();
    expect(applyChoice(g.state, 2, { kind: 'discard', cards: [0] }, keepOrder)).toMatchObject({ ok: false, code: 'not_allowed' });
    expect(handViewFor(g.state, 0).choice!.pending).toEqual([0, 1]);
    // Nobody sees anything of the decision yet: same cards, no events.
    expect(seatOf(g, 2).cards).toEqual(cards('Qs Qd 4c'));
    expect(viewSeat(g.state, 0, 2).cards).toEqual([null, null, null]);
    g.discard(0, 2).discard(1, 0);
    expect(g.lastEvents).toEqual([
      { t: 'discard', seat: 1, count: 1 },
      { t: 'discard', seat: 2, count: 1 },
      { t: 'discard', seat: 0, count: 1 },
    ]);
    expect(seatOf(g, 0).cards).toEqual(cards('As Ad'));
    expect(seatOf(g, 1).cards).toEqual(cards('Kd 3c'));
    expect(seatOf(g, 2).cards).toEqual(cards('Qs Qd'));
    expect(seatOf(g, 1).discarded).toEqual(cards('Ks'));
    expect(seatOf(g, 3).cards).toHaveLength(3); // folded before the discard
    expect(g.state.deckPos).toBe(before);
    expect(g.state.waiting).toEqual({ kind: 'advance' });
    expect(g.state.stage).toBe('betting');
    g.advance();
    expect(g.state.boards[0]).toEqual(cards('Jc Tc 5d'));
    expect(g.state.log.filter((a) => a.type === 'discard').map((a) => [a.street, a.seat, a.auto])).toEqual([
      ['preflop', 1, false],
      ['preflop', 2, false],
      ['preflop', 0, false],
    ]);
    g.checkDown();
    expect(g.state.results![0]!.winners).toEqual([{ seat: 0, amount: 30 }]);
    // The record shows each player their own discards only.
    const rec = buildHandRecord(g.state, META);
    expect(viewHandRecord(rec, 'p1').players.map((p) => p.discarded)).toEqual([[], cards('Ks'), [], []]);
    expect(viewHandRecord(rec, null).players.every((p) => p.discarded.length === 0)).toBe(true);
    expect(JSON.stringify(viewHandRecord(rec, 'p0'))).not.toContain('"Ks"');
    expect(JSON.stringify(viewHandRecord(rec, 'p0'))).not.toContain('"4c"');
  });

  it('Crazy Pineapple: after the flop betting round; no discard when the hand ends earlier', () => {
    const g = new Game({ variant: 'crazyPineapple', players: [[0, 1000], [1, 1000]], button: 0, board: 'Jc Tc 5d 6s 2d' });
    g.act(0, 'call').act(1, 'check').advance();
    expect(g.state.street).toBe('flop');
    expect(g.state.waiting.kind).toBe('action');
    g.act(1, 'check').act(0, 'check');
    expect(g.state.waiting).toEqual({ kind: 'choice', choice: 'discard', seats: [0, 1] });
    expect(g.state.boards[0]).toHaveLength(3);
    g.discard(0, 0).discard(1, 1).advance();
    expect(g.state.street).toBe('turn');
    expect(g.state.log.filter((a) => a.type === 'discard').every((a) => a.street === 'flop')).toBe(true);

    const fold = new Game({ variant: 'crazyPineapple', players: [[0, 1000], [1, 1000]], button: 0 });
    fold.act(0, 'call').act(1, 'check').advance().act(1, 20).act(0, 'fold');
    expect(fold.state.waiting.kind).toBe('complete');
    expect(fold.ofType('choiceAsk')).toHaveLength(0);
  });

  it('all-in players discard too', () => {
    const g = new Game({ variant: 'irish', players: [[0, 1000], [1, 1000], [2, 300]], button: 0 });
    g.act(0, 'call').act(1, 'call').act(2, 'check').advance();
    g.act(1, 'check').act(2, 290).act(0, 'call').act(1, 'call');
    expect(g.state.waiting).toEqual({ kind: 'choice', choice: 'discard', seats: [0, 1, 2] });
    expect(choiceFor(g.state, 2)).toEqual({ kind: 'discard', count: 2, cost: 0 });
  });

  it('Irish all-in preflop: flop face down, hidden discards, THEN hands up, THEN run it twice', () => {
    const g = new Game({
      variant: 'irish',
      players: [[0, 500], [1, 500]],
      button: 0,
      holes: { 0: 'As Ad 7c 2d', 1: 'Ks Kd 8c 3d' },
      board: 'Kh 9s 4c Jd 5h',
      extra: '6h 7s',
      options: { runItTwice: 'ask' },
    });
    g.act(0, 500).act(1, 'call');
    expect(g.state.runout).toBe(true);
    expect(g.state.faceUp).toBe(false);
    expect(g.state.stage).toBe('runout');
    expect(g.ofType('show')).toHaveLength(0);
    expect(g.ofType('ritAsk')).toHaveLength(0);
    expect(viewSeat(g.state, null, 0).cards).toEqual([null, null, null, null]);
    expect(runoutEquity(g.state, seededRandomInt(1))).toBeNull();
    g.advance();
    expect(types(g.lastEvents)).toEqual(['street', 'choiceAsk']);
    expect(g.state.boards[0]).toEqual(cards('Kh 9s 4c'));
    expect(viewSeat(g.state, 1, 0).cards).toEqual([null, null, null, null]);
    expect(g.state.faceUp).toBe(false);
    g.discard(1, 2, 3);
    expect(g.lastEvents).toEqual([]);
    g.discard(0, 2, 3);
    expect(types(g.lastEvents)).toEqual(['discard', 'discard', 'show', 'show', 'ritAsk']);
    expect(g.lastEvents.filter((e) => e.t === 'show')).toEqual([
      { t: 'show', seat: 1, cards: cards('Ks Kd') },
      { t: 'show', seat: 0, cards: cards('As Ad') },
    ]);
    expect(g.state.faceUp).toBe(true);
    expect(runoutEquity(g.state, seededRandomInt(1))!.map((e) => e.seat)).toEqual([0, 1]);
    g.vote(0, true).vote(1, true);
    expect(g.state.boards).toEqual([cards('Kh 9s 4c'), cards('Kh 9s 4c')]);
    g.advanceAll();
    expect(g.state.boards).toEqual([cards('Kh 9s 4c Jd 5h'), cards('Kh 9s 4c 6h 7s')]);
    expect(g.state.results!.map((r) => r.winners)).toEqual([[{ seat: 1, amount: 500 }], [{ seat: 1, amount: 500 }]]);
    // The discards never became public.
    const shown = new Set(g.ofType('show').flatMap((e) => e.cards));
    for (const c of cards('7c 2d 8c 3d')) expect(shown.has(c)).toBe(false);
  });

  it('Pineapple all-in preflop: discard first, then hands up', () => {
    const g = new Game({ variant: 'pineapple', players: [[0, 500], [1, 500]], button: 0, holes: { 0: 'As Ad 2c', 1: 'Ks Kd 3c' } });
    g.act(0, 500).act(1, 'call');
    expect(g.state.waiting).toEqual({ kind: 'choice', choice: 'discard', seats: [0, 1] });
    expect(g.ofType('show')).toHaveLength(0);
    g.forceChoices();
    expect(seatOf(g, 0).cards).toEqual(cards('As Ad'));
    expect(seatOf(g, 1).cards).toEqual(cards('Ks Kd'));
    expect(types(g.lastEvents)).toEqual(['discard', 'discard', 'show', 'show']);
    expect(g.state.log.filter((a) => a.type === 'discard').every((a) => a.auto)).toBe(true);
    g.advanceAll();
    expect(g.state.waiting.kind).toBe('complete');
  });

  it('defaultChoice keeps the best hand; preflop by pair, then high cards, then suited', () => {
    const pre = (holes: string) => {
      const g = new Game({ variant: 'pineapple', players: [[0, 500], [1, 500]], button: 0, holes: { 0: holes } });
      g.act(0, 'call').act(1, 'check');
      return defaultChoice(g.state, 0, keepOrder);
    };
    expect(pre('As Kd Ks')).toEqual({ kind: 'discard', cards: [0] });
    expect(pre('Ad Kd Qs')).toEqual({ kind: 'discard', cards: [2] });
    expect(pre('2c Ad Kd')).toEqual({ kind: 'discard', cards: [0] });
    expect(pre('Kc Ad Kd')).toEqual({ kind: 'discard', cards: [1] });
    expect(pre('Ah Kd Kh')).toEqual({ kind: 'discard', cards: [0] });
    expect(pre('Ah Kd Qh')).toEqual({ kind: 'discard', cards: [2] });
    const flop = (variant: VariantId, holes: string, board: string) => {
      const g = new Game({ variant, players: [[0, 500], [1, 500]], button: 0, holes: { 0: holes }, board });
      g.act(0, 'call').act(1, 'check').advance().act(1, 'check').act(0, 'check');
      return defaultChoice(g.state, 0, keepOrder);
    };
    // Two pair beats the bigger kicker.
    expect(flop('crazyPineapple', 'As Kd 2c', 'Ah 7c 2d')).toEqual({ kind: 'discard', cards: [1] });
    // A made flush beats an overpair.
    expect(flop('crazyPineapple', 'Kh Qh Ac', 'Ah 7h 2h')).toEqual({ kind: 'discard', cards: [2] });
    expect(flop('irish', 'Ah Ad Kc 2s', 'Ks 7d 3h')).toEqual({ kind: 'discard', cards: [2, 3] });
    // Board plays for everyone: keep the best cards of your own.
    expect(flop('irish', '3c 9d Jd 4s', 'Ah Ad As')).toEqual({ kind: 'discard', cards: [0, 3] });
    expect(defaultChoice(new Game({ variant: 'pineapple', players: [[0, 500], [1, 500]], button: 0 }).state, 0, keepOrder)).toBeNull();
  });
});

describe('Face-Up Hold’em', () => {
  it('everyone exposes one card together before the first bet', () => {
    const g = new Game({
      variant: 'faceUp',
      players: [[0, 1000], [1, 1000], [2, 1000]],
      button: 0,
      holes: { 0: 'As Kd', 1: 'Qs Jd', 2: 'Ts 9d' },
    });
    expect(types(g.events)).toEqual(['handStart', 'post', 'post', 'deal', 'choiceAsk']);
    expect(g.state.waiting).toEqual({ kind: 'choice', choice: 'expose', seats: [0, 1, 2] });
    expect(choiceFor(g.state, 1)).toEqual({ kind: 'expose', count: 1, cost: 0 });
    expect(applyAction(g.state, 0, { type: 'fold' }).ok).toBe(false);
    expect(advance(g.state).ok).toBe(false);
    expect(applyChoice(g.state, 0, { kind: 'expose', cards: [2] }, keepOrder)).toMatchObject({ ok: false, code: 'illegal_action' });
    expect(applyChoice(g.state, 0, { kind: 'expose', cards: [0, 1] }, keepOrder)).toMatchObject({ ok: false, code: 'illegal_action' });
    expect(applyChoice(g.state, 0, { kind: 'discard', cards: [0] }, keepOrder)).toMatchObject({ ok: false, code: 'illegal_action' });
    g.expose(0, 1).expose(2, 0);
    expect(viewSeat(g.state, 1, 0).cards).toEqual([null, null]);
    g.expose(1, 0);
    expect(g.lastEvents).toEqual([
      { t: 'show', seat: 1, cards: ['Qs', null] },
      { t: 'show', seat: 2, cards: ['Ts', null] },
      { t: 'show', seat: 0, cards: [null, 'Kd'] },
    ]);
    expect(g.toAct).toBe(0);
    expect(g.state.stage).toBe('betting');
    expect(viewSeat(g.state, null, 0).cards).toEqual([null, 'Kd']);
    expect(viewSeat(g.state, null, 0).handDesc).toBeNull();
    g.act(0, 'fold');
    // An exposed card stays face up after its owner folds.
    expect(viewSeat(g.state, 2, 0).cards).toEqual([null, 'Kd']);
    expect(g.state.log.filter((a) => a.type === 'expose').map((a) => [a.street, a.seat])).toEqual([
      ['preflop', 1],
      ['preflop', 2],
      ['preflop', 0],
    ]);
    g.act(1, 'call').act(2, 'check').checkDown();
    const rec = buildHandRecord(g.state, META);
    expect(viewHandRecord(rec, null).players[0]!.cards).toEqual([null, 'Kd']);
  });

  it('a timeout exposes a uniformly random card', () => {
    const counts = [0, 0];
    for (let seed = 1; seed <= 400; seed++) {
      const g = new Game({ variant: 'faceUp', players: [[0, 1000], [1, 1000]], button: 0, holes: { 0: 'As 2d' } });
      const d = defaultChoice(g.state, 0, seededRandomInt(seed))!;
      expect(d.kind).toBe('expose');
      counts[(d as { cards: number[] }).cards[0]!]!++;
    }
    expect(counts[0]).toBeGreaterThan(150);
    expect(counts[1]).toBeGreaterThan(150);
    const g = new Game({ variant: 'faceUp', players: [[0, 1000], [1, 1000]], button: 0 });
    g.expose(1, 1).forceChoices(() => 0);
    expect(seatOf(g, 0).shown).toEqual([true, false]);
    expect(seatOf(g, 1).shown).toEqual([false, true]);
    expect(g.state.log.filter((a) => a.type === 'expose').map((a) => a.auto)).toEqual([false, true]);
  });

  it('the 7-2 bounty still applies (two hole cards, full deck)', () => {
    const g = new Game({
      variant: 'faceUp',
      players: [[0, 1000], [1, 1000]],
      button: 0,
      holes: { 0: '7h 2c', 1: 'Ks 3d' },
      options: { sevenDeuceBounty: 50 },
    });
    g.expose(0, 0).expose(1, 0).act(0, 100).act(1, 'fold');
    expect(g.ofType('bounty')).toEqual([{ t: 'bounty', seat: 0, amount: 50 }]);
  });
});

describe('Hollywood Hold’em', () => {
  const holly = (fee: number, stacks: number[] = [1000, 1000, 1000]) =>
    new Game({
      variant: 'hollywood',
      players: stacks.map((s, i) => [i, s] as [number, number]),
      button: 0,
      holes: { 0: 'As 2d', 1: 'Ks 3d', 2: 'Qs 4d' },
      board: 'Jc Tc 9h 8h 5s',
      options: { redrawFee: fee },
    });

  it('redraw: fee is dead money in the main pot, new cards from the reshuffled stub', () => {
    const g = holly(20, [1000, 20, 1000]);
    // Seat 1 has 15 left after the small blind: cannot pay 20 and keep a chip.
    expect(g.state.waiting).toEqual({ kind: 'choice', choice: 'redraw', seats: [0, 2] });
    expect(choiceFor(g.state, 0)).toEqual({ kind: 'redraw', count: 0, cost: 20 });
    expect(choiceFor(g.state, 1)).toBeNull();
    expect(applyChoice(g.state, 0, { kind: 'redraw', redraw: 'yes' } as never, keepOrder).ok).toBe(false);
    const deckBefore = g.state.deck.slice();
    g.redraw(2, false).redraw(0, true);
    expect(g.lastEvents).toEqual([{ t: 'redraw', seat: 0, cost: 20 }]);
    const p0 = seatOf(g, 0);
    expect(p0.stack).toBe(980);
    expect(p0.committed).toBe(20);
    expect(p0.bet).toBe(0);
    expect(p0.discarded).toEqual(cards('As 2d'));
    // keepOrder: the stub keeps its order, the returned cards go to its end.
    expect(p0.cards).toEqual(deckBefore.slice(6, 8));
    expect(g.state.deck.slice(g.state.deckPos).slice(-2)).toEqual(cards('As 2d'));
    expect(g.state.pots).toEqual([{ amount: 20, eligible: [0, 1, 2] }]);
    expect(handViewFor(g.state, null).totalPot).toBe(35);
    expect(total(g.state)).toBe(2020);
    expect(g.state.log.find((a) => a.type === 'redraw')).toMatchObject({ street: 'preflop', seat: 0, amount: 20, auto: false });
    // Whoever swapped is public, what they held is not.
    expect(JSON.stringify(handViewFor(g.state, 2))).not.toContain('"As"');
    expect(g.toAct).toBe(0);
    // A fold-out returns the uncalled raise but never the fee.
    g.act(0, 100).act(1, 'fold').act(2, 'fold');
    expect(seatOf(g, 0).stack).toBe(1015);
    expect(seatOf(g, 1).stack).toBe(15);
    expect(seatOf(g, 2).stack).toBe(990);
    const rec = buildHandRecord(g.state, META);
    expect(viewHandRecord(rec, 'p0').players[0]!.discarded).toEqual(cards('As 2d'));
    expect(viewHandRecord(rec, 'p2').players[0]!.discarded).toEqual([]);
  });

  it('the fee goes to the pot winner; random reshuffle conserves every card', () => {
    const g = holly(10);
    g.redraw(0, true, seededRandomInt(3)).redraw(1, true, seededRandomInt(3)).redraw(2, true, seededRandomInt(3));
    expect(g.ofType('redraw').map((e) => e.seat)).toEqual([1, 2, 0]);
    expect(new Set(g.state.deck).size).toBe(52);
    const held = g.state.seats.flatMap((p) => p.cards);
    expect(new Set(held).size).toBe(6);
    for (const c of held) expect(g.state.deck.indexOf(c)).toBeLessThan(g.state.deckPos);
    expect(g.state.deckPos).toBe(6);
    g.checkDown();
    expect(g.state.pots.reduce((a, p) => a + p.amount, 0)).toBe(60);
    expect(g.state.results!.reduce((a, r) => a + r.amount, 0)).toBe(60);
    expect(g.state.seats.reduce((a, p) => a + p.stack, 0)).toBe(3000);
  });

  it('free redraws ask everyone, all-in players too; with nobody able to pay the phase is skipped', () => {
    const g = holly(0, [1000, 1000, 10]);
    expect(seatOf(g, 2).allIn).toBe(true);
    expect(g.state.waiting).toEqual({ kind: 'choice', choice: 'redraw', seats: [0, 1, 2] });
    g.forceChoices();
    expect(g.ofType('redraw')).toHaveLength(0);
    expect(seatOf(g, 0).cards).toEqual(cards('As 2d'));
    const poor = holly(50, [40, 40]);
    expect(poor.state.waiting.kind).toBe('action');
    expect(poor.ofType('choiceAsk')).toHaveLength(0);
  });
});

describe('Red River', () => {
  const rr = (board: string, extra = '') =>
    new Game({
      variant: 'redRiver',
      players: [[0, 1000], [1, 1000]],
      button: 0,
      holes: { 0: 'As Ad', 1: 'Kc Kd' },
      board,
      extra,
      options: { runItTwice: 'always' },
    });

  it('a red river brings another card and another betting round, until a black card', () => {
    const g = rr('2c 7s 9h Ks 3d 4h 5c');
    g.act(0, 'call').act(1, 'check');
    for (let i = 0; i < 3; i++) g.advance().act(1, 'check').act(0, 'check');
    expect(g.state.street).toBe('river');
    expect(g.state.stage).toBe('betting');
    g.advance();
    expect(g.lastEvents).toEqual([{ t: 'street', street: 'red1', board: 0, cards: ['4h'] }]);
    expect(g.toAct).toBe(1);
    g.act(1, 'check').act(0, 'check');
    expect(g.state.stage).toBe('betting');
    g.advance();
    expect(g.lastEvents).toEqual([{ t: 'street', street: 'red2', board: 0, cards: ['5c'] }]);
    g.act(1, 20).act(0, 'call');
    expect(g.state.stage).toBe('showdown');
    g.advance();
    // The extra cards make A-A a wheel (A-2-3-4-5), beating the set of kings.
    expect(g.state.results![0]!.winners).toEqual([{ seat: 0, amount: 60 }]);
    expect(g.state.results![0]!.handDesc).toBe('Straight, Five high');
    expect(g.state.log.some((a) => a.street === 'red2' && a.type === 'bet')).toBe(true);
  });

  it('a black river is plain Hold’em; the chain stops at the cap', () => {
    const black = rr('2c 7s 9h Ks 3c');
    black.act(0, 'call').act(1, 'check');
    for (let i = 0; i < 3; i++) black.advance().act(1, 'check').act(0, 'check');
    expect(black.state.stage).toBe('showdown');
    black.advance();
    expect(black.state.boards[0]).toHaveLength(5);

    const capped = rr('2c 7s 9h Ks 3d 4h 6d 8h', 'Th');
    capped.act(0, 'call').act(1, 'check');
    for (let i = 0; i < 6; i++) {
      expect(capped.state.stage).toBe('betting');
      capped.advance().act(1, 'check').act(0, 'check');
    }
    expect(capped.state.street).toBe('red3');
    expect(capped.state.stage).toBe('showdown');
    capped.advance();
    expect(capped.state.boards[0]).toEqual(cards('2c 7s 9h Ks 3d 4h 6d 8h'));
    expect(capped.state.waiting.kind).toBe('complete');
  });

  it('all-in runout follows the red chain one card per advance; never run twice', () => {
    const g = rr('2c 7s 9h Ks 3d 4h 5c 8d');
    g.act(0, 1000).act(1, 'call');
    expect(g.ofType('ritAsk')).toHaveLength(0);
    expect(g.ofType('ritResult')).toHaveLength(0);
    expect(g.state.faceUp).toBe(true);
    const streets: string[] = [];
    while (g.state.waiting.kind === 'advance') {
      g.advance();
      for (const e of g.ofType('street')) if (!streets.includes(e.street)) streets.push(e.street);
    }
    expect(streets).toEqual(['flop', 'turn', 'river', 'red1', 'red2']);
    expect(g.state.boards).toHaveLength(1);
    expect(g.state.boards[0]).toEqual(cards('2c 7s 9h Ks 3d 4h 5c'));
  });

  it('rabbit hunt follows the red chain', () => {
    const g = rr('2c 7s 9h Ks 3d 4h 5c');
    g.act(0, 'call').act(1, 'check').advance().act(1, 20).act(0, 'fold');
    expect(canRabbitHunt(g.state)).toBe(true);
    const r = rabbitHunt(g.state);
    expect(r.ok && r.events).toEqual([{ t: 'rabbit', cards: cards('Ks 3d 4h 5c') }]);
  });
});

describe('Double Board', () => {
  it('two boards dealt street by street; each pot split per board with side pots and the odd chip', () => {
    const g = new Game({
      variant: 'doubleBoard',
      players: [[0, 101], [1, 1000], [2, 1000]],
      button: 0,
      holes: { 0: 'As Ad', 1: 'Ks Kd', 2: 'Qs Qd' },
      board: ['2c 7h 9d Jc 3s', 'Qh 8c 4d 5h Th'],
      options: { autoMuck: true, runItTwice: 'always' },
    });
    expect(g.state.boards).toEqual([[], []]);
    g.act(0, 101).act(1, 'call').act(2, 'call').advance();
    expect(g.lastEvents.filter((e) => e.t === 'street')).toEqual([
      { t: 'street', street: 'flop', board: 0, cards: cards('2c 7h 9d') },
      { t: 'street', street: 'flop', board: 1, cards: cards('Qh 8c 4d') },
    ]);
    expect(viewSeat(g.state, 2, 2).handDesc).toBe('Pair of Queens · Three of a Kind, Queens');
    g.act(1, 200).act(2, 'call');
    g.advance().act(1, 'check').act(2, 'check');
    g.advance().act(1, 'check').act(2, 'check');
    expect(g.state.boards).toEqual([cards('2c 7h 9d Jc 3s'), cards('Qh 8c 4d 5h Th')]);
    expect(g.state.stage).toBe('showdown');
    g.advance();
    expect(g.ofType('ritAsk')).toHaveLength(0);
    expect(g.ofType('muck')).toHaveLength(0); // everyone can win something
    expect(g.state.results!.map((r) => [r.potIndex, r.board, r.amount, r.winners])).toEqual([
      [0, 0, 152, [{ seat: 0, amount: 152 }]],
      [0, 1, 151, [{ seat: 2, amount: 151 }]],
      [1, 0, 200, [{ seat: 1, amount: 200 }]],
      [1, 1, 200, [{ seat: 2, amount: 200 }]],
    ]);
    expect(g.stacks()).toEqual({ 0: 152, 1: 1000 - 301 + 200, 2: 1000 - 301 + 351 });
    expect(g.state.results![1]!.handDesc).toBe('Three of a Kind, Queens');
    expect(canRabbitHunt(g.state)).toBe(false);
  });

  it('auto-muck only when a hand cannot win a share on either board; a fold-out wins everything', () => {
    const g = new Game({
      variant: 'doubleBoard',
      players: [[0, 1000], [1, 1000], [2, 1000]],
      button: 0,
      holes: { 0: 'As Ad', 1: 'Ks Kd', 2: '6c 6d' },
      board: ['2c 7h 9d Jc 3s', 'Kh 8c 4d 5h Th'],
      options: { autoMuck: true },
    }).checkDown();
    // Seat 1 (first to show) wins board 1, seat 2 loses both and mucks, seat 0 wins board 0.
    expect(g.ofType('muck').map((e) => e.seat)).toEqual([2]);
    expect(g.ofType('show').map((e) => e.seat)).toEqual([1, 0]);
    expect(g.stacks()).toEqual({ 0: 1005, 1: 1005, 2: 990 });

    const fold = new Game({ variant: 'doubleBoard', players: [[0, 1000], [1, 1000]], button: 0 });
    fold.act(0, 'call').act(1, 'check').advance().act(1, 20).act(0, 'fold');
    expect(fold.state.results).toEqual([{ potIndex: 0, board: 0, amount: 20, winners: [{ seat: 1, amount: 20 }], handDesc: null, winningCards: [] }]);
    expect(canRabbitHunt(fold.state)).toBe(false);
    expect(rabbitHunt(fold.state).ok).toBe(false);
  });

  it('all-in runout deals both boards per street', () => {
    const g = new Game({ variant: 'doubleBoard', players: [[0, 100], [1, 100]], button: 0, options: { runItTwice: 'always' } });
    g.act(0, 100).act(1, 'call');
    expect(g.ofType('ritAsk')).toHaveLength(0);
    g.advance();
    expect(g.lastEvents.map((e) => (e.t === 'street' ? `${e.street}:${e.board}` : e.t))).toEqual(['flop:0', 'flop:1']);
    expect(runoutEquity(g.state, seededRandomInt(1))!.reduce((a, e) => a + e.equity, 0)).toBeCloseTo(1, 9);
    g.advanceAll();
    expect(g.state.boards.map((b) => b.length)).toEqual([5, 5]);
    expect(g.state.results!.reduce((a, r) => a + r.amount, 0)).toBe(200);
  });
});

describe('Short Deck', () => {
  it('a flush beats a full house and A-6-7-8-9 is a straight', () => {
    const g = new Game({
      variant: 'shortDeck',
      players: [[0, 1000], [1, 1000], [2, 1000]],
      button: 0,
      holes: { 0: 'Ah 7h', 1: 'Kd Ks', 2: 'As 6d' },
      board: 'Kh Qh 9h Qd 8c',
    }).checkDown();
    expect(g.state.results![0]!.winners).toEqual([{ seat: 0, amount: 30 }]);
    expect(g.state.results![0]!.handDesc).toBe('Flush, Ace high');
    const straight = new Game({
      variant: 'shortDeck',
      players: [[0, 1000], [1, 1000]],
      button: 0,
      holes: { 0: 'As 6d', 1: '7c 7d' },
      board: '7s 8h 9c Kd Jc',
    }).checkDown();
    expect(straight.state.results![0]!.winners).toEqual([{ seat: 0, amount: 20 }]);
    expect(straight.state.results![0]!.handDesc).toBe('Straight, Nine high');
    expect(straight.state.results![0]!.winningCards.sort()).toEqual(cards('As 6d 7s 8h 9c').sort());
  });
});

describe('pot-limit', () => {
  const pl = (stacks: number[] = [1000, 1000, 1000]) =>
    new Game({ players: stacks.map((s, i) => [i, s] as [number, number]), button: 0, options: { betLimit: 'potLimit' } });

  it('the maximum is the pot-sized raise', () => {
    const g = pl();
    expect(g.legal(0)).toEqual({ canCheck: false, callAmount: 10, canRaise: true, minRaiseTo: 20, maxRaiseTo: 35, maxIsAllIn: false });
    expect(g.try(0, { type: 'raise', amount: 36 }).ok).toBe(false);
    g.act(0, 35);
    // Small blind: call 30 into 50, then raise the 80 → to 115.
    expect(g.legal(1)).toMatchObject({ callAmount: 30, minRaiseTo: 60, maxRaiseTo: 115, maxIsAllIn: false });
    g.act(1, 'call').act(2, 'call').advance();
    expect(g.legal(1)).toMatchObject({ canCheck: true, minRaiseTo: 10, maxRaiseTo: 105, maxIsAllIn: false });
    g.act(1, 50);
    expect(g.legal(2)).toMatchObject({ callAmount: 50, minRaiseTo: 100, maxRaiseTo: 50 + 155 + 50 });
    expect(handViewFor(g.state, null).betLimit).toBe('potLimit');
  });

  it('all-in for less is always allowed; the max is never below the min', () => {
    const g = pl([1000, 1000, 30]);
    g.act(0, 35).act(1, 'fold');
    expect(g.legal(2)).toEqual({ canCheck: false, callAmount: 20, canRaise: false, minRaiseTo: 0, maxRaiseTo: 0, maxIsAllIn: false });
    const h = pl([1000, 1000, 1000]);
    h.act(0, 'call').act(1, 'call').act(2, 'check').advance();
    // Pot 30, minimum bet 10, maximum 30.
    expect(h.legal(1)).toMatchObject({ minRaiseTo: 10, maxRaiseTo: 30 });
    const short = pl([1000, 1000, 25]);
    short.act(0, 'call').act(1, 'call');
    expect(short.legal(2)).toMatchObject({ canRaise: true, minRaiseTo: 20, maxRaiseTo: 25, maxIsAllIn: true });
    expect(pl().legal(0)!.maxIsAllIn).toBe(false);
    expect(new Game({ players: [[0, 1000], [1, 1000]], button: 0 }).legal(0)!.maxIsAllIn).toBe(true);
  });
});

describe('run it twice guard', () => {
  it('Big O with nine players lacks the cards to run twice; with eight it can', () => {
    for (const [n, twice] of [
      [9, false],
      [8, true],
    ] as const) {
      const r = startHand(
        input('bigO', n, {
          deck: shuffleDeck(seededRandomInt(n)),
          players: Array.from({ length: n }, (_, i) => ({ seat: i, playerId: `p${i}`, stack: 10 })),
          blinds: { sb: 5, bb: 10, ante: 10, anteType: 'classic' },
          options: { runItTwice: 'always', autoMuck: false, sevenDeuceBounty: 0 },
        }),
      );
      expect(r.state.runout).toBe(true);
      expect(r.state.runTwice).toBe(twice);
      expect(r.events.some((e) => e.t === 'ritResult')).toBe(twice);
      let s = r.state;
      while (s.waiting.kind === 'advance') {
        const x = advance(s);
        if (!x.ok) throw new Error(x.error);
        s = x.state;
      }
      expect(s.waiting.kind).toBe('complete');
    }
  });
});

describe('7-2 bounty only with two hole cards from the full deck', () => {
  it('not in Pineapple, even holding 7-2 after the discard', () => {
    const g = new Game({
      variant: 'pineapple',
      players: [[0, 1000], [1, 1000]],
      button: 0,
      holes: { 0: '7h 2c Kd' },
      options: { sevenDeuceBounty: 50 },
    });
    g.act(0, 100).act(1, 'fold');
    expect(g.ofType('bounty')).toHaveLength(0);
  });
});

describe('showing cards after the hand', () => {
  it('any number of cards, one at a time or all', () => {
    const g = new Game({ variant: 'omaha', players: [[0, 1000], [1, 1000]], button: 0, holes: { 0: 'As Ad Ks Kd' } });
    g.act(0, 'fold');
    expect(showCards(g.state, 0, 4)).toMatchObject({ ok: false, code: 'illegal_action' });
    expect(showCards(g.state, 0, -1)).toMatchObject({ ok: false, code: 'illegal_action' });
    g.show(0, 3);
    expect(g.lastEvents).toEqual([{ t: 'show', seat: 0, cards: [null, null, null, 'Kd'] }]);
    expect(viewSeat(g.state, null, 0).cards).toEqual([null, null, null, 'Kd']);
    g.show(0, 'all');
    expect(viewSeat(g.state, null, 0).cards).toEqual(cards('As Ad Ks Kd'));
    expect(showCards(g.state, 0, 'all').ok).toBe(false);
  });
});

describe('records', () => {
  it('old stored records (no variant, two-card tuples, no discards) are still viewable as Hold’em', () => {
    const g = new Game({ players: [[0, 1000], [1, 1000]], button: 0, holes: { 0: 'As Ad', 1: 'Ks Kd' } }).checkDown();
    const rec = buildHandRecord(g.state, META) as Partial<StoredHandRecord> & Record<string, unknown>;
    const old = JSON.parse(JSON.stringify(rec)) as Record<string, unknown> & { players: Record<string, unknown>[] };
    delete old.variant;
    for (const p of old.players) {
      delete p.discarded;
      delete p.discardedHole;
    }
    const v = viewHandRecord(old as unknown as StoredHandRecord, 'p0');
    expect(v.variant).toBe('holdem');
    expect(v.players.map((p) => p.discarded)).toEqual([[], []]);
    expect(v.players[0]!.cards).toEqual(cards('As Ad'));
    expect(summarizeHand(old as unknown as StoredHandRecord, 'p1')).toMatchObject({ variant: 'holdem', yourCards: cards('Ks Kd') });
  });
});

describe('upgradeHandState', () => {
  /** What a version-1 engine stored for this (Hold'em) state. */
  function toV1(s: HandState): unknown {
    const o = JSON.parse(JSON.stringify(s)) as Record<string, unknown> & { seats: Record<string, unknown>[]; options: Record<string, unknown> };
    o.v = 1;
    for (const k of ['variant', 'faceUp', 'discardDone', 'choice']) delete o[k];
    delete o.options.betLimit;
    delete o.options.redrawFee;
    for (const p of o.seats) {
      delete p.fee;
      delete p.discarded;
    }
    return o;
  }

  it('continues a stored version-1 hand exactly like the current engine', () => {
    const g = new Game({ players: [[0, 1000], [1, 1000], [2, 1000]], button: 0 });
    g.act(0, 30).act(1, 'call').act(2, 'call').advance();
    const up = upgradeHandState(toV1(g.state));
    expect(up).toEqual(g.state);
    const next = applyAction(up, 1, { type: 'raise', amount: 50 });
    expect(next).toEqual(applyAction(g.state, 1, { type: 'raise', amount: 50 }));
  });

  it('a version-1 runout had its hands face up already', () => {
    const g = new Game({ players: [[0, 100], [1, 100]], button: 0, options: { runItTwice: 'ask' } });
    g.act(0, 100).act(1, 'call');
    const up = upgradeHandState(toV1(g.state));
    expect(up.faceUp).toBe(true);
    expect(up).toEqual(g.state);
  });

  it('returns current states unchanged and rejects anything else', () => {
    const g = new Game({ variant: 'omaha', players: [[0, 100], [1, 100]], button: 0 });
    expect(upgradeHandState(g.state)).toBe(g.state);
    expect(() => upgradeHandState(null)).toThrow();
    expect(() => upgradeHandState({ v: 9 })).toThrow();
  });
});

describe('choice API', () => {
  it('rejects decisions outside a choice phase and from seats that are not asked', () => {
    const g = new Game({ players: [[0, 1000], [1, 1000]], button: 0 });
    expect(applyChoice(g.state, 0, { kind: 'redraw', redraw: true }, keepOrder)).toMatchObject({ ok: false, code: 'not_allowed' });
    expect(forceChoices(g.state, keepOrder)).toMatchObject({ ok: false, code: 'not_allowed' });
    expect(choiceFor(g.state, 0)).toBeNull();
    const h = new Game({ variant: 'faceUp', players: [[0, 1000], [1, 1000]], button: 0 });
    expect(applyChoice(h.state, 5, { kind: 'expose', cards: [0] }, keepOrder)).toMatchObject({ ok: false, code: 'not_allowed' });
    const before = JSON.stringify(h.state);
    const r = forceChoices(h.state, keepOrder);
    expect(JSON.stringify(h.state)).toBe(before);
    expect(r.ok && r.state.seq).toBe(h.state.seq + 1);
  });

  it('every card stays accounted for through discards and redraws', () => {
    for (const variant of ['irish', 'hollywood'] as const) {
      const g = new Game({ variant, players: [[0, 1000], [1, 1000], [2, 1000]], button: 0, deck: shuffleDeck(seededRandomInt(4), 'full') });
      if (variant === 'hollywood') g.redraw(0, true).redraw(1, true).redraw(2, false);
      g.checkDown();
      if (g.state.waiting.kind === 'choice') g.forceChoices();
      g.checkDown();
      const all = [...g.state.seats.flatMap((p) => [...p.cards, ...p.discarded]), ...g.state.boards.flat(), ...g.state.deck.slice(g.state.deckPos)];
      if (variant === 'irish') expect(new Set(all).size).toBe(52);
      expect(new Set(g.state.deck)).toEqual(new Set(createDeck()));
    }
  });
});

describe('views never leak', () => {
  it('pending decisions and discards stay private', () => {
    const g = new Game({ variant: 'crazyPineapple', players: [[0, 1000], [1, 1000]], button: 0, holes: { 0: 'As Ad 2c', 1: 'Ks Kd 3c' } });
    g.act(0, 'call').act(1, 'check').advance().act(1, 'check').act(0, 'check');
    g.discard(0, 2);
    for (const viewer of [null, 1]) {
      const json = JSON.stringify(handViewFor(g.state, viewer));
      expect(json).not.toContain('"As"');
      expect(json).not.toContain('"2c"');
    }
    g.discard(1, 2);
    expect(JSON.stringify(handViewFor(g.state, 1))).not.toContain('"2c"');
    expect(handViewFor(g.state, 0).seats[0]!.cards).toEqual(cards('As Ad'));
    expect(JSON.stringify(g.events)).not.toContain('"2c"');
  });
});
