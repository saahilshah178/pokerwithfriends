import type { BlindLevel, BlindSchedule, RoomSettings } from './protocol';
import { isVariantId, VARIANT_IDS, type VariantId } from './variants';

export const DEFAULT_SETTINGS: RoomSettings = {
  maxSeats: 9,
  startingStack: 2000,
  smallBlind: 10,
  bigBlind: 20,
  ante: 0,
  anteType: 'classic',
  blindSchedule: { mode: 'off', interval: 10, multiplier: 1.5, levels: [] },
  variants: ['holdem'],
  variantHands: 0,
  betLimit: 'noLimit',
  turnTimeSec: 30,
  timeChips: 2,
  timeChipSec: 30,
  awayAfterTimeouts: 2,
  nextHandDelaySec: 4,
  seatApproval: false,
  rebuy: 'host',
  rebuyAmount: 2000,
  redrawFeeBB: 1,
  runItTwice: 'off',
  rabbitHunt: true,
  sevenDeuceBounty: 0,
  autoMuck: true,
  allowShowCards: true,
  showEquity: true,
  dealAwayPlayers: false,
  stats: true,
  handHistory: true,
  chat: 'everyone',
  whispers: true,
  chipValue: 0,
  currency: '$',
};

/** Inclusive bounds for numeric settings. The settings form uses the same numbers. */
export const SETTINGS_LIMITS = {
  maxSeats: { min: 2, max: 10 },
  startingStack: { min: 1, max: 100_000_000 },
  smallBlind: { min: 1, max: 10_000_000 },
  bigBlind: { min: 1, max: 10_000_000 },
  ante: { min: 0, max: 10_000_000 },
  blindInterval: { min: 1, max: 1000 },
  blindMultiplier: { min: 1.05, max: 10 },
  blindLevels: { max: 60 },
  /** 0 = until the host changes it. */
  variantHands: { min: 0, max: 1000 },
  redrawFeeBB: { min: 0, max: 10 },
  /** 0 (no limit) is also allowed. */
  turnTimeSec: { min: 5, max: 600 },
  timeChips: { min: 0, max: 20 },
  timeChipSec: { min: 5, max: 600 },
  awayAfterTimeouts: { min: 0, max: 10 },
  nextHandDelaySec: { min: 1, max: 30 },
  rebuyAmount: { min: 1, max: 100_000_000 },
  sevenDeuceBounty: { min: 0, max: 10_000_000 },
  chipValue: { min: 0, max: 1_000_000 },
} as const;

