/**
 * Game flow: when hands are dealt, driving the engine through a hand, every
 * timer (turn deadlines, bots, pacing, run-it-twice votes, the next deal),
 * blind levels, and what happens when a hand completes.
 */
import {
  advance,
  applyAction,
  applyChoice,
  buildHandRecord,
  chipsInMiddle,
  choiceFor,
  declineRunItTwice,
  defaultChoice,
  finalStacks,
  forceAction,
  forceChoices,
  legalActionsFor,
  runoutEquity,
  shuffleDeck,
  startHand,
  voteRunItTwice,
  type HandSeatState,
  type HandState,
  type HandWaiting,
  type PlayerAction,
  type StepResult,
} from '../engine';
import {
  botRunItTwiceVote,
  botThinkTimeMs,
  decideBotAction,
  decideBotChoice,
  type BotChoiceContext,
  type BotContext,
} from '../bots';
import type { BotLevel, ChoiceKind } from '../protocol';
import { STREETS, variantRules, type VariantId } from '../variants';
import {
  BOT_DISCARD_MS,
  BOT_QUICK_CHOICE_MS,
  DEAL_RESUME_DELAY_MS,
  DISCONNECTED_FALLBACK_MS,
  MAX_STEPS_PER_CALL,
  RIT_VOTE_MS,
  RUN_TWICE_EXTRA_DELAY_MS,
  RUNOUT_STREET_DELAY_MS,
  SHOWDOWN_DELAY_MS,
  STREET_DELAY_MS,
} from './constants';
import { gameName, HOLDEM_NAME } from './format';
import { applyStack, leaveSeat } from './seats';
import {
  emptyStats,
  handLive,
  inLiveHand,
  isConnected,
  levelBlinds,
  playerOfHandSeat,
  seatedPlayers,
  type Ctx,
  type PlayerRec,
  type RoomState,
} from './state';

// ───────── Dealing conditions ─────────

/** Seated players who would be dealt in now. */
export function eligiblePlayers(s: RoomState): PlayerRec[] {
  return seatedPlayers(s).filter((p) => p.stack > 0 && p.leaving === null && (!p.away || s.settings.dealAwayPlayers));
}

/** Whether a new hand may be dealt right now (ignoring the scheduled time). */
export function canDeal(s: RoomState): boolean {
  if (s.phase !== 'running' || handLive(s)) return false;
  const eligible = eligiblePlayers(s);
  if (eligible.length < 2 || !eligible.some((p) => !p.away)) return false;
  // Every authenticated connection belongs to a human.
  return s.conns.length > 0;
}

// ───────── Blind levels ─────────

/** The game clock runs while the game is running and a hand is live or can be dealt. */
function clockShouldRun(s: RoomState): boolean {
  return s.phase === 'running' && (handLive(s) || canDeal(s));
}

export function blindElapsed(s: RoomState, now: number): number {
  const bp = s.blinds;
  return bp.clockMs + (bp.clockSince !== null ? Math.max(0, now - bp.clockSince) : 0);
}

export function syncClock(c: Ctx): void {
  const bp = c.s.blinds;
  const run = clockShouldRun(c.s);
  if (run && bp.clockSince === null) bp.clockSince = c.now;
  else if (!run && bp.clockSince !== null) {
    bp.clockMs += Math.max(0, c.now - bp.clockSince);
    bp.clockSince = null;
  } else return;
  if (c.s.settings.blindSchedule.mode === 'minutes') c.touch();
}

/** Restart level progress at `level` (0-based): used by setBlindLevel, base blind changes and schedule changes. */
export function resetBlindProgress(c: Ctx, level: number): void {
  const bp = c.s.blinds;
  bp.level = level;
  bp.hands = 0;
  bp.orbits = 0;
  bp.orbit = null;
  bp.clockMs = 0;
  if (bp.clockSince !== null) bp.clockSince = c.now;
  bp.skipHand = handLive(c.s) ? c.s.hand!.state.n : null;
  c.touch();
}

