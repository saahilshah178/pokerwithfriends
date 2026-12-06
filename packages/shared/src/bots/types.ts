import type { Card } from '../cards';
import type { BetLimit, BotLevel, ChoiceKind, LegalActions, Street } from '../protocol';
import type { PlayerChoice, VariantId } from '../variants';

/** Uniform integer in [0, maxExclusive). */
export type RandomInt = (maxExclusive: number) => number;

/** Everything a bot is allowed to know when it has to act: exactly what a human in that seat could see. */
export interface BotContext {
  level: BotLevel;
  /** The game being played; `variantRules(variant)` has its rules. */
  variant: VariantId;
  betLimit: BetLimit;
  /** The bot's hole cards right now: two in Hold'em, up to five in other variants. */
  hole: Card[];
  /**
   * Optional: which of the bot's own hole cards the whole table can see,
   * parallel to `hole` (Face-Up Hold'em; `YouView.shownCards`). Left out, the
   * bot assumes nothing about what its opponents know.
   */
  holeShown?: boolean[];
  /** Community cards dealt so far on the first board (0, 3, 4, 5 or, in Red River, up to 8). */
  board: Card[];
  /** Every board: one normally, two in Double Board (each wins half the pot). `boards[0]` is `board`. */
  boards: Card[][];
  street: Street;
  /**
   * Hole cards the bot still has to throw away later in this hand (Pineapple
   * variants and Irish before the discard), else 0.
   */
  discardsToCome: number;
  /**
   * For every opponent still in the hand: the hole cards of theirs that are
   * face up (Face-Up Hold'em), an empty list when none are.
   */
  opponentsShown: Card[][];
  /** How many opponents still in the hand swapped their hole cards this hand (Hollywood Hold'em). */
  opponentsRedrew: number;
  /** What the bot may do right now. */
  legal: LegalActions;
  /** All chips in the middle, including bets in the current round. */
  pot: number;
  /** Highest bet in the current round. */
  currentBet: number;
  /** The bot's own bet in the current round. */
  myBet: number;
  /** The bot's chips behind. */
  stack: number;
  bigBlind: number;
  /** Players still in the hand, including the bot. */
  playersInHand: number;
  /** Of those, how many still have chips to bet (not all-in), including the bot. */
  playersWithChips: number;
  /** Players who still act after the bot in this betting round. */
  playersBehind: number;
  /**
   * How many dealt-in players sit between the bot and the button, counting
   * clockwise from the bot until the button is reached. 0 = the bot is the
   * button, 1 = the button is the next player clockwise (cutoff), and with
   * three or more players tableSize - 1 = small blind, tableSize - 2 = big
   * blind, tableSize - 3 = first to act preflop.
   */
  seatsFromButton: number;
  /** Players dealt into the hand. */
  tableSize: number;
  /** Bets and raises so far in the current round (the big blind does not count). */
  raisesThisRound: number;
  /** The bot made the last bet or raise on the previous street. */
  wasAggressor: boolean;
}

/** What a bot may know when it has a decision to make away from the betting (`HandView.choice`). */
export interface BotChoiceContext {
  level: BotLevel;
  variant: VariantId;
  kind: ChoiceKind;
  /** Hole cards to pick for 'discard' and 'expose'; 0 for 'redraw'. */
  count: number;
  /** Chips a redraw costs. */
  cost: number;
  hole: Card[];
  board: Card[];
  boards: Card[][];
  street: Street;
  /** All chips in the middle. */
  pot: number;
  /** The bot's chips behind. */
  stack: number;
  bigBlind: number;
  /** Players still in the hand, including the bot. */
  playersInHand: number;
  /** As in `BotContext`. */
  seatsFromButton: number;
  tableSize: number;
}

/** The bot's answer: always the kind that was asked for. */
export type BotChoice = PlayerChoice;

export type BotDecision =
  | { action: 'fold' }
  | { action: 'check' }
  | { action: 'call' }
  /** `amount` is the raise-to total for this round, within legal.minRaiseTo … legal.maxRaiseTo. */
  | { action: 'raise'; amount: number };
