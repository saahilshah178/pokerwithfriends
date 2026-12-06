import type { BotLevel } from '../protocol';
import { decideChoice } from './choices';
import { clamp, legalize, makeEnv } from './common';
import { easyPostflop, hardPostflop, mediumPostflop } from './postflop';
import { easyPreflop, hardPreflop, mediumPreflop } from './preflop';
import { startingHand } from './starting';
import type { BotChoice, BotChoiceContext, BotContext, BotDecision, RandomInt } from './types';

export * from './types';

/** Names handed to bots, in order of preference. */
export const BOT_NAMES: readonly string[] = [
  'Ace Bot',
  'Bluff Bot',
  'Chip Bot',
  'Dealer Bot',
  'Edge Bot',
  'Fish Bot',
  'Gamble Bot',
  'Hunch Bot',
  'Ivory Bot',
  'Jackpot Bot',
  'Kicker Bot',
  'Lucky Bot',
  'Muck Bot',
  'Nuts Bot',
  'Outs Bot',
  'Pocket Bot',
  'Quad Bot',
  'River Bot',
  'Stack Bot',
  'Tilt Bot',
  'Underdog Bot',
  'Value Bot',
  'Wager Bot',
  'Zen Bot',
];

function decide(ctx: BotContext, randomInt: RandomInt): BotDecision {
  const e = makeEnv(ctx, randomInt);
  if (ctx.street === 'preflop' || ctx.board.length < 3) {
    const h = startingHand(ctx.variant, ctx.hole);
    if (ctx.level === 'easy') return easyPreflop(e, h);
    if (ctx.level === 'medium') return mediumPreflop(e, h);
    return hardPreflop(e, h);
  }
  if (ctx.level === 'easy') return easyPostflop(e);
  if (ctx.level === 'medium') return mediumPostflop(e);
  return hardPostflop(e);
}

/** Choose an action. Always returns something legal for `ctx.legal`. */
export function decideBotAction(ctx: BotContext, randomInt: RandomInt): BotDecision {
  try {
    return legalize(ctx, decide(ctx, randomInt));
  } catch {
    return legalize(ctx, ctx.legal.canCheck ? { action: 'check' } : { action: 'fold' });
  }
}

/**
 * Decide a discard, an exposure or a redraw. Always returns a valid answer of
 * the kind asked for: `count` distinct indexes into `ctx.hole`, or a redraw flag.
 */
export function decideBotChoice(ctx: BotChoiceContext, randomInt: RandomInt): BotChoice {
  try {
    const c = decideChoice(ctx, randomInt);
    if (isValidChoice(ctx, c)) return c;
  } catch {
    // fall through to the safe answer
  }
  if (ctx.kind === 'redraw') return { kind: 'redraw', redraw: false };
  const n = Math.max(0, Math.min(ctx.hole.length, Math.floor(ctx.count)));
  return { kind: ctx.kind, cards: Array.from({ length: n }, (_, i) => i) };
}

function isValidChoice(ctx: BotChoiceContext, c: BotChoice): boolean {
  if (c.kind !== ctx.kind) return false;
  if (c.kind === 'redraw') return typeof c.redraw === 'boolean';
  const want = Math.max(0, Math.min(ctx.hole.length, Math.floor(ctx.count)));
  return (
    c.cards.length === want &&
    new Set(c.cards).size === want &&
    c.cards.every((i) => Number.isInteger(i) && i >= 0 && i < ctx.hole.length)
  );
}

/** How long the bot should appear to think before acting, in ms. */
export function botThinkTimeMs(ctx: BotContext, randomInt: RandomInt): number {
  const L = ctx.legal;
  const stack = Math.max(1, ctx.stack);
  const pot = Math.max(1, ctx.pot);
  const call = L.canCheck ? 0 : Math.max(0, L.callAmount);
  if (call === 0) {
    // checking, or opening the betting
    return 600 + randomInt(700) + (ctx.street === 'preflop' ? 0 : randomInt(500));
  }
  const weight = Math.min(1, 0.65 * (call / stack) + 0.45 * Math.min(1, call / pot));
  if (weight < 0.12) return 600 + randomInt(700);
  const ms = 700 + weight * 2100 + randomInt(700);
  return clamp(Math.round(ms), 600, 3500);
}

/** Whether a bot agrees to run it twice. */
export function botRunItTwiceVote(level: BotLevel, randomInt: RandomInt): boolean {
  // Running it twice is neutral in expectation; weaker bots like the safety of it a little more.
  const yesPerMille = level === 'easy' ? 700 : level === 'medium' ? 550 : 450;
  return randomInt(1000) < yesPerMille;
}