/** Called right before a deal: moves up a level when the schedule says so. */
function levelUpIfDue(c: Ctx): void {
  const s = c.s;
  const bp = s.blinds;
  const sched = s.settings.blindSchedule;
  const levelMs = sched.interval * 60_000;
  let due = false;
  if (sched.mode === 'hands') due = bp.hands >= sched.interval;
  else if (sched.mode === 'orbits') due = bp.orbits >= sched.interval;
  else if (sched.mode === 'minutes') due = blindElapsed(s, c.now) >= levelMs;
  if (!due) return;
  let carry = 0;
  if (sched.mode === 'minutes') {
    carry = blindElapsed(s, c.now) - levelMs;
    if (carry >= levelMs) carry = 0;
  }
  bp.level += 1;
  bp.hands = 0;
  bp.orbits = 0;
  bp.orbit = null;
  bp.clockMs = carry;
  if (bp.clockSince !== null) bp.clockSince = c.now;
  const lvl = levelBlinds(s.settings, bp.level);
  const e = { t: 'blindsUp', level: bp.level + 1, sb: lvl.sb, bb: lvl.bb, ante: lvl.ante } as const;
  c.event(e);
  c.touch();
}

// ───────── The pump: run everything that is due ─────────

/**
 * Keep the game moving: auto-act for away and leaving players, run every due
 * timer, deal when it is time, and keep the schedule consistent. Idempotent.
 */
export function pump(c: Ctx): void {
  for (let i = 0; i < MAX_STEPS_PER_CALL; i++) {
    syncSchedule(c);
    if (!step(c)) break;
  }
  syncSchedule(c);
  syncClock(c);
}

/** Next-hand timer and the disconnected-player fallback deadline. */
function syncSchedule(c: Ctx): void {
  const s = c.s;
  if (handLive(s)) {
    const h = s.hand!;
    const w = h.state.waiting;
    if (w.kind === 'choice' && s.settings.turnTimeSec === 0) {
      // No clock, but nobody offline may hold the table up for ever.
      const offline = offlineChoosers(s, w.seats).length > 0;
      if (offline && h.deadline === null) {
        h.deadline = c.now + DISCONNECTED_FALLBACK_MS;
        h.totalMs = DISCONNECTED_FALLBACK_MS;
        h.fallback = true;
        c.touch();
      } else if (!offline && h.fallback) {
        h.deadline = null;
        h.totalMs = null;
        h.fallback = false;
        c.touch();
      }
    }
    if (w.kind === 'action') {
      const p = playerOfHandSeat(s, w.seat);
      if (p && !p.isBot) {
        const connected = isConnected(s, p);
        if (h.deadline === null && !connected) {
          h.deadline = c.now + DISCONNECTED_FALLBACK_MS;
          h.totalMs = DISCONNECTED_FALLBACK_MS;
          h.fallback = true;
          c.touch();
        } else if (h.fallback && connected) {
          h.deadline = null;
          h.totalMs = null;
          h.fallback = false;
          c.touch();
        }
      }
    }
    if (s.nextHandAt !== null) {
      s.nextHandAt = null;
      c.touch();
    }
    return;
  }
  if (canDeal(s)) {
    if (s.nextHandAt === null) {
      s.nextHandAt = Math.max(c.now + DEAL_RESUME_DELAY_MS, s.dealNotBefore);
      c.touch();
    }
  } else if (s.nextHandAt !== null) {
    s.nextHandAt = null;
    c.touch();
  }
}

/** Does one due thing. Returns false when nothing is due. */
function step(c: Ctx): boolean {
  const s = c.s;
  const now = c.now;
  if (handLive(s)) {
    const h = s.hand!;
    const st = h.state;
    const w = st.waiting;
    if (w.kind === 'action') {
      const p = playerOfHandSeat(s, w.seat);
      if (!p || p.removed || p.leaving !== null) {
        return applyStep(c, applyAction(st, w.seat, { type: 'fold' }, { auto: true }));
      }
      if (p.away) return applyStep(c, forceAction(st));
      if (p.isBot) {
        if (h.botAt === null || h.botAt > now) return false;
        return botAct(c, p, w.seat);
      }
      if (h.deadline === null || h.deadline > now) return false;
      const ok = applyStep(c, forceAction(st));
      if (ok) countTimeout(s, p);
      return ok;
    }
    if (w.kind === 'choice') return choiceStep(c, w.seats);
    if (w.kind === 'ritVote') {
      for (const seat of w.seats) {
        const p = playerOfHandSeat(s, seat);
        if (!p || p.removed || p.leaving !== null || p.away) return applyStep(c, voteRunItTwice(st, seat, false));
        if (p.isBot) return applyStep(c, voteRunItTwice(st, seat, safeBotVote(c, p.botLevel ?? 'medium')));
      }
      if (h.ritDeadline !== null && h.ritDeadline <= now) return applyStep(c, declineRunItTwice(st));
      return false;
    }
    if (w.kind === 'advance') {
      if (h.advanceAt === null || h.advanceAt > now) return false;
      return applyStep(c, advance(st));
    }
    return false;
  }
  if (s.nextHandAt !== null && s.nextHandAt <= now && canDeal(s)) {
    deal(c);
    return true;
  }
  return false;
}

