/** Text helpers: cards, chips, names and the game-log lines for engine events. */
import type { Card } from '../cards';
import { describeCards, type HandState } from '../engine';
import type { GameEvent, RoomSettings } from '../protocol';
import { MAX_NAME_LENGTH } from '../protocol';
import { playerOfHandSeat, type Ctx } from './state';

const SUIT_SYMBOLS: Record<string, string> = { s: '♠', h: '♥', d: '♦', c: '♣' };

export function fmtCard(card: Card | null): string {
  if (card === null) return '??';
  const rank = card[0] === 'T' ? '10' : card[0]!;
  return rank + (SUIT_SYMBOLS[card[1]!] ?? card[1]!);
}

export function fmtCards(cards: readonly (Card | null)[]): string {
  return cards.map(fmtCard).join(', ');
}

/** 1234567 → "1,234,567" without depending on the runtime's locale data. */
export function fmtChips(n: number): string {
  const sign = n < 0 ? '-' : '';
  const digits = String(Math.abs(Math.round(n)));
  return sign + digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** Collapse whitespace, drop control characters, trim and cap the length. */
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

export function cleanName(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_NAME_LENGTH)
    .trim();
}

export function blindsText(sb: number, bb: number, ante: number): string {
  return `${fmtChips(sb)}/${fmtChips(bb)}${ante > 0 ? ` (ante ${fmtChips(ante)})` : ''}`;
}

function seatName(c: Ctx, seat: number): string {
  const p = playerOfHandSeat(c.s, seat);
  return p ? p.name : `Seat ${seat + 1}`;
}

const STREET_NAMES = { flop: 'Flop', turn: 'Turn', river: 'River' } as const;

/**
 * Write the log line for one engine event. `st` is the hand state right after
 * the step that produced it. Only public information is used.
 */
export function logHandEvent(c: Ctx, e: GameEvent, st: HandState): void {
  const n = st.n;
  switch (e.t) {
    case 'post': {
      const what = e.kind === 'sb' ? 'the small blind' : e.kind === 'bb' ? 'the big blind' : 'an ante';
      c.log('action', `${seatName(c, e.seat)} posts ${what} of ${fmtChips(e.amount)}`, n);
      return;
    }
    case 'action': {
      const name = seatName(c, e.seat);
      let text: string;
      switch (e.action) {
        case 'fold':
          text = `${name} folds`;
          break;
        case 'check':
          text = `${name} checks`;
          break;
        case 'call':
          text = `${name} calls ${fmtChips(e.amount)}`;
          break;
        case 'bet':
          text = `${name} bets ${fmtChips(e.amount)}`;
          break;
        case 'raise':
          text = `${name} raises to ${fmtChips(e.amount)}`;
          break;
      }
      if (e.allIn) text += ' and is all in';
      if (e.auto) text += ' (auto)';
      c.log('action', text, n);
      return;
    }
    case 'street': {
      const board = st.boards[e.board] ?? [];
      const before = board.slice(0, board.length - e.cards.length);
      const label = STREET_NAMES[e.street] + (st.boards.length > 1 ? (e.board === 0 ? ' (first board)' : ' (second board)') : '');
      const text = before.length > 0 ? `${label}: ${fmtCards(before)} [${fmtCards(e.cards)}]` : `${label}: [${fmtCards(e.cards)}]`;
      c.log('street', text, n);
      return;
    }
    case 'ritAsk':
      c.log('hand', 'All-in: players are voting on running it twice', n);
      return;
    case 'ritResult':
      c.log('hand', e.twice ? 'Running it twice' : 'Running it once', n);
      return;
    case 'show': {
      const hs = st.seats.find((p) => p.seat === e.seat);
      const both = e.cards[0] !== null && e.cards[1] !== null;
      const board = st.boards[0] ?? [];
      let text = `${seatName(c, e.seat)} shows ${fmtCards(e.cards)}`;
      if (hs && both && board.length >= 3) {
        const desc = describeShown(hs.cards, board);
        if (desc) text += ` (${desc})`;
      }
      c.log('show', text, n);
      return;
    }
    case 'muck':
      c.log('show', `${seatName(c, e.seat)} mucks`, n);
      return;
    case 'win': {
      const result = st.results?.find((r) => r.potIndex === e.potIndex && r.board === e.board);
      const pots = new Set((st.results ?? []).map((r) => r.potIndex)).size;
      const pot = e.potIndex === 0 ? (pots > 1 ? 'the main pot' : 'the pot') : `side pot ${e.potIndex}`;
      let text = `${seatName(c, e.seat)} wins ${fmtChips(e.amount)} from ${pot}`;
      if (st.runTwice) text += e.board === 0 ? ' on the first board' : ' on the second board';
      if (result?.handDesc) text += ` with ${result.handDesc}`;
      c.log('win', text, n);
      return;
    }
    case 'bounty':
      c.log('win', `${seatName(c, e.seat)} collects a 7-2 bounty of ${fmtChips(e.amount)}`, n);
      return;
    case 'handEnd':
      c.log('hand', `-- End of hand #${e.n} --`, n);
      return;
    case 'rabbit':
      c.log('street', `Rabbit hunt: ${fmtCards(e.cards)}`, n);
      return;
    case 'blindsUp':
      c.log('blinds', `Blinds are up: level ${e.level}, ${blindsText(e.sb, e.bb, e.ante)}`, null);
      return;
    default:
      return;
  }
}

