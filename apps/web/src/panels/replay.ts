import type { Card, HandRecord, HandRecordAction } from '@pwf/shared';

export type ReplayStreet = HandRecordAction['street'] | 'start' | 'result';

export interface ReplaySeat {
  seat: number;
  playerId: string;
  name: string;
  startStack: number;
  stack: number;
  /** Chips in front of the player in the current betting round. */
  bet: number;
  folded: boolean;
  allIn: boolean;
  shown: boolean;
  mucked: boolean;
  cards: [Card | null, Card | null] | null;
  /** The player's latest action in this betting round. */
  last: HandRecordAction | null;
}

export interface ReplayFrame {
  /** Index into record.actions of the action just applied; null for the start and result frames. */
  actionIndex: number | null;
  street: ReplayStreet;
  seats: ReplaySeat[];
  /** Chips collected into the middle from finished rounds and antes. */
  pot: number;
  /** Board cards visible so far, per board. */
  boards: Card[][];
  final: boolean;
}

const BOARD_AT: Record<HandRecordAction['street'], number> = { preflop: 0, flop: 3, turn: 4, river: 5, showdown: 5 };

const BET_TYPES = new Set<HandRecordAction['type']>(['sb', 'bb', 'bet', 'raise', 'call']);

/**
 * Rebuild every intermediate table state of a hand from its starting stacks and
 * action list. Frame 0 is the deal, then one frame per action, then a final
 * frame with end stacks and the full board(s).
 */
export function buildFrames(record: HandRecord): ReplayFrame[] {
  const seats: ReplaySeat[] = [...record.players]
    .sort((a, b) => a.seat - b.seat)
    .map((p) => ({
      seat: p.seat,
      playerId: p.playerId,
      name: p.name,
      startStack: p.startStack,
      stack: p.startStack,
      bet: 0,
      folded: false,
      allIn: false,
      shown: false,
      mucked: false,
      cards: p.cards,
      last: null,
    }));
  const bySeat = new Map(seats.map((s) => [s.seat, s]));
  const fullBoards = record.boards.length > 0 ? record.boards : [[]];
  let pot = 0;
  let street: ReplayStreet = 'preflop';
  let boardCount = 0;

  const snapshot = (actionIndex: number | null, label: ReplayStreet, final = false): ReplayFrame => ({
    actionIndex,
    street: label,
    seats: seats.map((s) => ({ ...s })),
    pot,
    boards: fullBoards.map((b) => b.slice(0, boardCount)),
    final,
  });

  const collect = () => {
    // Like the server, hand back the part of the highest bet nobody matched.
    const byBet = [...seats].sort((a, b) => b.bet - a.bet);
    const top = byBet[0];
    const second = byBet[1]?.bet ?? 0;
    if (top && top.bet > second) {
      top.stack += top.bet - second;
      top.bet = second;
      if (top.stack > 0) top.allIn = false;
    }
    for (const s of seats) {
      pot += s.bet;
      s.bet = 0;
      s.last = null;
    }
  };

  const frames: ReplayFrame[] = [snapshot(null, 'start')];

  record.actions.forEach((a, i) => {
    if (a.street !== street) {
      collect();
      street = a.street;
      boardCount = Math.max(boardCount, BOARD_AT[a.street]);
    }
    const s = bySeat.get(a.seat);
    if (s) {
      if (a.type === 'ante') {
        s.stack -= a.amount;
        pot += a.amount;
      } else if (BET_TYPES.has(a.type)) {
        s.stack -= a.amount;
        s.bet = Math.max(a.to, s.bet + a.amount);
      } else if (a.type === 'fold') {
        s.folded = true;
      } else if (a.type === 'show') {
        s.shown = true;
      } else if (a.type === 'muck') {
        s.mucked = true;
      }
      if (a.allIn || (BET_TYPES.has(a.type) && s.stack <= 0)) s.allIn = true;
      if (a.type !== 'ante') s.last = a;
    }
    frames.push(snapshot(i, street));
  });

  // Results: everything collected, whole board out, final stacks.
  collect();
  boardCount = Math.max(...fullBoards.map((b) => b.length), boardCount);
  const endStacks = new Map(record.players.map((p) => [p.seat, p.endStack]));
  for (const s of seats) s.stack = endStacks.get(s.seat) ?? s.stack;
  pot = record.totalPot;
  frames.push(snapshot(null, 'result', true));
  return frames;
}

/** The action put the player all-in (show/muck entries also carry the flag, but say nothing new). */
export function wentAllIn(a: HandRecordAction): boolean {
  return a.allIn && BET_TYPES.has(a.type);
}

export function describeAction(a: HandRecordAction, fmt: (n: number) => string): string {
  let text: string;
  switch (a.type) {
    case 'ante':
      text = `posts ante ${fmt(a.amount)}`;
      break;
    case 'sb':
      text = `posts small blind ${fmt(a.amount)}`;
      break;
    case 'bb':
      text = `posts big blind ${fmt(a.amount)}`;
      break;
    case 'fold':
      text = 'folds';
      break;
    case 'check':
      text = 'checks';
      break;
    case 'call':
      text = `calls ${fmt(a.amount)}`;
      break;
    case 'bet':
      text = `bets ${fmt(a.to)}`;
      break;
    case 'raise':
      text = `raises to ${fmt(a.to)}`;
      break;
    case 'show':
      text = 'shows';
      break;
    case 'muck':
      text = 'mucks';
      break;
  }
  if (wentAllIn(a)) text += ' (all-in)';
  if (a.auto) text += ' · auto';
  return text;
}

export const STREET_LABEL: Record<ReplayStreet, string> = {
  start: 'Deal',
  preflop: 'Preflop',
  flop: 'Flop',
  turn: 'Turn',
  river: 'River',
  showdown: 'Showdown',
  result: 'Result',
};

/** Pot names as players say them: main pot, side pot 1, side pot 2 … */
export function potName(potIndex: number, potCount: number): string {
  if (potCount <= 1) return 'Pot';
  return potIndex === 0 ? 'Main pot' : `Side pot ${potIndex}`;
}
