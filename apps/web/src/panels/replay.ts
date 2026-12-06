import { VARIANTS, boardSizeAt, streetName, variantRules } from '@pwf/shared';
import type { Card, HandRecord, HandRecordAction, VariantRules } from '@pwf/shared';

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
  /**
   * The hole cards held at this point (null = face down), or null when they
   * were never seen; `held` says how many there are then.
   */
  cards: (Card | null)[] | null;
  held: number;
  /** The viewer's own cards thrown away or traded in so far. */
  discarded: Card[];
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

const BET_TYPES = new Set<HandRecordAction['type']>(['sb', 'bb', 'bet', 'raise', 'call']);

/** The game a record was played as. Records from before variants existed are Hold'em. */
export function recordRules(record: HandRecord): VariantRules {
  return variantRules(record.variant);
}

/**
 * Rebuild every intermediate table state of a hand from its starting stacks and
 * action list. Frame 0 is the deal, then one frame per action, then a final
 * frame with end stacks and the full board(s).
 *
 * The record keeps the cards each player ended with. Before a discard the
 * player also held the cards they threw away (known only for the viewer, face
 * down for everyone else); before a trade-in the viewer held their old cards.
 */
export function buildFrames(record: HandRecord): ReplayFrame[] {
  const rules = recordRules(record);
  const thrown = rules.discard?.count ?? 0;
  const ends = new Map(record.players.map((p) => [p.seat, p]));
  const seats: ReplaySeat[] = [...record.players]
    .sort((a, b) => a.seat - b.seat)
    .map((p) => {
      // Records kept before discards existed have no `discarded`.
      const discarded = p.discarded ?? [];
      let cards = p.cards;
      if (rules.redraw && discarded.length > 0) cards = discarded;
      else if (thrown > 0 && cards) cards = [...cards, ...(discarded.length > 0 ? discarded : Array<null>(thrown).fill(null))];
      return {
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
        cards,
        held: rules.holeCards,
        discarded: [],
        last: null,
      };
    });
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
      boardCount = Math.max(boardCount, a.street === 'showdown' ? 5 : boardSizeAt(a.street));
    }
    const s = bySeat.get(a.seat);
    if (s) {
      const end = ends.get(a.seat);
      if (a.type === 'ante' || a.type === 'redraw') {
        // Antes and trade-in fees go straight into the pot.
        s.stack -= a.amount;
        pot += a.amount;
        if (a.type === 'redraw' && end) {
          s.cards = end.cards;
          s.discarded = end.discarded ?? [];
        }
      } else if (a.type === 'discard') {
        s.held = rules.holeCards - thrown;
        s.cards = end?.cards ?? null;
        s.discarded = end?.discarded ?? [];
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

/** e.g. "raises to 600 (all-in)". `rules` says how many cards a discard or an exposed card involves. */
export function describeAction(a: HandRecordAction, fmt: (n: number) => string, rules: VariantRules = VARIANTS.holdem): string {
  let text = '';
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
    case 'discard': {
      const n = rules.discard?.count ?? 1;
      text = `throws ${n === 1 ? 'a card' : `${n} cards`} away`;
      break;
    }
    case 'expose':
      text = rules.expose > 1 ? `turns ${rules.expose} cards face up` : 'turns a card face up';
      break;
    case 'redraw':
      text = a.amount > 0 ? `trades in for ${fmt(a.amount)}` : 'trades in';
      break;
  }
  if (wentAllIn(a)) text += ' (all-in)';
  if (a.auto) text += ' · auto';
  return text;
}

export function streetLabel(street: ReplayStreet): string {
  if (street === 'start') return 'Deal';
  if (street === 'showdown') return 'Showdown';
  if (street === 'result') return 'Result';
  return streetName(street);
}

/** The community cards that came out with `street`, per board: the flop's three, then one at a time. */
export function streetCards(boards: Card[][], street: ReplayStreet): Card[][] {
  if (street === 'start' || street === 'showdown' || street === 'result' || street === 'preflop') return [];
  const size = boardSizeAt(street);
  return boards.map((b) => b.slice(street === 'flop' ? 0 : size - 1, size)).filter((c) => c.length > 0);
}

/** Pot names as players say them: main pot, side pot 1, side pot 2 … */
export function potName(potIndex: number, potCount: number): string {
  if (potCount <= 1) return 'Pot';
  return potIndex === 0 ? 'Main pot' : `Side pot ${potIndex}`;
}
