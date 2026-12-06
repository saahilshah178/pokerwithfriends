import { RANKS, SUITS, type Card } from '../cards';

/**
 * Source of randomness injected into the engine: returns a uniformly
 * distributed whole number in `[0, maxExclusive)`.
 *
 * The engine never calls `Math.random`; the room supplies one of these
 * (backed by `crypto.getRandomValues` in production, or `seededRandomInt`
 * in tests and simulations).
 */
export type RandomInt = (maxExclusive: number) => number;

/**
 * Which deck a variant is played with (`VariantRules.deck`).
 * 'full': 52 cards. 'short': the 36 cards from sixes up (Short Deck).
 */
export type DeckKind = 'full' | 'short';

/** Lowest rank index in a deck of this kind (0 = deuce, 4 = six). */
export function lowestRankIndex(kind: DeckKind = 'full'): number {
  return kind === 'short' ? 4 : 0;
}

/**
 * A fresh, ordered deck: 2c, 2d, 2h, 2s, 3c, … As (52 cards), or for 'short'
 * 6c, 6d, … As (36 cards).
 */
export function createDeck(kind: DeckKind = 'full'): Card[] {
  const deck: Card[] = [];
  for (const r of RANKS.slice(lowestRankIndex(kind))) for (const s of SUITS) deck.push(`${r}${s}`);
  return deck;
}

/** Returns a new deck of this kind shuffled with Fisher–Yates using `randomInt`. */
export function shuffleDeck(randomInt: RandomInt, kind: DeckKind = 'full'): Card[] {
  const deck = createDeck(kind);
  shuffleInPlace(deck, randomInt);
  return deck;
}

/** Fisher–Yates shuffle of `arr` in place. */
export function shuffleInPlace<T>(arr: T[], randomInt: RandomInt): void {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    const tmp = arr[i]!;
    arr[i] = arr[j]!;
    arr[j] = tmp;
  }
}

/**
 * Deterministic `RandomInt` from a 32-bit seed (mulberry32). For tests,
 * simulations and bots; not cryptographically secure.
 */
export function seededRandomInt(seed: number): RandomInt {
  let a = seed >>> 0;
  return (maxExclusive: number) => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    const x = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    return Math.floor(x * maxExclusive);
  };
}