function describeShown(hole: [Card, Card], board: Card[]): string | null {
  try {
    return describeCards([...hole, ...board]);
  } catch {
    return null;
  }
}

// ───────── Settings changes in plain words ─────────

const LABELS: Partial<Record<keyof RoomSettings, string>> = {
  maxSeats: 'seats',
  startingStack: 'starting stack',
  smallBlind: 'small blind',
  bigBlind: 'big blind',
  ante: 'ante',
  anteType: 'ante type',
  turnTimeSec: 'turn time',
  timeChips: 'time chips',
  timeChipSec: 'time per time chip',
  awayAfterTimeouts: 'timeouts before away',
  nextHandDelaySec: 'delay between hands',
  seatApproval: 'seat approval',
  rebuy: 'rebuys',
  rebuyAmount: 'rebuy amount',
  maxRebuys: 'max rebuys',
  runItTwice: 'run it twice',
  rabbitHunt: 'rabbit hunting',
  sevenDeuceBounty: '7-2 bounty',
  autoMuck: 'auto-muck',
  allowShowCards: 'showing cards',
  showEquity: 'equity display',
  dealAwayPlayers: 'dealing away players',
  chat: 'chat',
  chipValue: 'chip value',
  currency: 'currency',
};

function fmtSetting(key: keyof RoomSettings, value: unknown): string {
  if (typeof value === 'boolean') return value ? 'on' : 'off';
  if (key === 'turnTimeSec') return value === 0 ? 'no limit' : `${String(value)}s`;
  if (key === 'timeChipSec' || key === 'nextHandDelaySec') return `${String(value)}s`;
  if (key === 'maxRebuys') return value === 0 ? 'unlimited' : String(value);
  if (key === 'sevenDeuceBounty') return value === 0 ? 'off' : fmtChips(value as number);
  if (key === 'awayAfterTimeouts') return value === 0 ? 'never' : String(value);
  if (key === 'anteType') return value === 'bigBlind' ? 'big blind ante' : 'every player';
  if (key === 'chat') return value === 'seated' ? 'seated players only' : String(value);
  if (key === 'rebuy') return value === 'approval' ? 'with host approval' : value === 'auto' ? 'automatic' : 'off';
  if (typeof value === 'number' && Number.isInteger(value)) return fmtChips(value);
  return String(value);
}

/** e.g. ["big blind 20 → 40", "turn time 30s → 20s", "blind schedule changed"]. */
export function describeSettingsChanges(before: RoomSettings, after: RoomSettings): string[] {
  const out: string[] = [];
  for (const key of Object.keys(after) as (keyof RoomSettings)[]) {
    if (key === 'blindSchedule') continue;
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

