/** Text helpers: chips, names, games and settings changes in plain words. */
import type { RoomSettings } from '../protocol';
import { MAX_NAME_LENGTH } from '../protocol';
import { variantRules, type VariantId } from '../variants';

/** 1234567 → "1,234,567" without depending on the runtime's locale data. */
export function fmtChips(n: number): string {
  const sign = n < 0 ? '-' : '';
  const digits = String(Math.abs(Math.round(n)));
  return sign + digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** `name`, or `name 2`, `name 3` …, so that no two people at a table share a name. */
export function uniqueName(name: string, taken: readonly string[]): string {
  const used = new Set(taken.map((n) => n.toLowerCase()));
  if (!used.has(name.toLowerCase())) return name;
  for (let k = 2; ; k++) {
    const suffix = ` ${k}`;
    const candidate = name.slice(0, MAX_NAME_LENGTH - suffix.length).trimEnd() + suffix;
    if (!used.has(candidate.toLowerCase())) return candidate;
  }
}

/** Collapse whitespace, drop control characters, trim and cap the length. */
export function cleanName(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_NAME_LENGTH)
    .trim();
}

// ───────── Games ─────────

/** A game's name as players read it, typographic apostrophe included ("Texas Hold’em"). */
export function gameName(id: VariantId): string {
  return variantRules(id).name.replace(/'/g, '’');
}

export const HOLDEM_NAME = gameName('holdem');

/** "Omaha", or "Omaha, then Irish Poker" for a rotation. */
function gamesText(ids: readonly VariantId[]): string {
  return ids.map(gameName).join(', then ');
}

function handsText(n: number): string {
  return `${fmtChips(n)} hand${n === 1 ? '' : 's'}`;
}

/** The games in play, as one settings change: what is dealt, and for how long. */
function describeGameChange(before: RoomSettings, after: RoomSettings): string | null {
  const sameGames = before.variants.join() === after.variants.join();
  if (sameGames && before.variantHands === after.variantHands) return null;
  if (sameGames) {
    const length = (n: number) => (n === 0 ? 'until changed' : handsText(n));
    return `game length ${length(before.variantHands)} → ${length(after.variantHands)}`;
  }
  const n = after.variantHands;
  const run = n === 0 ? '' : n === 1 ? ' for the next hand' : ` for the next ${handsText(n)}`;
  return `game ${gamesText(before.variants)} → ${gamesText(after.variants)}${run}`;
}

// ───────── Settings changes in plain words ─────────

const LABELS: Partial<Record<keyof RoomSettings, string>> = {
  maxSeats: 'seats',
  startingStack: 'starting stack',
  smallBlind: 'small blind',
  bigBlind: 'big blind',
  ante: 'ante',
  anteType: 'ante type',
  betLimit: 'betting',
  redrawFeeBB: 'Hollywood redraw fee',
  turnTimeSec: 'turn time',
  timeChips: 'time chips',
  timeChipSec: 'time per time chip',
  awayAfterTimeouts: 'timeouts before away',
  nextHandDelaySec: 'delay between hands',
  seatApproval: 'seat approval',
  rebuy: 'restocks',
  rebuyAmount: 'restock amount',
  runItTwice: 'run it twice',
  rabbitHunt: 'rabbit hunting',
  sevenDeuceBounty: '7-2 bounty',
  autoMuck: 'auto-muck',
  allowShowCards: 'showing cards',
  showEquity: 'equity display',
  dealAwayPlayers: 'dealing away players',
  stats: 'stats',
  handHistory: 'hand history',
  chat: 'chat',
  whispers: 'whispers',
  chipValue: 'chip value',
  currency: 'currency',
};

function fmtSetting(key: keyof RoomSettings, value: unknown): string {
  if (typeof value === 'boolean') return value ? 'on' : 'off';
  if (key === 'turnTimeSec') return value === 0 ? 'no limit' : `${String(value)}s`;
  if (key === 'timeChipSec' || key === 'nextHandDelaySec') return `${String(value)}s`;
  if (key === 'sevenDeuceBounty') return value === 0 ? 'off' : fmtChips(value as number);
  if (key === 'awayAfterTimeouts') return value === 0 ? 'never' : String(value);
  if (key === 'anteType') return value === 'bigBlind' ? 'big blind ante' : 'every player';
  if (key === 'chat') return value === 'seated' ? 'seated players only' : String(value);
  if (key === 'rebuy') return value === 'host' ? 'by the host' : 'off';
  if (key === 'betLimit') return value === 'potLimit' ? 'pot limit' : 'no limit';
  if (key === 'redrawFeeBB') return value === 0 ? 'free' : `${String(value)} big blind${value === 1 ? '' : 's'}`;
  if (typeof value === 'number' && Number.isInteger(value)) return fmtChips(value);
  return String(value);
}

/** e.g. ["big blind 20 → 40", "turn time 30s → 20s", "blind schedule changed"]. */
export function describeSettingsChanges(before: RoomSettings, after: RoomSettings): string[] {
  const out: string[] = [];
  const game = describeGameChange(before, after);
  if (game) out.push(game);
  for (const key of Object.keys(after) as (keyof RoomSettings)[]) {
    if (key === 'blindSchedule' || key === 'variants' || key === 'variantHands') continue;
    const a = before[key];
    const b = after[key];
    if (a === b) continue;
    out.push(`${LABELS[key] ?? key} ${fmtSetting(key, a)} → ${fmtSetting(key, b)}`);
  }
  const sa = before.blindSchedule;
  const sb = after.blindSchedule;
  if (sa.mode !== sb.mode) out.push(`blind schedule ${scheduleText(sa.mode, sa.interval)} → ${scheduleText(sb.mode, sb.interval)}`);
  else if (sa.interval !== sb.interval) out.push(`blind schedule ${scheduleText(sa.mode, sa.interval)} → ${scheduleText(sb.mode, sb.interval)}`);
  if (sa.multiplier !== sb.multiplier) out.push(`blind growth ×${sa.multiplier} → ×${sb.multiplier}`);
  if (JSON.stringify(sa.levels) !== JSON.stringify(sb.levels)) out.push('custom blind levels updated');
  return out;
}

function scheduleText(mode: string, interval: number): string {
  if (mode === 'off') return 'off';
  const unit = mode === 'minutes' ? 'minute' : mode === 'orbits' ? 'orbit' : 'hand';
  return `every ${interval} ${unit}${interval === 1 ? '' : 's'}`;
}

