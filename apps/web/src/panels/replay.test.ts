import type { HandRecord } from '@pwf/shared';
import { describe, expect, it } from 'vitest';
import { buildFrames, describeAction } from './replay';

const record: HandRecord = {
  n: 1,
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
    { seat: 0, playerId: 'a', name: 'A', startStack: 1000, endStack: 1200, cards: ['As', 'Ah'] },
    { seat: 1, playerId: 'b', name: 'B', startStack: 200, endStack: 0, cards: ['2c', '7d'] },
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

describe('hand replay frames', () => {
  it('returns the uncalled part of a bet when the round ends', () => {
    const frames = buildFrames(record);
    const showdown = frames[5]!;
    expect(showdown.pot).toBe(400);
    expect(showdown.seats.map((s) => s.stack)).toEqual([800, 0]);
    expect(showdown.seats[0]!.allIn).toBe(false);
    for (const f of frames.slice(0, -1)) {
      expect(f.pot + f.seats.reduce((sum, s) => sum + s.stack + s.bet, 0)).toBe(1200);
    }
  });

  it('marks only betting actions as all-in', () => {
    expect(describeAction(record.actions[3]!, String)).toBe('calls 180 (all-in)');
    expect(describeAction(record.actions[4]!, String)).toBe('shows');
  });
});