/** A human ran out of time: enough of that in a row and they are marked away. */
function countTimeout(s: RoomState, p: PlayerRec): void {
  p.timeouts += 1;
  const limit = s.settings.awayAfterTimeouts;
  if (limit > 0 && p.timeouts >= limit && !p.away) {
    p.away = true;
    p.timeouts = 0;
  }
}

/** Undecided humans who are really at the table (not away or leaving: those are answered at once). */
function activeChoosers(s: RoomState, seats: number[]): { seat: number; p: PlayerRec }[] {
  return seats
    .map((seat) => ({ seat, p: playerOfHandSeat(s, seat) }))
    .filter((x): x is { seat: number; p: PlayerRec } => !!x.p && !x.p.isBot && !x.p.removed && x.p.leaving === null && !x.p.away);
}

/** Of those, the ones without a connection. */
function offlineChoosers(s: RoomState, seats: number[]): { seat: number; p: PlayerRec }[] {
  return activeChoosers(s, seats).filter((x) => !isConnected(s, x.p));
}

/** One due thing in a choice phase, where every listed seat decides on its own. */
function choiceStep(c: Ctx, seats: number[]): boolean {
  const s = c.s;
  const h = s.hand!;
  for (const seat of seats) {
    const p = playerOfHandSeat(s, seat);
    if (!p || p.removed || p.leaving !== null || p.away) return autoChoose(c, seat);
  }
  for (const b of h.botChoices) {
    const p = playerOfHandSeat(s, b.seat);
    if (b.at <= c.now && p?.isBot && seats.includes(b.seat)) return botChoose(c, p, b.seat);
  }
  if (h.deadline === null || h.deadline > c.now) return false;
  if (h.fallback) {
    // Only the offline players ran out of time; the others have no clock.
    const late = offlineChoosers(s, seats)[0];
    if (!late) return false;
    const ok = autoChoose(c, late.seat);
    if (ok) countTimeout(s, late.p);
    return ok;
  }
  const late = activeChoosers(s, seats).map((x) => x.p);
  const ok = applyStep(c, forceChoices(h.state, c.deps.randomInt));
  if (ok) for (const p of late) countTimeout(s, p);
  return ok;
}

/** The default decision for `seat`, as for a timeout or an away player. */
function autoChoose(c: Ctx, seat: number): boolean {
  const st = c.s.hand!.state;
  const choice = defaultChoice(st, seat, c.deps.randomInt);
  if (!choice) return false;
  return applyStep(c, applyChoice(st, seat, choice, c.deps.randomInt, { auto: true }));
}

/** Take a successful engine transition: events, timers, completion. */
export function applyStep(c: Ctx, r: StepResult): boolean {
  if (!r.ok) return false;
  const h = c.s.hand!;
  const prev = h.state.waiting;
  h.state = r.state;
  for (const e of r.events) c.event(e);
  c.touch();
  onTransition(c, prev);
  if (r.state.waiting.kind === 'complete') finishHand(c);
  return true;
}

