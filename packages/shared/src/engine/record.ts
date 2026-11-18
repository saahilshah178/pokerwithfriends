import type { Card } from '../cards';
import type { HandRecord, HandRecordPlayer, HandSummary } from '../protocol';
import type { RandomInt } from './deck';
import { computeEquity, type EquityOptions } from './equity';
import type { HandState } from './hand';

/** A player in a stored hand record: the public `cards` plus the real hole cards. */
export interface StoredHandRecordPlayer extends HandRecordPlayer {
  /** Real hole cards. Server only. */
  hole: [Card, Card];
  /** Which hole cards were shown at the table. */
  shown: [boolean, boolean];
  /** Chips won from pots. */
  won: number;
  /** Net chips from the 7-2 bounty. */
  bounty: number;
}

/**
 * What the room persists for each finished hand. A superset of protocol
 * `HandRecord`: `players[].cards` holds only publicly shown cards, and
 * `players[].hole` the real ones. Never send it as is; use `viewHandRecord`.
 */
export interface StoredHandRecord extends HandRecord {
  players: StoredHandRecordPlayer[];
}

/** Room-supplied details for `buildHandRecord`. */
export interface HandRecordMeta {
  /** Display name per player id (falls back to the id). */
  names: Record<string, string>;
  startedAt: number;
  endedAt: number;
  /** 1-based blind level. */
  level: number;
}

function publicCards(shown: [boolean, boolean], hole: [Card, Card], gone: boolean): [Card | null, Card | null] | null {
  if (gone && !shown[0] && !shown[1]) return null;
  return [shown[0] ? hole[0] : null, shown[1] ? hole[1] : null];
}

/**
 * Builds the stored record of a completed hand. Call it when
 * `state.waiting.kind === 'complete'`, and again after `showCards` or
 * `rabbitHunt` to refresh it (it is a pure function of the state).
 */
export function buildHandRecord(state: HandState, meta: HandRecordMeta): StoredHandRecord {
  if (state.waiting.kind !== 'complete') throw new Error('buildHandRecord: hand is not complete');
  return {
    n: state.n,
    startedAt: meta.startedAt,
    endedAt: meta.endedAt,
    level: meta.level,
    sb: state.blinds.sb,
    bb: state.blinds.bb,
    ante: state.blinds.ante,
    buttonSeat: state.buttonSeat,
    sbSeat: state.sbSeat,
    bbSeat: state.bbSeat,
    players: state.seats.map((p) => ({
      seat: p.seat,
      playerId: p.playerId,
      name: meta.names[p.playerId] ?? p.playerId,
      startStack: p.startStack,
      endStack: p.stack,
      cards: publicCards(p.shown, p.cards, p.folded || p.mucked),
      hole: [p.cards[0], p.cards[1]],
      shown: [p.shown[0], p.shown[1]],
      won: p.won,
      bounty: p.bounty,
    })),
    actions: state.log.map((a) => ({ ...a })),
    boards: state.boards.map((b) => b.slice()),
    rabbit: state.rabbit ? state.rabbit.slice() : null,
    totalPot: state.pots.reduce((a, p) => a + p.amount, 0),
    results: JSON.parse(JSON.stringify(state.results ?? [])),
  };
}

/** The record as `viewerPlayerId` may see it: their own hole cards plus shown cards only. */
export function viewHandRecord(stored: StoredHandRecord, viewerPlayerId: string | null): HandRecord {
  return {
    n: stored.n,
    startedAt: stored.startedAt,
    endedAt: stored.endedAt,
    level: stored.level,
    sb: stored.sb,
    bb: stored.bb,
    ante: stored.ante,
    buttonSeat: stored.buttonSeat,
    sbSeat: stored.sbSeat,
    bbSeat: stored.bbSeat,
    players: stored.players.map((p) => ({
      seat: p.seat,
      playerId: p.playerId,
      name: p.name,
      startStack: p.startStack,
      endStack: p.endStack,
      cards: p.playerId === viewerPlayerId ? [p.hole[0], p.hole[1]] : p.cards ? [p.cards[0], p.cards[1]] : null,
    })),
    actions: stored.actions.map((a) => ({ ...a })),
    boards: stored.boards.map((b) => b.slice()),
    rabbit: stored.rabbit ? stored.rabbit.slice() : null,
    totalPot: stored.totalPot,
    results: JSON.parse(JSON.stringify(stored.results)),
  };
}

/** One-line summary for the hand-history list. Hides cards the viewer never saw. */
export function summarizeHand(stored: StoredHandRecord, viewerPlayerId: string | null): HandSummary {
  const bySeat = new Map<number, number>();
  for (const r of stored.results) for (const w of r.winners) bySeat.set(w.seat, (bySeat.get(w.seat) ?? 0) + w.amount);
  const winners = stored.players
    .filter((p) => (bySeat.get(p.seat) ?? 0) > 0)
    .map((p) => ({ playerId: p.playerId, name: p.name, amount: bySeat.get(p.seat)! }))
    .sort((a, b) => b.amount - a.amount);
  const me = viewerPlayerId === null ? undefined : stored.players.find((p) => p.playerId === viewerPlayerId);
  return {
    n: stored.n,
    endedAt: stored.endedAt,
    totalPot: stored.totalPot,
    board: (stored.boards[0] ?? []).slice(),
    winners,
    yourCards: me ? [me.hole[0], me.hole[1]] : null,
    yourNet: me ? me.endStack - me.startStack : null,
  };
}

/**
 * Win probabilities for `HandSeatView.equity` while hands are face up in an
 * all-in runout (`state.runout` and not complete). Returns one entry per live
 * seat, or null when not applicable. When running it twice, the result is the
 * average over both boards (each board's equity treats the other board's
 * extra cards as dead).
 */
export function runoutEquity(
  state: HandState,
  randomInt: RandomInt,
  opts: EquityOptions = {},
): { seat: number; equity: number }[] | null {
  if (!state.runout || state.waiting.kind === 'complete') return null;
  const liveSeats = state.seats.filter((p) => !p.folded);
  const hands = liveSeats.map((p) => [p.cards[0], p.cards[1]] as [Card, Card]);
  const totals = new Array<number>(liveSeats.length).fill(0);
  for (const board of state.boards) {
    const dead = state.boards.flat().filter((c) => !board.includes(c));
    const eq = computeEquity(hands, board, randomInt, { ...opts, dead: [...(opts.dead ?? []), ...dead] });
    eq.forEach((e, i) => (totals[i]! += e / state.boards.length));
  }
  return liveSeats.map((p, i) => ({ seat: p.seat, equity: totals[i]! }));
}
