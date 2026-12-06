import type { Card } from '../cards';
import type { HandRecord, HandRecordPlayer, HandSummary } from '../protocol';
import { isVariantId, type VariantId } from '../variants';
import type { RandomInt } from './deck';
import { computeEquity, type EquityOptions } from './equity';
import type { HandState } from './hand';

/** A player in a stored hand record: the public `cards` plus the real hole cards. */
export interface StoredHandRecordPlayer extends HandRecordPlayer {
  /** Real hole cards held at the end of the hand. Server only. */
  hole: Card[];
  /** Which hole cards were shown at the table, parallel to `hole`. */
  shown: boolean[];
  /**
   * Real cards the player threw away or traded in. Server only (records
   * stored before variants existed lack it). `discarded` itself is always
   * empty in a stored record; `viewHandRecord` fills it for the owner.
   */
  discardedHole?: Card[];
  /** Chips won from pots. */
  won: number;
  /** Net chips from the 7-2 bounty. */
  bounty: number;
}

/**
 * What the room persists for each finished hand. A superset of protocol
 * `HandRecord`: `players[].cards` holds only publicly shown cards, and
 * `players[].hole` the real ones. Never send it as is; use `viewHandRecord`.
 * Records stored by an older engine (no `variant`, no `discarded`) are
 * still accepted everywhere and read as Texas Hold'em.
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

function publicCards(shown: readonly boolean[], hole: readonly Card[], gone: boolean): (Card | null)[] | null {
  if (gone && !shown.some(Boolean)) return null;
  return hole.map((c, k) => (shown[k] ? c : null));
}

function variantOf(stored: { variant?: unknown }): VariantId {
  return isVariantId(stored.variant) ? stored.variant : 'holdem';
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
    variant: state.variant,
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
      discarded: [],
      hole: p.cards.slice(),
      shown: p.shown.slice(),
      discardedHole: p.discarded.slice(),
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

/**
 * The record as `viewerPlayerId` may see it: their own hole cards and their
 * own discards, plus cards shown at the table. Nobody else's discards.
 */
export function viewHandRecord(stored: StoredHandRecord, viewerPlayerId: string | null): HandRecord {
  return {
    n: stored.n,
    variant: variantOf(stored),
    startedAt: stored.startedAt,
    endedAt: stored.endedAt,
    level: stored.level,
    sb: stored.sb,
    bb: stored.bb,
    ante: stored.ante,
    buttonSeat: stored.buttonSeat,
    sbSeat: stored.sbSeat,
    bbSeat: stored.bbSeat,
    players: stored.players.map((p) => {
      const mine = viewerPlayerId !== null && p.playerId === viewerPlayerId;
      return {
        seat: p.seat,
        playerId: p.playerId,
        name: p.name,
        startStack: p.startStack,
        endStack: p.endStack,
        cards: mine ? p.hole.slice() : p.cards ? p.cards.slice() : null,
        discarded: mine ? (p.discardedHole ?? []).slice() : [],
      };
    }),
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
    variant: variantOf(stored),
    endedAt: stored.endedAt,
    totalPot: stored.totalPot,
    board: (stored.boards[0] ?? []).slice(),
    winners,
    yourCards: me ? me.hole.slice() : null,
    yourNet: me ? me.endStack - me.startStack : null,
  };
}

/**
 * Win probabilities for `HandSeatView.equity` while hands are face up in an
 * all-in runout (`state.runout && state.faceUp`, not complete; before a
 * pending discard hands are face down and this returns null). Returns one
 * entry per live seat, or null when not applicable. Follows the variant's
 * rules. With two boards (run twice, or Double Board) the result is the
 * average over both boards, each half of the pot going to its board's
 * winner (each board's equity treats the other board's cards as dead).
 * Discarded cards are hidden information and are treated as unseen.
 */
export function runoutEquity(
  state: HandState,
  randomInt: RandomInt,
  opts: EquityOptions = {},
): { seat: number; equity: number }[] | null {
  if (!state.runout || !state.faceUp || state.waiting.kind === 'complete') return null;
  const liveSeats = state.seats.filter((p) => !p.folded);
  const hands = liveSeats.map((p) => p.cards.slice());
  const totals = new Array<number>(liveSeats.length).fill(0);
  for (const board of state.boards) {
    const dead = state.boards.flat().filter((c) => !board.includes(c));
    const eq = computeEquity(hands, board, randomInt, { ...opts, variant: state.variant, dead: [...(opts.dead ?? []), ...dead] });
    eq.forEach((e, i) => (totals[i]! += e / state.boards.length));
  }
  return liveSeats.map((p, i) => ({ seat: p.seat, equity: totals[i]! }));
}