/** Arm the timers for whatever the hand now waits for. */
function onTransition(c: Ctx, prev: HandWaiting): void {
  const s = c.s;
  const h = s.hand!;
  const st = h.state;
  const w = st.waiting;
  // Another decision of the same choice phase came in: its clocks keep running.
  const samePhase = w.kind === 'choice' && prev.kind === 'choice' && prev.choice === w.choice;
  const kept = { deadline: h.deadline, totalMs: h.totalMs, fallback: h.fallback };
  h.deadline = null;
  h.totalMs = null;
  h.fallback = false;
  h.botAt = null;
  h.advanceAt = null;
  h.botChoices = w.kind === 'choice' && samePhase ? h.botChoices.filter((b) => w.seats.includes(b.seat)) : [];
  if (w.kind !== 'ritVote') h.ritDeadline = null;
  if (w.kind === 'choice') {
    if (samePhase) Object.assign(h, kept);
    else startChoiceClocks(c, w.choice, w.seats);
  } else if (w.kind === 'action') {
    const p = playerOfHandSeat(s, w.seat);
    if (p?.isBot) {
      const ctx = botContext(st, w.seat, p.botLevel ?? 'medium');
      let ms = 1000;
      try {
        if (ctx) ms = botThinkTimeMs(ctx, c.deps.randomInt);
      } catch {
        ms = 1000;
      }
      h.botAt = c.now + (Number.isFinite(ms) ? Math.max(0, Math.min(60_000, Math.round(ms))) : 1000);
    } else if (p) {
      const turn = s.settings.turnTimeSec;
      if (turn > 0) {
        h.deadline = c.now + turn * 1000;
        h.totalMs = turn * 1000;
      } else if (!isConnected(s, p)) {
        h.deadline = c.now + DISCONNECTED_FALLBACK_MS;
        h.totalMs = DISCONNECTED_FALLBACK_MS;
        h.fallback = true;
      }
    }
  } else if (w.kind === 'ritVote') {
    if (prev.kind !== 'ritVote' || h.ritDeadline === null) h.ritDeadline = c.now + RIT_VOTE_MS;
  } else if (w.kind === 'advance') {
    const delay = st.stage === 'showdown' ? SHOWDOWN_DELAY_MS : st.runout ? RUNOUT_STREET_DELAY_MS : STREET_DELAY_MS;
    h.advanceAt = c.now + delay;
  }
  updateEquity(c);
}

/** A new choice phase: the humans' clock, and when each bot answers. */
function startChoiceClocks(c: Ctx, kind: ChoiceKind, seats: number[]): void {
  const s = c.s;
  const h = s.hand!;
  const timing = kind === 'discard' ? BOT_DISCARD_MS : BOT_QUICK_CHOICE_MS;
  const bots = seats.filter((seat) => playerOfHandSeat(s, seat)?.isBot);
  h.botChoices = bots.map((seat, k) => ({ seat, at: c.now + timing.min + c.deps.randomInt(timing.spread + 1) + k * timing.stagger }));
  const turn = s.settings.turnTimeSec;
  if (turn > 0 && bots.length < seats.length) {
    h.deadline = c.now + turn * 1000;
    h.totalMs = turn * 1000;
  }
}

function updateEquity(c: Ctx): void {
  const h = c.s.hand!;
  const st = h.state;
  if (!c.s.settings.showEquity || !st.runout || !st.faceUp || st.waiting.kind === 'complete') {
    h.equity = null;
    h.equityKey = null;
    return;
  }
  const key = st.boards.map((b) => b.join('')).join('|');
  if (key === h.equityKey) return;
  h.equity = runoutEquity(st, c.deps.randomInt);
  h.equityKey = key;
}

function safeBotVote(c: Ctx, level: BotLevel): boolean {
  try {
    return botRunItTwiceVote(level, c.deps.randomInt) === true;
  } catch {
    return false;
  }
}

// ───────── Bots ─────────

/** Dealt-in players from `idx` clockwise to the button: 0 = button, 1 = cutoff, n-1 = small blind. */
function seatsFromButton(st: HandState, idx: number): number {
  const buttonIdx = st.seats.findIndex((p) => p.seat === st.buttonSeat);
  return buttonIdx >= 0 ? (buttonIdx - idx + st.seats.length) % st.seats.length : 0;
}

