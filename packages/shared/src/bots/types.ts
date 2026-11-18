import type { Card } from '../cards';
import type { BotLevel, LegalActions, Street } from '../protocol';

/** Uniform integer in [0, maxExclusive). */
export type RandomInt = (maxExclusive: number) => number;

/** Everything a bot is allowed to know when it has to act: exactly what a human in that seat could see. */
export interface BotContext {
  level: BotLevel;
  hole: [Card, Card];
  /** Community cards dealt so far (0, 3, 4 or 5). */
  board: Card[];
  street: Street;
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

export type BotDecision =
  | { action: 'fold' }
  | { action: 'check' }
  | { action: 'call' }
  /** `amount` is the raise-to total for this round, within legal.minRaiseTo … legal.maxRaiseTo. */
  | { action: 'raise'; amount: number };
