/**
 * Per-viewer `RoomView`s. The parts every viewer shares are built once per
 * broadcast; only `you` and the hand (hole-card visibility) differ.
 */
import { canRabbitHunt, canShowCards, choiceFor, handViewFor, legalActionsFor } from '../engine';
import type {
  BlindsView,
  HandView,
  LedgerRow,
  PlayerView,
  RoomView,
  SeatRequestView,
  YouView,
} from '../protocol';
import { blindElapsed, eligiblePlayers, nextSeating, nextVariant } from './flow';
import {
  handLive,
  handSeatOf,
  isBusted,
  isConnected,
  levelBlinds,
  type PlayerRec,
  type RoomState,
} from './state';

function playerStatus(s: RoomState, p: PlayerRec): PlayerView['status'] {
  if (p.seat === null) return 'active';
  if (isBusted(s, p)) return 'busted';
  return p.away ? 'away' : 'active';
}

/** Chips behind right now (the engine's split while dealt into a live hand). */
function chipsBehind(s: RoomState, p: PlayerRec): number {
  if (handLive(s)) {
    const hs = s.hand!.state.seats.find((q) => q.playerId === p.id);
    if (hs) return hs.stack;
  }
  return p.stack;
}

function blindsView(s: RoomState, now: number): BlindsView {
  const bp = s.blinds;
  const cur = levelBlinds(s.settings, bp.level);
  const sched = s.settings.blindSchedule;
  const view: BlindsView = { level: bp.level + 1, sb: cur.sb, bb: cur.bb, ante: cur.ante, next: null, remaining: null, levelEndsAt: null };
  if (sched.mode === 'off') return view;
  view.next = levelBlinds(s.settings, bp.level + 1);
  if (sched.mode === 'hands') view.remaining = { unit: 'hands', value: Math.max(0, sched.interval - bp.hands) };
  else if (sched.mode === 'orbits') view.remaining = { unit: 'orbits', value: Math.max(0, sched.interval - bp.orbits) };
  else {
    const left = Math.max(0, sched.interval * 60_000 - blindElapsed(s, now));
    view.remaining = { unit: 'ms', value: left };
    if (bp.clockSince !== null) view.levelEndsAt = now + left;
  }
  return view;
}

/** Everything in a `RoomView` except `you` and `hand`. */
export type SharedView = Omit<RoomView, 'you' | 'hand'>;

export function sharedView(s: RoomState, now: number): SharedView {
  // Players who could play but will sit out the next deal until the big blind reaches them.
  const waiting = new Set<string>();
  if (s.phase === 'running' || s.phase === 'paused') {
    const eligible = eligiblePlayers(s);
    const next = eligible.length >= 2 ? nextSeating(s, eligible) : null;
    if (next) for (const p of eligible) if (!next.players.includes(p)) waiting.add(p.id);
  }
  const players: PlayerView[] = s.players
    .filter((p) => !p.removed && (p.seat !== null || p.id === s.hostId || isConnected(s, p)))
    .map((p) => ({
      id: p.id,
      name: p.name,
      seat: p.seat,
      stack: chipsBehind(s, p),
      status: playerStatus(s, p),
      connected: isConnected(s, p),
      isBot: p.isBot,
      botLevel: p.botLevel,
      timeChips: p.timeChips,
      rebuys: p.rebuys,
      place: p.place,
      waitingForBigBlind: waiting.has(p.id),
      leaving: p.leaving !== null,
    }));
  const seats: (string | null)[] = Array.from({ length: s.settings.maxSeats }, () => null);
  for (const p of s.players) if (p.seat !== null && !p.removed && p.seat < seats.length) seats[p.seat] = p.id;
  const seatRequests: SeatRequestView[] = s.seatRequests.map((r) => ({
    playerId: r.playerId,
    name: s.players.find((p) => p.id === r.playerId)?.name ?? '',
    seat: r.seat,
  }));
  const ledger: LedgerRow[] = s.players
    .filter((p) => p.boughtIn)
    .map((p) => ({
      playerId: p.id,
      name: p.name,
      buyIn: p.buyIn,
      cashOut: p.cashOut,
      stack: p.stack,
      net: p.stack + p.cashOut - p.buyIn,
      rebuys: p.rebuys,
    }));
  return {
    code: s.code,
    serverNow: now,
    phase: s.phase,
    stopAfterHand: s.stopAfterHand,
    endAfterHand: s.endAfterHand,
    settings: { ...s.settings, variants: [...s.settings.variants], blindSchedule: { ...s.settings.blindSchedule, levels: s.settings.blindSchedule.levels.map((l) => ({ ...l })) } },
    hostId: s.hostId,
    players,
    seats,
    seatRequests,
    blinds: blindsView(s, now),
    variant: {
      next: nextVariant(s),
      handsLeft: s.settings.variantHands > 0 ? Math.max(0, s.settings.variantHands - s.variantDealt) : null,
    },
    handCount: s.handCount,
    nextHandAt: s.nextHandAt,
    ledger,
    // Counted all along, so turning stats on mid-game shows complete numbers.
    stats: s.settings.stats ? (JSON.parse(JSON.stringify(s.stats)) as RoomView['stats']) : {},
    result: s.result ? (JSON.parse(JSON.stringify(s.result)) as RoomView['result']) : null,
  };
}