/** Exactly what a player in `seat` can see, in the shape the bot brain wants. */
export function botContext(st: HandState, seat: number, level: BotLevel): BotContext | null {
  const legal = legalActionsFor(st, seat);
  const idx = st.seats.findIndex((p) => p.seat === seat);
  const me = st.seats[idx];
  if (!legal || !me) return null;
  const n = st.seats.length;
  const liveSeats = st.seats.filter((p) => !p.folded);
  const opponents = liveSeats.filter((p) => p !== me);
  const discard = variantRules(st.variant).discard;
  const redrew = new Set(st.log.filter((a) => a.type === 'redraw').map((a) => a.seat));
  const canAct = (i: number) => {
    const p = st.seats[i];
    return !!p && !p.folded && !p.allIn;
  };
  // Last to act this round: the big blind preflop, the button afterwards.
  const lastSeat = st.street === 'preflop' ? st.bbSeat : st.buttonSeat;
  const lastIdx = st.seats.findIndex((p) => p.seat === lastSeat);
  let behind = 0;
  if (idx !== lastIdx && lastIdx >= 0) {
    for (let k = 1; k < n; k++) {
      const i = (idx + k) % n;
      if (canAct(i)) behind++;
      if (i === lastIdx) break;
    }
  }
  const aggressive = (t: string) => t === 'bet' || t === 'raise';
  const streetIdx = STREETS.indexOf(st.street);
  const prevStreet = streetIdx > 0 ? STREETS[streetIdx - 1] : undefined;
  let lastAggPrev: number | null = null;
  if (prevStreet) for (const a of st.log) if (a.street === prevStreet && aggressive(a.type)) lastAggPrev = a.seat;
  return {
    level,
    variant: st.variant,
    betLimit: st.options.betLimit,
    hole: me.cards.slice(),
    holeShown: me.shown.slice(),
    board: (st.boards[0] ?? []).slice(),
    boards: st.boards.map((b) => b.slice()),
    street: st.street,
    discardsToCome: discard && !st.discardDone ? discard.count : 0,
    opponentsShown: opponents.map(shownCards),
    opponentsRedrew: opponents.filter((p) => redrew.has(p.seat)).length,
    legal,
    pot: chipsInMiddle(st),
    currentBet: st.currentBet,
    myBet: me.bet,
    stack: me.stack,
    bigBlind: st.blinds.bb,
    playersInHand: liveSeats.length,
    playersWithChips: liveSeats.filter((p) => !p.allIn).length,
    playersBehind: behind,
    seatsFromButton: seatsFromButton(st, idx),
    tableSize: n,
    raisesThisRound: st.log.filter((a) => a.street === st.street && aggressive(a.type)).length,
    wasAggressor: lastAggPrev === seat,
  };
}

/** A seat's hole cards that everyone can see. */
function shownCards(p: HandSeatState): HandSeatState['cards'] {
  return p.cards.filter((_, k) => p.shown[k]);
}

/** What a player in `seat` can see while it has a choice to make, for the bot brain. */
export function botChoiceContext(st: HandState, seat: number, level: BotLevel): BotChoiceContext | null {
  const ask = choiceFor(st, seat);
  const idx = st.seats.findIndex((p) => p.seat === seat);
  const me = st.seats[idx];
  if (!ask || !me) return null;
  return {
    level,
    variant: st.variant,
    kind: ask.kind,
    count: ask.count,
    cost: ask.cost,
    hole: me.cards.slice(),
    board: (st.boards[0] ?? []).slice(),
    boards: st.boards.map((b) => b.slice()),
    street: st.street,
    pot: chipsInMiddle(st),
    stack: me.stack,
    bigBlind: st.blinds.bb,
    playersInHand: st.seats.filter((p) => !p.folded).length,
    seatsFromButton: seatsFromButton(st, idx),
    tableSize: st.seats.length,
  };
}

function toPlayerAction(d: unknown): PlayerAction | null {
  if (typeof d !== 'object' || d === null) return null;
  const x = d as { action?: unknown; amount?: unknown };
  if (x.action === 'fold' || x.action === 'check' || x.action === 'call') return { type: x.action };
  if (x.action === 'raise' && typeof x.amount === 'number') return { type: 'raise', amount: x.amount };
  return null;
}

function botAct(c: Ctx, p: PlayerRec, seat: number): boolean {
  const st = c.s.hand!.state;
  let r: StepResult | null = null;
  try {
    const ctx = botContext(st, seat, p.botLevel ?? 'medium');
    const action = ctx ? toPlayerAction(decideBotAction(ctx, c.deps.randomInt)) : null;
    if (action) r = applyAction(st, seat, action);
  } catch {
    r = null;
  }
  if (!r || !r.ok) r = forceAction(st);
  return applyStep(c, r);
}

function botChoose(c: Ctx, p: PlayerRec, seat: number): boolean {
  const st = c.s.hand!.state;
  let r: StepResult | null = null;
  try {
    const ctx = botChoiceContext(st, seat, p.botLevel ?? 'medium');
    if (ctx) r = applyChoice(st, seat, decideBotChoice(ctx, c.deps.randomInt), c.deps.randomInt);
  } catch {
    r = null;
  }
  if (!r || !r.ok) return autoChoose(c, seat);
  return applyStep(c, r);
}

