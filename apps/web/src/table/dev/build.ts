/** Helpers for writing RoomView fixtures by hand. Dev only. */
import { DEFAULT_SETTINGS } from '@pwf/shared';
import type {
  BlindsView,
  Card,
  HandSeatView,
  HandView,
  PlayerView,
  RoomSettings,
  RoomView,
  YouView,
} from '@pwf/shared';

export const ME = 'me';

/** "Ah Kd" → ['Ah', 'Kd'] */
export function cards(text: string): Card[] {
  return text.split(/\s+/).filter(Boolean) as Card[];
}

/** "Ah Kd" → ['Ah', 'Kd']; "Ah -" → ['Ah', null] (a dash is a face-down card); null → `count` face-down cards. */
export function hole(text: string | null, count = 2): (Card | null)[] {
  if (text === null) return Array.from({ length: count }, () => null);
  return text
    .split(/\s+/)
    .filter(Boolean)
    .map((c) => (c === '-' ? null : (c as Card)));
}

/** Face-down cards, as an opponent's hand looks to you. */
export const down = (count: number) => hole(null, count);

export function player(id: string, name: string, seat: number | null, stack: number, extra: Partial<PlayerView> = {}): PlayerView {
  return {
    id,
    name,
    seat,
    stack,
    status: 'active',
    connected: true,
    isBot: false,
    botLevel: null,
    timeChips: 2,
    rebuys: 0,
    waitingForBigBlind: false,
    leaving: false,
    place: null,
    ...extra,
  };
}

export function bot(id: string, name: string, seat: number, stack: number, level: 'easy' | 'medium' | 'hard' = 'medium'): PlayerView {
  return player(id, name, seat, stack, { isBot: true, botLevel: level, timeChips: 0 });
}

export function seatView(seat: number, playerId: string, extra: Partial<HandSeatView> = {}): HandSeatView {
  return {
    seat,
    playerId,
    bet: 0,
    committed: 0,
    folded: false,
    allIn: false,
    cards: [null, null],
    lastAction: null,
    handDesc: null,
    equity: null,
    won: 0,
    ...extra,
  };
}

export function hand(extra: Partial<HandView> & Pick<HandView, 'seats'>): HandView {
  return {
    n: 12,
    variant: 'holdem',
    betLimit: 'noLimit',
    stage: 'betting',
    street: 'preflop',
    boards: [[]],
    buttonSeat: 0,
    sbSeat: 1,
    bbSeat: 2,
    sb: 10,
    bb: 20,
    ante: 0,
    pots: [],
    totalPot: 0,
    toAct: null,
    seq: 1,
    actionDeadline: null,
    actionTotalMs: null,
    currentBet: 0,
    minRaiseTo: 20,
    ritVote: null,
    choice: null,
    rabbit: null,
    results: null,
    ...extra,
  };
}

export function you(extra: Partial<YouView> = {}): YouView {
  return {
    playerId: ME,
    isHost: false,
    seat: null,
    legal: null,
    mustVoteRit: false,
    mustChoose: null,
    canShow: false,
    shownCards: [false, false],
    canRabbit: false,
    seatRequested: false,
    ...extra,
  };
}

export function blinds(extra: Partial<BlindsView> = {}): BlindsView {
  return { level: 1, sb: 10, bb: 20, ante: 0, next: null, remaining: null, levelEndsAt: null, ...extra };
}

export interface RoomOpts {
  players: PlayerView[];
  you: YouView;
  hostId?: string;
  phase?: RoomView['phase'];
  settings?: Partial<RoomSettings>;
  hand?: HandView | null;
  blinds?: BlindsView;
  seatRequests?: RoomView['seatRequests'];
  nextHandAt?: number | null;
  stopAfterHand?: boolean;
  result?: RoomView['result'];
  handCount?: number;
  code?: string;
  variant?: RoomView['variant'];
}

export function room(o: RoomOpts): RoomView {
  const settings: RoomSettings = { ...DEFAULT_SETTINGS, ...o.settings };
  const seats: (string | null)[] = Array.from({ length: settings.maxSeats }, () => null);
  for (const p of o.players) if (p.seat !== null && p.seat < seats.length) seats[p.seat] = p.id;
  const h = o.hand ?? null;
  return {
    code: o.code ?? 'K7QX4M',
    serverNow: Date.now(),
    phase: o.phase ?? 'running',
    stopAfterHand: o.stopAfterHand ?? false,
    endAfterHand: false,
    settings,
    hostId: o.hostId ?? (o.you.isHost ? ME : 'maya'),
    you: o.you,
    players: o.players,
    seats,
    seatRequests: o.seatRequests ?? [],
    blinds: o.blinds ?? blinds({ sb: h?.sb ?? settings.smallBlind, bb: h?.bb ?? settings.bigBlind }),
    variant: o.variant ?? { next: h?.variant ?? settings.variants[0] ?? 'holdem', handsLeft: null },
    hand: h,
    handCount: o.handCount ?? (h ? h.n - 1 : 0),
    nextHandAt: o.nextHandAt ?? null,
    ledger: o.players.map((p) => ({
      playerId: p.id,
      name: p.name,
      buyIn: settings.startingStack,
      cashOut: 0,
      stack: p.stack,
      net: p.stack - settings.startingStack,
      rebuys: p.rebuys,
    })),
    stats: {},
    result: o.result ?? null,
  };
}

/** Seconds from now on the (fixture) server clock. */
export function inSec(sec: number): number {
  return Date.now() + sec * 1000;
}