function int(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === 'number' ? value : Number.NaN;
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

function float(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === 'number' ? value : Number.NaN;
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function oneOf<T extends string>(value: unknown, options: readonly T[], fallback: T): T {
  return options.includes(value as T) ? (value as T) : fallback;
}

function bool(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

/**
 * A valid `settings.variants`: known ids only, each once, in the order given.
 * Anything that leaves no variant at all falls back to `fallback`.
 */
export function sanitizeVariants(value: unknown, fallback: readonly VariantId[]): VariantId[] {
  if (!Array.isArray(value)) return [...fallback];
  const out: VariantId[] = [];
  for (const v of value.slice(0, 4 * VARIANT_IDS.length)) if (isVariantId(v) && !out.includes(v)) out.push(v);
  return out.length > 0 ? out : [...fallback];
}

function sanitizeLevel(value: unknown): BlindLevel | null {
  if (typeof value !== 'object' || value === null) return null;
  const v = value as Record<string, unknown>;
  const L = SETTINGS_LIMITS;
  const bb = int(v.bb, L.bigBlind.min, L.bigBlind.max, Number.NaN);
  if (!Number.isFinite(bb)) return null;
  const sb = Math.min(bb, int(v.sb, L.smallBlind.min, L.smallBlind.max, Math.max(1, Math.round(bb / 2))));
  const ante = int(v.ante, L.ante.min, L.ante.max, 0);
  return { sb, bb, ante };
}

function sanitizeSchedule(value: unknown, base: BlindSchedule): BlindSchedule {
  if (typeof value !== 'object' || value === null) return base;
  const v = value as Record<string, unknown>;
  const L = SETTINGS_LIMITS;
  const levels = Array.isArray(v.levels)
    ? v.levels
        .slice(0, L.blindLevels.max)
        .map(sanitizeLevel)
        .filter((l): l is BlindLevel => l !== null)
    : base.levels;
  return {
    mode: oneOf(v.mode, ['off', 'hands', 'orbits', 'minutes'] as const, base.mode),
    interval: int(v.interval, L.blindInterval.min, L.blindInterval.max, base.interval),
    multiplier: float(v.multiplier, L.blindMultiplier.min, L.blindMultiplier.max, base.multiplier),
    levels,
  };
}

/**
 * Apply an untrusted settings patch on top of `base`, returning settings that
 * are always valid. Unknown keys are dropped and bad values fall back to `base`.
 */
export function applySettingsPatch(base: RoomSettings, patch: unknown): RoomSettings {
  if (typeof patch !== 'object' || patch === null) return base;
  const p = patch as Record<string, unknown>;
  const has = (key: keyof RoomSettings) => Object.prototype.hasOwnProperty.call(p, key);
  const L = SETTINGS_LIMITS;

  const next: RoomSettings = { ...base, blindSchedule: { ...base.blindSchedule }, variants: [...base.variants] };

  if (has('maxSeats')) next.maxSeats = int(p.maxSeats, L.maxSeats.min, L.maxSeats.max, base.maxSeats);
  if (has('startingStack')) {
    next.startingStack = int(p.startingStack, L.startingStack.min, L.startingStack.max, base.startingStack);
  }
  if (has('bigBlind')) next.bigBlind = int(p.bigBlind, L.bigBlind.min, L.bigBlind.max, base.bigBlind);
  if (has('smallBlind')) next.smallBlind = int(p.smallBlind, L.smallBlind.min, L.smallBlind.max, base.smallBlind);
  if (next.smallBlind > next.bigBlind) next.smallBlind = next.bigBlind;
  if (has('ante')) next.ante = int(p.ante, L.ante.min, L.ante.max, base.ante);
  if (has('anteType')) next.anteType = oneOf(p.anteType, ['classic', 'bigBlind'] as const, base.anteType);
  if (has('blindSchedule')) next.blindSchedule = sanitizeSchedule(p.blindSchedule, base.blindSchedule);

  if (has('variants')) next.variants = sanitizeVariants(p.variants, base.variants);
  if (has('variantHands')) next.variantHands = int(p.variantHands, L.variantHands.min, L.variantHands.max, base.variantHands);
  // Plain Hold'em for a number of hands and then Hold'em again says nothing.
  if (next.variants.length === 1 && next.variants[0] === 'holdem') next.variantHands = 0;
  if (has('betLimit')) next.betLimit = oneOf(p.betLimit, ['noLimit', 'potLimit'] as const, base.betLimit);
  if (has('redrawFeeBB')) next.redrawFeeBB = int(p.redrawFeeBB, L.redrawFeeBB.min, L.redrawFeeBB.max, base.redrawFeeBB);

  if (has('turnTimeSec')) {
    const raw = int(p.turnTimeSec, 0, L.turnTimeSec.max, base.turnTimeSec);
    next.turnTimeSec = raw === 0 ? 0 : Math.max(L.turnTimeSec.min, raw);
  }
  if (has('timeChips')) next.timeChips = int(p.timeChips, L.timeChips.min, L.timeChips.max, base.timeChips);
  if (has('timeChipSec')) next.timeChipSec = int(p.timeChipSec, L.timeChipSec.min, L.timeChipSec.max, base.timeChipSec);
  if (has('awayAfterTimeouts')) {
    next.awayAfterTimeouts = int(p.awayAfterTimeouts, L.awayAfterTimeouts.min, L.awayAfterTimeouts.max, base.awayAfterTimeouts);
  }
  if (has('nextHandDelaySec')) {
    next.nextHandDelaySec = int(p.nextHandDelaySec, L.nextHandDelaySec.min, L.nextHandDelaySec.max, base.nextHandDelaySec);
  }

  if (has('seatApproval')) next.seatApproval = bool(p.seatApproval, base.seatApproval);
  if (has('rebuy')) next.rebuy = oneOf(p.rebuy, ['off', 'host'] as const, base.rebuy);
  if (has('rebuyAmount')) next.rebuyAmount = int(p.rebuyAmount, L.rebuyAmount.min, L.rebuyAmount.max, base.rebuyAmount);

  if (has('runItTwice')) next.runItTwice = oneOf(p.runItTwice, ['off', 'ask', 'always'] as const, base.runItTwice);
  if (has('rabbitHunt')) next.rabbitHunt = bool(p.rabbitHunt, base.rabbitHunt);
  if (has('sevenDeuceBounty')) {
    next.sevenDeuceBounty = int(p.sevenDeuceBounty, L.sevenDeuceBounty.min, L.sevenDeuceBounty.max, base.sevenDeuceBounty);
  }
  if (has('autoMuck')) next.autoMuck = bool(p.autoMuck, base.autoMuck);
  if (has('allowShowCards')) next.allowShowCards = bool(p.allowShowCards, base.allowShowCards);
  if (has('showEquity')) next.showEquity = bool(p.showEquity, base.showEquity);
  if (has('dealAwayPlayers')) next.dealAwayPlayers = bool(p.dealAwayPlayers, base.dealAwayPlayers);
  if (has('stats')) next.stats = bool(p.stats, base.stats);
  if (has('handHistory')) next.handHistory = bool(p.handHistory, base.handHistory);

  if (has('chat')) next.chat = oneOf(p.chat, ['everyone', 'seated', 'off'] as const, base.chat);
  if (has('whispers')) next.whispers = bool(p.whispers, base.whispers);
  if (has('chipValue')) next.chipValue = float(p.chipValue, L.chipValue.min, L.chipValue.max, base.chipValue);
  if (has('currency') && typeof p.currency === 'string') {
    next.currency = p.currency.trim().slice(0, 3) || base.currency;
  }

  return next;
}