// ───────── Dealing ─────────

/** Big blind seat of a hand with these (sorted) seats and button. */
function bigBlindSeat(seats: number[], button: number): number {
  const i = seats.indexOf(button);
  return seats[(i + (seats.length === 2 ? 1 : 2)) % seats.length]!;
}

/**
 * Who is dealt in and where the button goes. The button moves to the next
 * dealt-in seat. A player who was not dealt into the previous hand (new, back
 * from away, rebought late) waits until the big blind reaches their seat, so
 * nobody can skip the big blind by sitting out and nobody else pays it twice
 * in a row because of them. Heads-up, last hand's big blind does not post it
 * again.
 */
function seatingFor(c: Ctx, eligible: PlayerRec[]): { players: PlayerRec[]; button: number } {
  const next = nextSeating(c.s, eligible);
  if (next) return next;
  const seats = eligible.map((p) => p.seat!).sort((a, b) => a - b);
  return { players: eligible, button: seats[c.deps.randomInt(seats.length)] ?? seats[0]! };
}

/**
 * The seating for the next deal given the hand before it, or null for the
 * first hand of a game (when the button is drawn at random and everyone plays).
 * Pure, so views can use it to tell a player they are waiting for the big blind.
 */
export function nextSeating(s: RoomState, eligible: PlayerRec[]): { players: PlayerRec[]; button: number } | null {
  const prev = s.hand?.state ?? null;
  const sorted = (ps: PlayerRec[]) => ps.map((p) => p.seat!).sort((a, b) => a - b);
  if (s.buttonSeat === null || prev === null) return null;
  const prevButton = s.buttonSeat;
  const wasDealt = new Set(prev.seats.map((x) => x.playerId));
  let dealt = eligible.filter((p) => wasDealt.has(p.id));
  // Nobody waits when that would leave fewer than two players, or only away ones, in the hand.
  if (dealt.length < 2 || dealt.every((p) => p.away)) dealt = eligible;
  const waiting = eligible.filter((p) => !dealt.includes(p));
  let seats = sorted(dealt);
  let button = seats.find((x) => x > prevButton) ?? seats[0]!;
  // The first waiting player clockwise from the button whose seat the big blind reaches now comes in.
  const fromButton = (seat: number) => (seat - button + s.settings.maxSeats) % s.settings.maxSeats;
  for (const w of [...waiting].sort((a, b) => fromButton(a.seat!) - fromButton(b.seat!))) {
    const trial = sorted([...dealt, w]);
    if (bigBlindSeat(trial, button) === w.seat) {
      dealt = [...dealt, w];
      seats = trial;
      break;
    }
  }
  if (seats.length === 2) {
    const prevBb = prev.seats.find((x) => x.seat === prev.bbSeat)?.playerId;
    const bb = bigBlindSeat(seats, button);
    if (dealt.find((p) => p.seat === bb)?.id === prevBb) button = bb;
  }
  return { players: eligible.filter((p) => dealt.includes(p)), button };
}

export function deal(c: Ctx): void {
  const s = c.s;
  levelUpIfDue(c);
  const { players, button } = seatingFor(c, eligiblePlayers(s));
  const lvl = levelBlinds(s.settings, s.blinds.level);
  const n = s.handCount + 1;
  const variant = nextVariant(s);
  const rules = variantRules(variant);
  // Too many players for one deck of this game: this one hand is Hold'em, and still counts as a hand of the run.
  const fallback = players.length > rules.maxPlayers;
  const dealt = fallback ? variantRules('holdem') : rules;
  const { state, events } = startHand({
    n,
    variant: dealt.id,
    players: players.map((p) => ({ seat: p.seat!, playerId: p.id, stack: p.stack })),
    buttonSeat: button,
    blinds: { sb: lvl.sb, bb: lvl.bb, ante: lvl.ante, anteType: s.settings.anteType },
    deck: shuffleDeck(c.deps.randomInt, dealt.deck),
    options: {
      runItTwice: s.settings.runItTwice,
      autoMuck: s.settings.autoMuck,
      sevenDeuceBounty: s.settings.sevenDeuceBounty,
      betLimit: s.settings.betLimit,
      redrawFee: s.settings.redrawFeeBB * lvl.bb,
    },
  });
  s.hand = {
    state,
    startedAt: c.now,
    endedAt: null,
    level: s.blinds.level + 1,
    names: Object.fromEntries(players.map((p) => [p.id, p.name])),
    deadline: null,
    totalMs: null,
    fallback: false,
    botAt: null,
    advanceAt: null,
    botChoices: [],
    ritDeadline: null,
    equity: null,
    equityKey: null,
  };
  s.buttonSeat = button;
  s.nextHandAt = null;
  if (!s.blinds.orbit) s.blinds.orbit = { size: players.length, done: 0 };
  for (const e of events) c.event(e);
  if (fallback) c.notice(`${gameName(variant)} needs ${countWord(rules.maxPlayers)} players or fewer, so this hand is ${HOLDEM_NAME}.`);
  advanceRotation(c);
  c.touch();
  onTransition(c, { kind: 'complete' });
}

