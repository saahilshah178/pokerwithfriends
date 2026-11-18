import type { LogEntry, RoomInfoResponse, ServerMessage } from '../protocol';

/** Uniform integer in [0, maxExclusive). Cryptographically strong on the server, seeded in tests. */
export type RandomInt = (maxExclusive: number) => number;

/**
 * Storage for data that grows without bound and so must not live in the room
 * snapshot. All calls are synchronous. Hand records are opaque JSON strings so
 * the store does not depend on their shape.
 */
export interface RoomStore {
  putHand(n: number, json: string): void;
  getHand(n: number): string | null;
  /** Newest first: hands numbered below `before`, or the latest ones when `before` is null. */
  listHands(before: number | null, limit: number): string[];
  appendLog(entries: LogEntry[]): void;
  readLog(): LogEntry[];
  /** Forget every hand and log entry (a new game is starting). */
  clear(): void;
}

export interface RoomDeps {
  randomInt: RandomInt;
  store: RoomStore;
}

export interface RoomInit {
  code: string;
  /** Secret device token of the creator, who becomes the host. */
  hostToken: string;
  hostName: string;
  /** Untrusted initial settings patch from the create-room form. */
  settings?: unknown;
  now: number;
}

/** A message for one connection. With `close`, the socket is closed right after sending. */
export interface Outgoing {
  connId: string;
  message: ServerMessage;
  close?: boolean;
}

/** Opaque to the caller: plain JSON that `restoreRoom` understands. */
export type RoomSnapshot = { v: number } & Record<string, unknown>;

/**
 * The whole game server for one room, as a synchronous state machine with no
 * I/O of its own. The caller (a Durable Object in production, a plain loop in
 * tests) owns sockets, the clock, persistence and timers:
 *
 *   1. call one of the handle* methods with the current time,
 *   2. send everything from `takeOutgoing()`,
 *   3. persist `snapshot()`,
 *   4. schedule a wake-up for `nextAlarmAt()` and call `handleAlarm(now)` then.
 *
 * The process may be restarted between any two calls, so every bit of state
 * that matters must be in the snapshot (plus the store).
 */
export interface RoomApi {
  snapshot(): RoomSnapshot;
  /**
   * After a restore: the ids of sockets that are really still open. Anything
   * else the snapshot remembers is treated as disconnected.
   */
  syncConnections(liveConnIds: string[], now: number): void;
  /** A parsed JSON message from a socket. Untrusted: must never throw on bad input. */
  handleMessage(connId: string, message: unknown, now: number): void;
  handleDisconnect(connId: string, now: number): void;
  /** Run every timer that is due at `now`. Safe to call early or late. */
  handleAlarm(now: number): void;
  /** When `handleAlarm` next needs to run, or null when nothing is pending. */
  nextAlarmAt(): number | null;
  /** Messages produced since the last call, in order. */
  takeOutgoing(): Outgoing[];
  info(): RoomInfoResponse;
  /** Last time a person (not a bot or timer) did something, for expiring abandoned rooms. */
  lastActiveAt(): number;
}
