import type { HandRecord } from '@pwf/shared';
import { describe, expect, it } from 'vitest';
import { handDoubleBoard, handHollywood, handIrish, handRedRiver } from './dev/fixtures';
import { buildFrames, describeAction, recordRules, streetCards, streetLabel } from './replay';
import type { ReplayFrame } from './replay';

const record: HandRecord = {
  n: 1,
  variant: 'holdem',
  startedAt: 0,
  endedAt: 0,
  level: 1,
  sb: 10,
  bb: 20,
  ante: 0,
  buttonSeat: 0,
  sbSeat: 0,
  bbSeat: 1,
  players: [
    { seat: 0, playerId: 'a', name: 'A', startStack: 1000, endStack: 1200, cards: ['As', 'Ah'], discarded: [] },
    { seat: 1, playerId: 'b', name: 'B', startStack: 200, endStack: 0, cards: ['2c', '7d'], discarded: [] },
  ],
  actions: [
    { street: 'preflop', seat: 0, type: 'sb', amount: 10, to: 10, allIn: false, auto: false },
    { street: 'preflop', seat: 1, type: 'bb', amount: 20, to: 20, allIn: false, auto: false },
    { street: 'preflop', seat: 0, type: 'raise', amount: 990, to: 1000, allIn: true, auto: false },
    { street: 'preflop', seat: 1, type: 'call', amount: 180, to: 200, allIn: true, auto: false },
    { street: 'showdown', seat: 1, type: 'show', amount: 0, to: 0, allIn: true, auto: false },
    { street: 'showdown', seat: 0, type: 'show', amount: 0, to: 0, allIn: false, auto: false },
  ],
  boards: [['Kd', 'Qd', '3s', '4h', '9c']],
  rabbit: null,
  totalPot: 400,
  results: [{ potIndex: 0, board: 0, amount: 400, winners: [{ seat: 0, amount: 400 }], handDesc: 'Pair of Aces', winningCards: [] }],
};

/** Chips never appear or vanish between the deal and the result. */
function expectChipsKept(r: HandRecord, frames: ReplayFrame[]) {
  const total = r.players.reduce((sum, p) => sum + p.startStack, 0);
  for (const f of frames.slice(0, -1)) {
    expect(f.pot + f.seats.reduce((sum, s) => sum + s.stack + s.bet, 0)).toBe(total);
  }
}

const seat = (f: ReplayFrame, n: number) => f.seats.find((s) => s.seat === n)!;
const frameAfter = (r: HandRecord, type: string) => r.actions.findIndex((a) => a.type === type) + 1;

describe('hand replay frames', () => {
  it('returns the uncalled part of a bet when the round ends', () => {
    const frames = buildFrames(record);
    const showdown = frames[5]!;
    expect(showdown.pot).toBe(400);
    expect(showdown.seats.map((s) => s.stack)).toEqual([800, 0]);
    expect(showdown.seats[0]!.allIn).toBe(false);
    expectChipsKept(record, frames);
  });

  it('marks only betting actions as all-in', () => {
    expect(describeAction(record.actions[3]!, String)).toBe('calls 180 (all-in)');
    expect(describeAction(record.actions[4]!, String)).toBe('shows');
  });

  it('plays records from before variants as Texas Hold’em', () => {
    const { variant: _, ...rest } = record;
    const old = { ...rest, players: record.players.map(({ discarded: __, ...p }) => p) } as unknown as HandRecord;
    expect(recordRules(old).id).toBe('holdem');
    const frames = buildFrames(old);
    expect(frames[0]!.seats[0]!.cards).toEqual(['As', 'Ah']);
    expect(frames[0]!.seats[0]!.discarded).toEqual([]);
  });

  it('holds four cards until the Irish discard, then shows what the viewer threw away', () => {
    const frames = buildFrames(handIrish);
    expect(seat(frames[0]!, 0).cards).toEqual(['Ah', 'Kh', '7c', '2d']);
    expect(seat(frames[0]!, 1).cards).toEqual(['Qs', 'Qd', null, null]);
    expect(seat(frames[0]!, 4)).toMatchObject({ cards: null, held: 4 });

    const after = frames[frameAfter(handIrish, 'discard') + 2]!; // the last of the three discards
    expect(seat(after, 0)).toMatchObject({ cards: ['Ah', 'Kh'], discarded: ['7c', '2d'], held: 2 });
    expect(seat(after, 4)).toMatchObject({ cards: null, held: 2, discarded: [] });
    expect(describeAction(handIrish.actions[10]!, String, recordRules(handIrish))).toBe('throws 2 cards away');
    expectChipsKept(handIrish, frames);
    expect(frames.at(-1)!.seats.map((s) => s.stack)).toEqual([4440, 0, 660]);
  });

  it('puts the trade-in fee in the pot and swaps the viewer’s cards', () => {
    const frames = buildFrames(handHollywood);
    expect(seat(frames[0]!, 0).cards).toEqual(['7h', '2c']);
    const traded = frames[frameAfter(handHollywood, 'redraw')]!;
    expect(seat(traded, 0)).toMatchObject({ cards: ['8d', '8s'], discarded: ['7h', '2c'], stack: 1970 });
    expect(traded.pot).toBe(30);
    expect(describeAction(handHollywood.actions[2]!, String, recordRules(handHollywood))).toBe('trades in for 30');
    expectChipsKept(handHollywood, frames);
  });

  it('deals the Red River card on its own street', () => {
    const frames = buildFrames(handRedRiver);
    const red = frames[handRedRiver.actions.findIndex((a) => a.street === 'red1') + 1]!;
    expect(red.street).toBe('red1');
    expect(red.boards[0]).toHaveLength(6);
    expect(streetLabel('red1')).toBe('Red river');
    expect(streetCards(handRedRiver.boards, 'red1')).toEqual([['7s']]);
    expectChipsKept(handRedRiver, frames);
  });

  it('shows both Double Board boards from the flop on', () => {
    const frames = buildFrames(handDoubleBoard);
    const flop = frames[handDoubleBoard.actions.findIndex((a) => a.street === 'flop') + 1]!;
    expect(flop.boards).toEqual([
      ['Js', '9d', '2h'],
      ['Ac', 'Td', '4s'],
    ]);
    expect(streetCards(handDoubleBoard.boards, 'turn')).toEqual([['6c'], ['4d']]);
    expectChipsKept(handDoubleBoard, frames);
  });
});