/** The game the next hand is dealt as (before the check for too many players). */
export function nextVariant(s: RoomState): VariantId {
  const list = s.settings.variants;
  return list[s.variantDealt % list.length] ?? 'holdem';
}

/**
 * A hand of the run was dealt. After the last of `settings.variantHands`
 * hands the table goes back to no-limit Hold'em by itself, right away, so
 * the settings already say so while that last hand is played.
 */
function advanceRotation(c: Ctx): void {
  const s = c.s;
  const st = s.settings;
  s.variantDealt += 1;
  if (st.variantHands === 0 || s.variantDealt < st.variantHands) return;
  const what = st.variants.length === 1 ? gameName(st.variants[0]!) : 'the mix';
  const next = st.betLimit === 'potLimit' ? `no-limit ${HOLDEM_NAME}` : HOLDEM_NAME;
  s.settings = { ...st, variants: ['holdem'], variantHands: 0, betLimit: 'noLimit' };
  s.variantDealt = 0;
  c.notice(`Last hand of ${what}. The next hand is ${next}.`);
}

const COUNT_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];

function countWord(n: number): string {
  return COUNT_WORDS[n] ?? String(n);
}

// ───────── End of a hand ─────────

function updateStats(s: RoomState, st: HandState): void {
  const showdown = (st.results ?? []).some((r) => r.handDesc !== null);
  for (const hs of st.seats) {
    const stats = (s.stats[hs.playerId] ??= emptyStats());
    const mine = st.log.filter((a) => a.seat === hs.seat);
    const pre = mine.filter((a) => a.street === 'preflop');
    stats.hands += 1;
    if (pre.some((a) => a.type === 'call' || a.type === 'bet' || a.type === 'raise')) stats.vpip += 1;
    if (pre.some((a) => a.type === 'bet' || a.type === 'raise')) stats.pfr += 1;
    if ((st.boards[0]?.length ?? 0) >= 3 && !pre.some((a) => a.type === 'fold')) stats.sawFlop += 1;
    if (showdown && !hs.folded) {
      stats.wentToShowdown += 1;
      if (hs.won > 0) stats.wonAtShowdown += 1;
    }
    if (hs.won > 0) stats.handsWon += 1;
    for (const a of mine) {
      if (a.type === 'bet') stats.bets += 1;
      else if (a.type === 'raise') stats.raises += 1;
      else if (a.type === 'call') stats.calls += 1;
      else if (a.type === 'fold') stats.folds += 1;
    }
    stats.biggestPot = Math.max(stats.biggestPot, hs.won);
  }
}

/** Store (or re-store after a show / rabbit hunt) the record of the current hand, when hand history is on. */
export function storeHandRecord(c: Ctx): void {
  const h = c.s.hand;
  if (!c.s.settings.handHistory || !h || h.state.waiting.kind !== 'complete') return;
  const record = buildHandRecord(h.state, {
    names: h.names,
    startedAt: h.startedAt,
    endedAt: h.endedAt ?? c.now,
    level: h.level,
  });
  c.deps.store.putHand(h.state.n, JSON.stringify(record));
}

