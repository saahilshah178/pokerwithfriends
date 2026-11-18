import type { BotLevel } from '../protocol';
import type { BotContext, BotDecision, RandomInt } from './types';

export * from './types';

/** Names handed to bots, in order of preference. */
export const BOT_NAMES: readonly string[] = ['Ace Bot', 'Bluff Bot', 'Chip Bot', 'Dealer Bot', 'Edge Bot', 'Fish Bot'];

/** Choose an action. Always returns something legal for `ctx.legal`. */
export function decideBotAction(ctx: BotContext, _randomInt: RandomInt): BotDecision {
  return ctx.legal.canCheck ? { action: 'check' } : { action: 'fold' };
}

/** How long the bot should appear to think before acting, in ms. */
export function botThinkTimeMs(_ctx: BotContext, randomInt: RandomInt): number {
  return 900 + randomInt(1200);
}

/** Whether a bot agrees to run it twice. */
export function botRunItTwiceVote(_level: BotLevel, _randomInt: RandomInt): boolean {
  return true;
}
