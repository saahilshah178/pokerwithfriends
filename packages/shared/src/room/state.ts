/**
 * The room's persistent state. Everything here is plain JSON and is exactly
 * what `snapshot()` returns, so it survives an eviction between any two calls.
 */
import type { HandState } from '../engine';
import type {
  BotLevel,
  ChatMessage,
  ErrorCode,
  GameEvent,
  GameResult,
  PlayerStats,
  RoomPhase,
  RoomSettings,
  ServerMessage,
  BlindLevel,
} from '../protocol';
import { blindLevelAt } from '../blinds';
import { MAX_BLIND, SNAPSHOT_VERSION } from './constants';
import type { RoomDeps } from './types';

export interface PlayerRec {
  /** Public id. */
  id: string;
  /** Secret device token; null for bots. Never sent to anyone. */
  token: string | null;
  name: string;
  isBot: boolean;
  botLevel: BotLevel | null;
  seat: number | null;
  /**
   * Chips held. While the player is dealt into a live hand this is the stack
   * they started the hand with (chips behind plus chips in the pot); the
   * engine holds the live split. Written back when the hand completes.
   */
  stack: number;
  away: boolean;
  timeChips: number;
  rebuys: number;
  place: number | null;
  /** Has a ledger row (sat down at least once this game). */
  boughtIn: boolean;
  buyIn: number;
  cashOut: number;
  /** A kicked bot: gone from the room but its ledger row stays. */
  removed: boolean;
  /** Removed from their seat by the host: sitting again needs the host's approval. */
  kicked: boolean;
  /** Stood up or was kicked while dealt into a live hand: leaves the seat when it ends. */
  leaving: 'stand' | 'kick' | null;
  /** Host `setStack` waiting for the live hand to end. */
  pendingStack: number | null;
  /** Consecutive turn timeouts. */
  timeouts: number;
  /** Recent chat times for rate limiting. */
  chatTimes: number[];
  lastEmoteAt: number;
}

export interface ConnRec {
  id: string;
  playerId: string;
}

/** The current hand, or the one that just finished (until the next deal). */
export interface LiveHand {
  state: HandState;
  startedAt: number;
  endedAt: number | null;
  /** 1-based blind level the hand was dealt at. */
  level: number;
  /** Display names at the deal, for the hand record. */
  names: Record<string, string>;
  /**
   * Decision deadline of the human to act, or of every undecided seat in a
   * choice phase; null when there is none.
   */
  deadline: number | null;
  totalMs: number | null;
  /**
   * The deadline is the disconnected-player fallback (no turn timer). In a
   * choice phase it then only applies to the pending players who are offline.
   */
  fallback: boolean;
  /** When the bot to act makes its move. */
  botAt: number | null;
  /** In a choice phase: when each undecided bot gives its answer. */
  botChoices: { seat: number; at: number }[];
  /** When to call `advance`. */
  advanceAt: number | null;
  /** Run-it-twice vote deadline. */
  ritDeadline: number | null;
  /** Cached runout equity per live seat, and the board it was computed for. */
  equity: { seat: number; equity: number }[] | null;
  equityKey: string | null;
}

export interface BlindProgress {
  /** 0-based level index used for the next deal. */
  level: number;
  /** Completed hands at this level ('hands' mode). */
  hands: number;
  /** Completed orbits at this level ('orbits' mode). */
  orbits: number;
  /** Current orbit: its length in hands (players dealt in when it began) and hands completed. */
  orbit: { size: number; done: number } | null;
  /** Game-clock ms accumulated at this level ('minutes' mode), excluding the running stretch. */
  clockMs: number;
  /** When the clock started running, or null while stopped. */
  clockSince: number | null;
  /** A live hand that started before the last reset of this level; its completion does not count. */
  skipHand: number | null;
}

export interface RoomState {
  v: number;
  code: string;
  createdAt: number;
  lastActiveAt: number;
  settings: RoomSettings;
  phase: RoomPhase;
  stopAfterHand: boolean;
  /** Host asked to end the game once the live hand completes. */
  endAfterHand: boolean;
  hostId: string;
  players: PlayerRec[];
  /** Authenticated connections (those that said hello). */
  conns: ConnRec[];
  seatRequests: { playerId: string; seat: number }[];
  hand: LiveHand | null;
  handCount: number;
  nextHandAt: number | null;
  /** The next hand is not dealt before this time (people are looking at shown or rabbit-hunted cards). */
  dealNotBefore: number;
  /** Button of the previous hand of this game. */
  buttonSeat: number | null;
  /**
   * Hands dealt since `settings.variants` or `settings.variantHands` last
   * changed (or the game restarted). The next hand is dealt as
   * `variants[variantDealt % variants.length]`.
   */
  variantDealt: number;
  blinds: BlindProgress;
  stats: Record<string, PlayerStats>;
  result: GameResult | null;
  chat: ChatMessage[];
  nextChatId: number;
}