function finishHand(c: Ctx): void {
  const s = c.s;
  const h = s.hand!;
  const st = h.state;
  h.endedAt = c.now;
  h.deadline = null;
  h.totalMs = null;
  h.fallback = false;
  h.botAt = null;
  h.advanceAt = null;
  h.ritDeadline = null;

  for (const fs of finalStacks(st)) {
    const p = s.players.find((q) => q.id === fs.playerId);
    if (p) p.stack = fs.stack;
  }
  updateStats(s, st);
  s.handCount = st.n;
  storeHandRecord(c);

  const bp = s.blinds;
  if (bp.skipHand === st.n) bp.skipHand = null;
  else bp.hands += 1;
  if (bp.orbit) {
    bp.orbit.done += 1;
    if (bp.orbit.done >= bp.orbit.size) {
      bp.orbits += 1;
      bp.orbit = null;
    }
  }

  // Deferred host stack changes, then players who asked to leave.
  for (const hs of st.seats) {
    const p = s.players.find((q) => q.id === hs.playerId);
    if (!p) continue;
    if (p.pendingStack !== null) {
      applyStack(c, p, p.pendingStack);
      p.pendingStack = null;
    }
    if (p.leaving !== null) leaveSeat(c, p, p.leaving === 'kick');
  }

  handleBusts(c, st);

  if (s.endAfterHand) endGame(c);
  else if (s.settings.rebuy === 'off' && seatedPlayers(s).filter((p) => p.stack > 0).length <= 1) endGame(c);
  else if (s.stopAfterHand) {
    s.stopAfterHand = false;
    if (s.phase === 'running') s.phase = 'paused';
  }
  if (s.phase === 'running') {
    const delay = s.settings.nextHandDelaySec * 1000 + (st.runTwice ? RUN_TWICE_EXTRA_DELAY_MS : 0);
    s.nextHandAt = Math.max(c.now + delay, s.dealNotBefore);
  }
  c.touch();
}

/**
 * In an elimination game ('off'), players who just busted get their finishing
 * places. With 'host' they stay seated with no chips until the host restocks them.
 */
function handleBusts(c: Ctx, st: HandState): void {
  const s = c.s;
  if (s.settings.rebuy !== 'off') return;
  const busted = st.seats
    .map((hs) => ({ startStack: hs.startStack, seat: hs.seat, p: s.players.find((q) => q.id === hs.playerId) }))
    .filter((x): x is { startStack: number; seat: number; p: PlayerRec } => !!x.p && x.p.seat !== null && !x.p.removed && x.p.stack === 0);
  assignPlaces(s, busted);
}

/** Places for newly eliminated players: bigger starting stacks finish ahead, then lower seats. */
function assignPlaces(s: RoomState, busted: { startStack: number; seat: number; p: PlayerRec }[]): void {
  const fresh = busted.filter((x) => x.p.place === null).sort((a, b) => b.startStack - a.startStack || a.seat - b.seat);
  const alive = s.players.filter((p) => p.boughtIn && p.stack > 0).length;
  fresh.forEach((x, i) => (x.p.place = alive + 1 + i));
}

/**
 * The host switched to an elimination game mid-game: busted players who were
 * waiting for a restock are out (in seat order), and if only one player has
 * chips left the game is over (now, or when the live hand ends).
 */
export function settleEliminations(c: Ctx): void {
  const s = c.s;
  const busted = seatedPlayers(s)
    .filter((p) => p.stack === 0 && p.pendingStack === null && !inLiveHand(s, p.id))
    .map((p) => ({ startStack: 0, seat: p.seat!, p }));
  if (busted.some((x) => x.p.place === null)) {
    assignPlaces(s, busted);
    c.touch();
  }
  if (!handLive(s) && seatedPlayers(s).filter((p) => p.stack > 0).length <= 1) endGame(c);
}

/** Phase 'ended' with final standings. */
export function endGame(c: Ctx): void {
  const s = c.s;
  const rows = s.players
    .filter((p) => p.boughtIn)
    .sort(
      (a, b) =>
        b.stack - a.stack ||
        (a.place ?? Number.MAX_SAFE_INTEGER) - (b.place ?? Number.MAX_SAFE_INTEGER) ||
        a.name.localeCompare(b.name),
    );
  const standings = rows.map((p, i) => ({
    playerId: p.id,
    name: p.name,
    place: i + 1,
    stack: p.stack,
    net: p.stack + p.cashOut - p.buyIn,
  }));
  if (s.settings.rebuy === 'off') rows.forEach((p, i) => (p.place = i + 1));
  s.phase = 'ended';
  s.endAfterHand = false;
  s.stopAfterHand = false;
  s.nextHandAt = null;
  s.result = { endedAt: c.now, standings };
  c.touch();
}
