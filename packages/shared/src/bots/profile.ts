import type { BotLevel } from '../protocol';
import type { VariantId } from '../variants';

/**
 * How a variant shifts the bots' Hold'em instincts. Starting points are the
 * per-variant table of the strategy research (VPIP multipliers, equity
 * offsets, bluff multipliers), tuned by self-play; Hold'em is the neutral
 * profile, so plain Hold'em plays exactly as before.
 */
export interface VariantProfile {
  /** Multiplier on the share of hands played voluntarily preflop, per level. */
  vpip: Readonly<Record<BotLevel, number>>;
  /** Added to the equity a call needs: hands run stronger, so a call wins less when it wins (reverse implied odds). */
  eqOffset: number;
  /** Multiplier on the hard bot's pure bluffs, heads-up and multiway. */
  bluffHU: number;
  bluffMulti: number;
  /** Monte Carlo samples relative to Hold'em, so that a decision costs about the same in every game. */
  sampleScale: number;
  /** Most opponents worth simulating: past this the equity barely moves and the cost grows. */
  maxOpps: number;
  /** Big-bet caution of the Omaha family: no-limit bets stay at pot size unless the stack is short. */
  potCap: boolean;
  /**
   * Made hands are a class weaker than in Hold'em (Omaha family): the easy
   * bot's rule of thumb and the nut awareness of medium and hard.
   */
  nutGame: boolean;
  /** How readily an opponent who bets is assumed to hold a made hand rather than a draw (1 = Hold'em). */
  airScale: number;
}

const HOLDEM: VariantProfile = {
  vpip: { easy: 1, medium: 1, hard: 1 },
  eqOffset: 0,
  bluffHU: 1,
  bluffMulti: 1,
  sampleScale: 1,
  maxOpps: 4,
  potCap: false,
  nutGame: false,
  airScale: 1,
};

const PROFILES: Readonly<Record<VariantId, VariantProfile>> = {
  holdem: HOLDEM,
  omaha: {
    ...HOLDEM,
    vpip: { easy: 1.3, medium: 1.2, hard: 1.25 },
    eqOffset: 0.05,
    bluffHU: 0.8,
    bluffMulti: 0.3,
    sampleScale: 0.6,
    potCap: true,
    nutGame: true,
    airScale: 0.6, // big draws bet too
  },
  bigO: {
    ...HOLDEM,
    vpip: { easy: 1.4, medium: 1.3, hard: 1.3 },
    eqOffset: 0.07,
    bluffHU: 0.6,
    bluffMulti: 0.2,
    sampleScale: 0.45,
    maxOpps: 3,
    potCap: true,
    nutGame: true,
    airScale: 0.5,
  },
  pineapple: { ...HOLDEM, vpip: { easy: 1.1, medium: 1, hard: 1 }, eqOffset: 0.02, bluffHU: 0.9, bluffMulti: 0.9 },
  crazyPineapple: { ...HOLDEM, vpip: { easy: 1.2, medium: 1.1, hard: 1.1 }, eqOffset: 0.03, bluffHU: 0.8, bluffMulti: 0.8, sampleScale: 0.8 },
  lazyPineapple: { ...HOLDEM, vpip: { easy: 1.3, medium: 1.15, hard: 1.15 }, eqOffset: 0.05, bluffHU: 0.7, bluffMulti: 0.7, sampleScale: 0.7 },
  irish: { ...HOLDEM, vpip: { easy: 1.3, medium: 1.2, hard: 1.2 }, eqOffset: 0.04, bluffHU: 0.7, bluffMulti: 0.7, sampleScale: 0.7 },
  redRiver: { ...HOLDEM, eqOffset: 0.03, bluffHU: 0.7, bluffMulti: 0.7, sampleScale: 0.9 },
  shortDeck: { ...HOLDEM, vpip: { easy: 1.2, medium: 1.15, hard: 1.2 }, eqOffset: 0.03, bluffHU: 0.9, bluffMulti: 0.9 },
  faceUp: { ...HOLDEM, vpip: { easy: 1, medium: 0.95, hard: 1 }, bluffHU: 1.1, bluffMulti: 1.1 },
  hollywood: HOLDEM,
  doubleBoard: { ...HOLDEM, vpip: { easy: 1.1, medium: 1, hard: 1 }, eqOffset: 0.02, bluffHU: 0.7, bluffMulti: 0.7, sampleScale: 0.6 },
};

export function variantProfile(variant: VariantId): VariantProfile {
  return PROFILES[variant] ?? HOLDEM;
}