/** What every module needs from the room during one call. */
export interface Ctx {
  s: RoomState;
  deps: RoomDeps;
  /** Time of the current call. */
  now: number;
  /** Mark the visible state as changed (a `state` broadcast is due). */
  touch(): void;
  event(e: GameEvent): void;
  /** A short toast for everyone, for the few things that happen off-screen (host actions). */
  notice(text: string): void;
  /** Queue a message for one connection. */
  send(connId: string, message: ServerMessage): void;
  error(connId: string, code: ErrorCode, message: string): void;
  /** Forget the hand history in the store: a new game. */
  resetHistory(): void;
}

// ───────── Helpers ─────────

export function emptyStats(): PlayerStats {
  return {
    hands: 0,
    vpip: 0,
    pfr: 0,
    sawFlop: 0,
    wentToShowdown: 0,
    wonAtShowdown: 0,
    handsWon: 0,
    bets: 0,
    raises: 0,
    calls: 0,
    folds: 0,
    biggestPot: 0,
  };
}

export function emptyBlindProgress(): BlindProgress {
  return { level: 0, hands: 0, orbits: 0, orbit: null, clockMs: 0, clockSince: null, skipHand: null };
}

export function newPlayer(id: string, token: string | null, name: string): PlayerRec {
  return {
    id,
    token,
    name,
    isBot: false,
    botLevel: null,
    seat: null,
    stack: 0,
    away: false,
    timeChips: 0,
    rebuys: 0,
    place: null,
    boughtIn: false,
    buyIn: 0,
    cashOut: 0,
    removed: false,
    kicked: false,
    leaving: null,
    pendingStack: null,
    timeouts: 0,
    chatTimes: [],
    lastEmoteAt: 0,
  };
}

export function initialState(code: string, settings: RoomSettings, now: number): RoomState {
  return {
    v: SNAPSHOT_VERSION,
    code,
    createdAt: now,
    lastActiveAt: now,
    settings,
    phase: 'lobby',
    stopAfterHand: false,
    endAfterHand: false,
    hostId: '',
    players: [],
    conns: [],
    seatRequests: [],
    hand: null,
    handCount: 0,
    nextHandAt: null,
    dealNotBefore: 0,
    buttonSeat: null,
    variantDealt: 0,
    blinds: emptyBlindProgress(),
    stats: {},
    result: null,
    chat: [],
    nextChatId: 1,
  };
}

const ID_ALPHABET = 'abcdefghijkmnpqrstuvwxyz23456789';

/** A fresh public id that no player in the room has. */
export function randomId(c: { s: RoomState; deps: RoomDeps }, prefix: string): string {
  for (;;) {
    let id = prefix;
    for (let i = 0; i < 10; i++) id += ID_ALPHABET[c.deps.randomInt(ID_ALPHABET.length)] ?? 'x';
    if (!c.s.players.some((p) => p.id === id)) return id;
  }
}

export function findPlayer(s: RoomState, id: unknown): PlayerRec | undefined {
  if (typeof id !== 'string') return undefined;
  return s.players.find((p) => p.id === id && !p.removed);
}

/** Table chat is for everyone; a whisper only for its sender and recipient. */
export function canSeeChat(m: ChatMessage, playerId: string): boolean {
  return !m.to || m.playerId === playerId || m.to.playerId === playerId;
}

export function playerAtSeat(s: RoomState, seat: number): PlayerRec | undefined {
  return s.players.find((p) => p.seat === seat && !p.removed);
}

export function isConnected(s: RoomState, p: PlayerRec): boolean {
  return p.isBot || s.conns.some((c) => c.playerId === p.id);
}

export function handLive(s: RoomState): boolean {
  return s.hand !== null && s.hand.state.waiting.kind !== 'complete';
}

/** The player's seat in the current/last hand, or null when not dealt in. */
export function handSeatOf(s: RoomState, playerId: string): number | null {
  const seat = s.hand?.state.seats.find((p) => p.playerId === playerId);
  return seat ? seat.seat : null;
}

/** Dealt into the hand that is still being played. */
export function inLiveHand(s: RoomState, playerId: string): boolean {
  return handLive(s) && handSeatOf(s, playerId) !== null;
}

/** The player record behind a seat of the current hand. */
export function playerOfHandSeat(s: RoomState, seat: number): PlayerRec | undefined {
  const hs = s.hand?.state.seats.find((p) => p.seat === seat);
  if (!hs) return undefined;
  return s.players.find((p) => p.id === hs.playerId);
}

export function seatedPlayers(s: RoomState): PlayerRec[] {
  return s.players.filter((p) => p.seat !== null && !p.removed).sort((a, b) => a.seat! - b.seat!);
}

export function isBusted(s: RoomState, p: PlayerRec): boolean {
  return p.seat !== null && p.stack === 0 && !inLiveHand(s, p.id);
}

/** Blinds for a 0-based level, kept to whole finite numbers. */
export function levelBlinds(settings: RoomSettings, index: number): BlindLevel {
  const raw = blindLevelAt(settings, index);
  const clamp = (n: number, min: number) => (Number.isFinite(n) ? Math.max(min, Math.min(MAX_BLIND, Math.round(n))) : MAX_BLIND);
  const bb = clamp(raw.bb, 1);
  return { sb: Math.min(bb, clamp(raw.sb, 0)), bb, ante: clamp(raw.ante, 0) };
}
