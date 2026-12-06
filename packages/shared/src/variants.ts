/**
 * The games the table can deal: Texas Hold'em and its variants.
 *
 * Every variant is described twice: as data the engine, the room and the bots
 * read (`holeCards`, `discard`, …), and in plain words for the players
 * (`tagline`, `rules`). The host picks which ones are in play with
 * `settings.variants` and `settings.variantHands`.
 */
import type { Street } from './protocol';

/** In the order they are offered to the host. */
export const VARIANT_IDS = [
  'holdem',
  'omaha',
  'crazyPineapple',
  'redRiver',
  'irish',
  'faceUp',
  'hollywood',
  'pineapple',
  'lazyPineapple',
  'bigO',
  'shortDeck',
  'doubleBoard',
] as const;

export type VariantId = (typeof VARIANT_IDS)[number];

/** The most extra community cards a red river can bring (an eight-card board). */
export const RED_RIVER_MAX_EXTRA = 3;

export interface VariantRules {
  id: VariantId;
  /** e.g. "Crazy Pineapple". */
  name: string;
  /** One line that says what makes it different. */
  tagline: string;
  /** How it differs from Texas Hold'em, one short sentence per entry, for the rules card. */
  rules: string[];

  /** Hole cards dealt to every player. */
  holeCards: number;
  /**
   * How hole cards count at showdown.
   * 'any': the best five of hole cards and board together (Hold'em).
   * 'exactlyTwo': exactly two hole cards and exactly three board cards (Omaha).
   * 'upToTwo': at most two of the hole cards (Lazy Pineapple).
   */
  holeUse: 'any' | 'exactlyTwo' | 'upToTwo';
  /**
   * Every player still in the hand throws `count` hole cards away, face down,
   * once the betting round of `after` is over (before the next street is
   * dealt). Players who are all-in discard too.
   */
  discard: { after: 'preflop' | 'flop'; count: number } | null;
  /** Hole cards every player must turn face up before the first betting round. 0 = none. */
  expose: number;
  /**
   * Before the first betting round every player may shuffle all their hole
   * cards back into the deck and get new ones, for `settings.redrawFeeBB` big
   * blinds paid into the pot.
   */
  redraw: boolean;
  /**
   * While the last community card is red (a heart or a diamond) another one is
   * dealt, with another betting round, up to `RED_RIVER_MAX_EXTRA` extra cards.
   */
  redRiver: boolean;
  /** 'short': 36 cards, no deuces to fives; a flush beats a full house and A-6-7-8-9 is a straight. */
  deck: 'full' | 'short';
  /** 2: two boards are dealt side by side and each one wins half of every pot. */
  boards: 1 | 2;
  /** Whether running it twice is possible in this variant. */
  runItTwice: boolean;
  /** Most players one deck can serve. With more players dealt in, the hand is played as Texas Hold'em instead. */
  maxPlayers: number;
}

const BASE = {
  holeCards: 2,
  holeUse: 'any',
  discard: null,
  expose: 0,
  redraw: false,
  redRiver: false,
  deck: 'full',
  boards: 1,
  runItTwice: true,
  maxPlayers: 10,
} as const satisfies Partial<VariantRules>;

