import type { Card, HandSeatView, HandView, LegalActions, RoomView } from '@pwf/shared';
import { formatChips } from '../lib/format';

// ───────── Avatars ─────────

function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** A stable, pleasant background colour for a player's avatar. */
export function avatarColor(playerId: string): string {
  const hue = hash(playerId) % 360;
  return `hsl(${hue} 55% 42%)`;
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  const first = Array.from(parts[0] ?? '')[0] ?? '?';
  const second = parts.length > 1 ? (Array.from(parts[parts.length - 1] ?? '')[0] ?? '') : '';
  return (first + second).toUpperCase();
}

// ───────── Game status ─────────

export type TableStatus = 'lobby' | 'running' | 'paused' | 'waiting' | 'ended';

/** A hand is in progress (not yet complete). */
export function handLive(hand: HandView | null): hand is HandView {
  return hand !== null && hand.stage !== 'complete';
}

/** Seated players who could be dealt into the next hand. */
export function playableCount(view: RoomView): number {
  let n = 0;
  for (const id of view.seats) {
    if (!id) continue;
    const p = view.players.find((x) => x.id === id);
    if (!p || p.stack <= 0 || p.status === 'busted') continue;
    if (p.status === 'away' && !view.settings.dealAwayPlayers) continue;
    n++;
  }
  return n;
}

export function seatedCount(view: RoomView): number {
  return view.seats.filter(Boolean).length;
}

export function tableStatus(view: RoomView): TableStatus {
  if (view.phase === 'lobby') return 'lobby';
  if (view.phase === 'ended') return 'ended';
  if (view.phase === 'paused') return 'paused';
  if (!handLive(view.hand) && view.nextHandAt === null && playableCount(view) < 2) return 'waiting';
  return 'running';
}

// ───────── Hand helpers ─────────

export function seatInHand(hand: HandView | null, seat: number | null | undefined): HandSeatView | undefined {
  if (!hand || seat === null || seat === undefined) return undefined;
  return hand.seats.find((s) => s.seat === seat);
}

/** Cards to highlight once the hand is complete (union of every pot's winning five). */
export function winningCardSet(hand: HandView | null): Set<Card> | null {
  if (!hand?.results || hand.stage !== 'complete') return null;
  const set = new Set<Card>();
  for (const r of hand.results) for (const c of r.winningCards) set.add(c);
  return set.size > 0 ? set : null;
}

/** Winning cards for one board only. */
export function winningCardsForBoard(hand: HandView | null, board: number): Set<Card> | null {
  if (!hand?.results || hand.stage !== 'complete') return null;
  const set = new Set<Card>();
  for (const r of hand.results) if (r.board === board) for (const c of r.winningCards) set.add(c);
  return set.size > 0 ? set : null;
}

function joinNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/**
 * Human sentences for a completed hand, e.g.
 * "Maya wins 1,240 with Two Pair, Aces and Kings".
 * Pots with the same winners and hand on the same board are merged.
 */
export function resultLines(view: RoomView, format: (n: number) => string = formatChips): string[] {
  const hand = view.hand;
  if (!hand?.results || hand.results.length === 0) return [];
  const twoBoards = hand.boards.length > 1;
  const nameAt = (seat: number) => {
    const id = hand.seats.find((s) => s.seat === seat)?.playerId ?? view.seats[seat];
    return view.players.find((p) => p.id === id)?.name ?? `Seat ${seat + 1}`;
  };

  interface Group {
    key: string;
    board: number;
    seats: number[];
    amount: number;
    desc: string | null;
    potIndexes: number[];
  }
  const groups: Group[] = [];
  for (const r of hand.results) {
    const seats = r.winners.map((w) => w.seat).sort((a, b) => a - b);
    const key = `${r.board}|${seats.join(',')}|${r.handDesc ?? ''}`;
    const existing = groups.find((g) => g.key === key);
    if (existing) {
      existing.amount += r.amount;
      existing.potIndexes.push(r.potIndex);
    } else {
      groups.push({ key, board: r.board, seats, amount: r.amount, desc: r.handDesc, potIndexes: [r.potIndex] });
    }
  }
  const multiPot = hand.pots.length > 1;
  return groups.map((g) => {
    const names = joinNames(g.seats.map(nameAt));
    const verb = g.seats.length > 1 ? 'split' : 'wins';
    let pot = '';
    if (multiPot && g.potIndexes.length < hand.pots.length) {
      pot = g.potIndexes.length === 1 ? ` (${potName(g.potIndexes[0] ?? 0)})` : '';
    }
    const board = twoBoards ? `Run ${g.board + 1}: ` : '';
    const desc = g.desc ? ` with ${g.desc}` : '';
    return `${board}${names} ${verb} ${format(g.amount)}${pot}${desc}`;
  });
}

export function potName(index: number): string {
  return index === 0 ? 'main pot' : `side pot ${index}`;
}

// ───────── Bet sizing ─────────

export interface RaisePreset {
  label: string;
  amount: number;
}

function roundTo(amount: number, unit: number): number {
  if (unit <= 1) return Math.round(amount);
  return Math.round(amount / unit) * unit;
}

/** Quick bet sizes, clamped to the legal range and de-duplicated. */
export function raisePresets(hand: HandView, legal: LegalActions, myBet: number): RaisePreset[] {
  const { minRaiseTo: min, maxRaiseTo: max } = legal;
  const clamp = (n: number) => Math.min(max, Math.max(min, n));
  const toCall = Math.max(0, hand.currentBet - myBet);
  const potAfterCall = hand.totalPot + toCall;
  const unit = hand.sb > 0 && hand.bb >= 10 ? hand.sb : 1;

  const out: RaisePreset[] = [{ label: 'Min', amount: min }];
  const unopened = hand.street === 'preflop' && hand.currentBet <= hand.bb;
  if (unopened) {
    for (const m of [2.5, 3, 4]) out.push({ label: `${m}×`, amount: clamp(roundTo(hand.bb * m, unit)) });
  }
  const fractions: [string, number][] = unopened
    ? [['Pot', 1]]
    : [
        ['⅓', 1 / 3],
        ['½', 1 / 2],
        ['⅔', 2 / 3],
        ['Pot', 1],
      ];
  for (const [label, f] of fractions) {
    out.push({ label, amount: clamp(roundTo(hand.currentBet + f * potAfterCall, unit)) });
  }
  out.push({ label: 'All-in', amount: max });

  // Drop sizes that collapse onto the minimum or all-in (keeping those two buttons).
  const seen = new Set<number>();
  return out.filter((p, i) => {
    const isEdge = p.label === 'Min' || p.label === 'All-in';
    if (!isEdge && (p.amount <= min || p.amount >= max)) return false;
    if (seen.has(p.amount) && !isEdge) return false;
    if (i === out.length - 1 && max === min) return false;
    seen.add(p.amount);
    return true;
  });
}

export function actionWord(type: string): string {
  switch (type) {
    case 'fold':
      return 'Fold';
    case 'check':
      return 'Check';
    case 'call':
      return 'Call';
    case 'bet':
      return 'Bet';
    case 'raise':
      return 'Raise to';
    case 'sb':
      return 'SB';
    case 'bb':
      return 'BB';
    case 'ante':
      return 'Ante';
    default:
      return type;
  }
}
