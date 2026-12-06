export const SUITS = ['c', 'd', 'h', 's'] as const;
export const RANKS = ['2', '3', '4', '5', '6', '7', '8', '9', 'T', 'J', 'Q', 'K', 'A'] as const;

export type Suit = (typeof SUITS)[number];
export type Rank = (typeof RANKS)[number];

/** Two characters: rank then suit, e.g. "As", "Td", "7c". */
export type Card = `${Rank}${Suit}`;

export function cardRank(card: Card): Rank {
  return card[0] as Rank;
}

export function cardSuit(card: Card): Suit {
  return card[1] as Suit;
}

/** 2 → 2 … T → 10, J → 11, Q → 12, K → 13, A → 14. */
export function rankValue(rank: Rank): number {
  return RANKS.indexOf(rank) + 2;
}

/** Hearts and diamonds are red (Red River). */
export function isRedCard(card: Card): boolean {
  const s = card[1];
  return s === 'h' || s === 'd';
}