export const VARIANTS: Readonly<Record<VariantId, VariantRules>> = {
  holdem: {
    ...BASE,
    id: 'holdem',
    name: 'Texas Hold’em',
    tagline: 'Two hole cards, five on the board. The classic.',
    rules: [
      'Everyone gets two hole cards.',
      'Five community cards come in three steps: the flop (three cards), the turn and the river, with a betting round before each and one after.',
      'Your hand is the best five cards out of your two and the five on the board. You may use both, one or neither of your own.',
    ],
  },
  omaha: {
    ...BASE,
    id: 'omaha',
    name: 'Omaha',
    tagline: 'Four hole cards, and you must use exactly two.',
    holeCards: 4,
    holeUse: 'exactlyTwo',
    rules: [
      'Everyone gets four hole cards instead of two.',
      'Your hand must use exactly two of your hole cards and exactly three from the board. No more, no fewer.',
      'So four hearts on the board are a flush only if you hold two hearts, and four to a straight on the board needs two of your cards to finish it.',
      'Hands run much stronger than in Hold’em: one pair rarely wins, and the best possible hand matters.',
      'Omaha is traditionally played pot-limit. The host can switch the betting to pot-limit in the settings.',
    ],
  },
  crazyPineapple: {
    ...BASE,
    id: 'crazyPineapple',
    name: 'Crazy Pineapple',
    tagline: 'Three hole cards. Throw one away after the flop.',
    holeCards: 3,
    discard: { after: 'flop', count: 1 },
    rules: [
      'Everyone gets three hole cards.',
      'You bet before the flop and on the flop with all three.',
      'When the flop betting is over, everyone still in the hand throws one card away, face down. Everybody chooses at the same time.',
      'From the turn on it is Hold’em with your two remaining cards.',
    ],
  },
  redRiver: {
    ...BASE,
    id: 'redRiver',
    name: 'Red River',
    tagline: 'A red river brings another card and another round of betting.',
    redRiver: true,
    runItTwice: false,
    rules: [
      'Plays like Hold’em up to the river.',
      'If the river is a heart or a diamond, the river betting round is followed by another community card and another betting round.',
      `That repeats for as long as the newest card is red, for at most ${RED_RIVER_MAX_EXTRA} extra cards. A black card ends it.`,
      'Your hand is the best five cards out of your two and every card on the board.',
      'Hands are never run twice in this game.',
    ],
  },
  irish: {
    ...BASE,
    id: 'irish',
    name: 'Irish Poker',
    tagline: 'Starts like Omaha, ends like Hold’em: discard two after the flop.',
    holeCards: 4,
    discard: { after: 'flop', count: 2 },
    rules: [
      'Everyone gets four hole cards.',
      'You bet before the flop and on the flop with all four.',
      'When the flop betting is over, everyone still in the hand throws two cards away, face down. Everybody chooses at the same time.',
      'From the turn on it is Hold’em with your two remaining cards: at showdown you may use both, one or neither.',
    ],
  },
  faceUp: {
    ...BASE,
    id: 'faceUp',
    name: 'Face-Up Hold’em',
    tagline: 'Everyone has to turn one hole card face up.',
    expose: 1,
    rules: [
      'Everyone gets two hole cards, as in Hold’em.',
      'Before the first bet, every player picks one of their two cards to turn face up for the whole table.',
      'Everybody chooses at the same time and the cards are turned over together. If you run out of time, one is picked for you at random.',
      'The card stays face up for the rest of the hand. Everything else is Hold’em.',
    ],
  },
  hollywood: {
    ...BASE,
    id: 'hollywood',
    name: 'Hollywood Hold’em',
    tagline: 'Don’t like your cards? Shuffle them back in and get two new ones.',
    redraw: true,
    rules: [
      'Everyone gets two hole cards, as in Hold’em.',
      'Before the first bet, every player decides to keep their cards or trade both of them in. It is both or neither.',
      'Everybody decides at the same time. The cards that were traded in are shuffled back into the deck, then those players are dealt two new ones.',
      'Trading in costs a fee that goes into the pot (the host sets it; it can be free). You can only do it once a hand, and everyone sees who did.',
      'After that it is Hold’em.',
    ],
  },
  pineapple: {
    ...BASE,
    id: 'pineapple',
    name: 'Pineapple',
    tagline: 'Three hole cards. Throw one away before the flop.',
    holeCards: 3,
    discard: { after: 'preflop', count: 1 },
    rules: [
      'Everyone gets three hole cards.',
      'You bet before the flop with all three.',
      'When that betting is over, everyone still in the hand throws one card away, face down, before the flop is dealt.',
      'From the flop on it is Hold’em with your two remaining cards.',
    ],
  },
  lazyPineapple: {
    ...BASE,
    id: 'lazyPineapple',
    name: 'Lazy Pineapple',
    tagline: 'Three hole cards, kept to the end. Play your best two.',
    holeCards: 3,
    holeUse: 'upToTwo',
    rules: [
      'Everyone gets three hole cards and keeps all three for the whole hand. Nobody discards.',
      'At showdown your hand may use at most two of your three hole cards, together with the board.',
      'In effect you choose which card to throw away only once all five community cards are out.',
      'Also known as Tahoe.',
    ],
  },
  bigO: {
    ...BASE,
    id: 'bigO',
    name: 'Big O',
    tagline: 'Omaha with five hole cards.',
    holeCards: 5,
    holeUse: 'exactlyTwo',
    maxPlayers: 9,
    rules: [
      'Everyone gets five hole cards.',
      'As in Omaha, your hand must use exactly two of your hole cards and exactly three from the board.',
      'With five cards each, very strong hands are common: draw to the best possible hand.',
      'At most nine players can be dealt in. With ten, the hand is played as Texas Hold’em.',
    ],
  },
  shortDeck: {
    ...BASE,
    id: 'shortDeck',
    name: 'Short Deck',
    tagline: 'No deuces to fives. A flush beats a full house.',
    deck: 'short',
    rules: [
      'Played with 36 cards: every 2, 3, 4 and 5 is taken out of the deck.',
      'A flush beats a full house, because flushes are harder to make with fewer cards of each suit.',
      'The ace can still be low: A-6-7-8-9 is the lowest straight.',
      'Everything else is Hold’em. Pairs, sets and straights come up far more often.',
      'Also known as Six Plus Hold’em.',
    ],
  },
  doubleBoard: {
    ...BASE,
    id: 'doubleBoard',
    name: 'Double Board',
    tagline: 'Two boards, one pot: each board wins half.',
    boards: 2,
    runItTwice: false,
    rules: [
      'Everyone gets two hole cards, as in Hold’em.',
      'Two separate boards are dealt side by side: two flops, two turns and two rivers. Each betting round is for both.',
      'At showdown half of each pot goes to the best hand on the first board and half to the best hand on the second.',
      'Your two hole cards play on both boards. Win both and you take everything.',
      'If everyone else folds, you win the whole pot.',
    ],
  },
};