/** The hand as seen from a seat of that hand (null = not dealt in), with the room's timers filled in. */
export function handView(s: RoomState, viewerSeat: number | null): HandView | null {
  const h = s.hand;
  if (!h) return null;
  const view = handViewFor(h.state, viewerSeat);
  if (h.state.waiting.kind === 'action') {
    view.actionDeadline = h.deadline;
    view.actionTotalMs = h.totalMs;
  }
  if (view.ritVote) view.ritVote.deadline = h.ritDeadline ?? 0;
  // The disconnected-player fallback is not a clock for the players who are here.
  if (view.choice && !h.fallback) {
    view.choice.deadline = h.deadline;
    view.choice.totalMs = h.totalMs;
  }
  if (h.equity && s.settings.showEquity) {
    for (const seat of view.seats) {
      const e = h.equity.find((x) => x.seat === seat.seat);
      if (e && !seat.folded) seat.equity = e.equity;
    }
  }
  return view;
}

/** Which of the viewer's hole cards the table can see, one entry per card held. */
function shownCardsOf(s: RoomState, handSeat: number | null): boolean[] {
  const seat = handSeat === null ? undefined : s.hand?.state.seats.find((x) => x.seat === handSeat);
  return seat ? seat.shown.slice() : [];
}

export function youView(s: RoomState, p: PlayerRec): YouView {
  const h = s.hand;
  const hs = handSeatOf(s, p.id);
  const st = h?.state;
  const complete = st?.waiting.kind === 'complete';
  let mustVoteRit = false;
  if (st && hs !== null && st.waiting.kind === 'ritVote') {
    mustVoteRit = st.waiting.seats.includes(hs) && (st.ritVotes?.find((v) => v.seat === hs)?.agree ?? null) === null;
  }
  return {
    playerId: p.id,
    isHost: p.id === s.hostId,
    seat: p.seat,
    legal: st && hs !== null && !complete ? legalActionsFor(st, hs) : null,
    mustVoteRit,
    mustChoose: st && hs !== null ? choiceFor(st, hs) : null,
    canShow: !!st && hs !== null && complete && s.settings.allowShowCards && canShowCards(st, hs),
    shownCards: shownCardsOf(s, hs),
    canRabbit: !!st && hs !== null && complete && s.settings.rabbitHunt && canRabbitHunt(st),
    seatRequested: s.seatRequests.some((r) => r.playerId === p.id),
  };
}

/** Builds views for many viewers, sharing work between them. */
export class ViewBuilder {
  private readonly shared: SharedView;
  private readonly hands = new Map<number, HandView | null>();

  constructor(
    private readonly s: RoomState,
    now: number,
  ) {
    this.shared = sharedView(s, now);
  }

  viewFor(p: PlayerRec): RoomView {
    const seat = handSeatOf(this.s, p.id);
    const key = seat ?? -1;
    let hand = this.hands.get(key);
    if (hand === undefined) {
      hand = handView(this.s, seat);
      this.hands.set(key, hand);
    }
    return { ...this.shared, you: youView(this.s, p), hand };
  }
}