/** Every variant, in the order they are offered to the host. */
export const VARIANT_LIST: readonly VariantRules[] = VARIANT_IDS.map((id) => VARIANTS[id]);

export function isVariantId(value: unknown): value is VariantId {
  return typeof value === 'string' && (VARIANT_IDS as readonly string[]).includes(value);
}

/** Rules of a variant; anything unknown plays as Texas Hold'em. */
export function variantRules(id: unknown): VariantRules {
  return isVariantId(id) ? VARIANTS[id] : VARIANTS.holdem;
}

// ───────────────────────────── Streets ─────────────────────────────

/**
 * Every betting round a hand can have, in order. 'red1' … 'red3' are the
 * rounds after the first, second and third extra card of a Red River hand.
 */
export const STREETS: readonly Street[] = ['preflop', 'flop', 'turn', 'river', 'red1', 'red2', 'red3'];

/** Community cards on (each) board while `street` is being bet. */
export function boardSizeAt(street: Street): number {
  const i = STREETS.indexOf(street);
  return i <= 0 ? 0 : i + 2;
}

/** The street whose betting round starts once (each) board holds `size` cards; null for sizes that never occur. */
export function streetOfBoardSize(size: number): Street | null {
  if (size === 0) return 'preflop';
  return size >= 3 && size <= 5 + RED_RIVER_MAX_EXTRA ? (STREETS[size - 2] ?? null) : null;
}

/** e.g. "Flop", "Red river", "2nd red river". */
export function streetName(street: Street): string {
  switch (street) {
    case 'preflop':
      return 'Preflop';
    case 'flop':
      return 'Flop';
    case 'turn':
      return 'Turn';
    case 'river':
      return 'River';
    case 'red1':
      return 'Red river';
    case 'red2':
      return '2nd red river';
    default:
      return '3rd red river';
  }
}

// ───────────────────────────── Decisions ─────────────────────────────

/**
 * A player's answer in a choice phase (`HandView.choice`). `cards` are
 * indexes into the player's current hole cards.
 */
export type PlayerChoice =
  | { kind: 'discard'; cards: number[] }
  | { kind: 'expose'; cards: number[] }
  | { kind: 'redraw'; redraw: boolean };
