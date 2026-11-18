import { cardRank, type Card } from '../cards';
import type {
  ActionType,
  GameEvent,
  HandRecordAction,
  HandSeatView,
  HandStage,
  HandView,
  LegalActions,
  PotResult,
  PotView,
  Street,
} from '../protocol';
import { createDeck } from './deck';
import { describeCards, evaluateHand, handValue } from './evaluator';

// ───────────────────────────── Inputs ─────────────────────────────

/** One player dealt into the hand. */
export interface HandPlayerInput {
  seat: number;
  playerId: string;
  /** Chips behind at the start of the hand. Whole number > 0. */
  stack: number;
}

/** Forced bets for this hand. All whole numbers, `bb` ≥ 1. */
export interface HandBlinds {
  sb: number;
  bb: number;
  /** 0 = no ante. */
  ante: number;
  /** 'classic': every dealt-in player posts `ante`. 'bigBlind': only the big blind does. */
  anteType: 'classic' | 'bigBlind';
}

/** Room options that change how a hand plays out. */
export interface HandOptions {
  runItTwice: 'off' | 'ask' | 'always';
  autoMuck: boolean;
  /** 0 = off. */
  sevenDeuceBounty: number;
}

/** Everything `startHand` needs. The room decides all of it. */
export interface StartHandInput {
  /** 1-based hand number within the game. */
  n: number;
  /** At least two players, each with stack > 0. Any order; the engine sorts by seat. */
  players: HandPlayerInput[];
  /** Must be one of the dealt-in seats. */
  buttonSeat: number;
  blinds: HandBlinds;
  /**
   * An already shuffled 52-card deck. Cards are taken from index 0 onwards:
   * hole cards one at a time clockwise starting with the first seat after the
   * button (two passes), then flop (3), turn (1), river (1), with no burn
   * cards. Running it twice continues from the same position.
   * `stackedDeck` builds one for tests.
   */
  deck: Card[];
  options: HandOptions;
}

/** A player's decision. `raise` covers betting too; `amount` is the raise-to total for this round. */
export type PlayerAction =
  | { type: 'fold' }
  | { type: 'check' }
  | { type: 'call' }
  | { type: 'raise'; amount: number };

// ───────────────────────────── State ─────────────────────────────

/** Per-seat hand state. Plain JSON. */
export interface HandSeatState {
  seat: number;
  playerId: string;
  /** Stack when the hand started. */
  startStack: number;
  /** Chips behind right now. After the hand completes this is the final stack. */
  stack: number;
  /** Chips in front of the player in the current betting round. */
  bet: number;
  /** All chips put in this hand, antes included (net of uncalled chips returned). */
  committed: number;
  /** Dead ante posted (part of `committed`, never part of `bet`). */
  ante: number;
  folded: boolean;
  allIn: boolean;
  /** Mucked at showdown (cards kept so they can still be shown afterwards). */
  mucked: boolean;
  /** Real hole cards. Never send this to clients; use `handViewFor`. */
  cards: [Card, Card];
  /** Which hole cards are face up for everyone. */
  shown: [boolean, boolean];
  /** Has acted voluntarily in the current betting round (posting blinds does not count). */
  acted: boolean;
  /** The current bet level when the player last acted this round (for the reopening rule). */
  actedLevel: number;
  lastAction: HandSeatView['lastAction'];
  /** Chips won from pots. */
  won: number;
  /** Net chips from the 7-2 bounty (+ received, − paid). */
  bounty: number;
}

/**
 * What the hand is waiting for. Exactly one of:
 * - `action`: `seat` must act → `applyAction` (or `forceAction` on timeout/away).
 * - `ritVote`: these seats still have to vote → `voteRunItTwice` (or `declineRunItTwice` on timeout).
 * - `advance`: nothing to decide; call `advance` after a short animation delay.
 * - `complete`: the hand is over. `showCards` / `rabbitHunt` / `buildHandRecord` may still be called.
 */
export type HandWaiting =
  | { kind: 'action'; seat: number }
  | { kind: 'ritVote'; seats: number[] }
  | { kind: 'advance' }
  | { kind: 'complete' };

/**
 * Complete state of one hand. Plain JSON data: safe to `JSON.stringify`,
 * persist and reload between any two calls. Contains hidden information
 * (deck, hole cards), so never send it to clients.
 */
export interface HandState {
  v: 1;
  n: number;
  blinds: HandBlinds;
  options: HandOptions;
  buttonSeat: number;
  /** Small blind position, or null when the small blind is 0. */
  sbSeat: number | null;
  bbSeat: number;
  /** The full deck as supplied; `deckPos` is the next card to deal. */
  deck: Card[];
  deckPos: number;
  /** Dealt-in seats in ascending seat order. */
  seats: HandSeatState[];
  stage: HandStage;
  street: Street;
  /** One board, or two once it has been decided to run it twice. */
  boards: Card[][];
  /** Chips collected from completed betting rounds (and dead antes), main pot first. */
  pots: PotView[];
  /** Highest bet in the current round. */
  currentBet: number;
  /** Size of the last full bet or raise this round (the minimum raise increment). */
  lastFullRaise: number;
  /** Seat that made the last bet/raise in the current round, or null. */
  lastAggressor: number | null;
  waiting: HandWaiting;
  /** Increments on every successful transition. */
  seq: number;
  /** True once betting is over with hands face up and the board is being run out. */
  runout: boolean;
  runTwice: boolean;
  ritVotes: { seat: number; agree: boolean | null }[] | null;
  results: PotResult[] | null;
  rabbit: Card[] | null;
  /** Every action including posts, shows and mucks, for the hand history. */
  log: HandRecordAction[];
}

/** Failure codes match protocol `ErrorCode` values. */
export type HandErrorCode = 'not_your_turn' | 'illegal_action' | 'not_allowed';

/**
 * Result of every transition. On failure the input state is untouched
 * (transitions never mutate their input; they return a new state).
 */
export type StepResult =
  | { ok: true; state: HandState; events: GameEvent[] }
  | { ok: false; code: HandErrorCode; error: string };

// ───────────────────────────── Helpers ─────────────────────────────

function clone<T>(x: T): T {
  return JSON.parse(JSON.stringify(x)) as T;
}

/** Deep copy of a hand state (equivalent to a JSON round trip, but faster). */
function cloneState(st: HandState): HandState {
  return {
    ...st,
    blinds: { ...st.blinds },
    options: { ...st.options },
    deck: st.deck.slice(),
    seats: st.seats.map((p) => ({
      ...p,
      cards: [p.cards[0], p.cards[1]],
      shown: [p.shown[0], p.shown[1]],
      lastAction: p.lastAction ? { ...p.lastAction } : null,
    })),
    boards: st.boards.map((b) => b.slice()),
    pots: st.pots.map((p) => ({ amount: p.amount, eligible: p.eligible.slice() })),
    waiting: st.waiting.kind === 'ritVote' ? { kind: 'ritVote', seats: st.waiting.seats.slice() } : { ...st.waiting },
    ritVotes: st.ritVotes ? st.ritVotes.map((v) => ({ ...v })) : null,
    results: st.results ? clone(st.results) : null,
    rabbit: st.rabbit ? st.rabbit.slice() : null,
    log: st.log.map((a) => ({ ...a })),
  };
}

function fail(code: HandErrorCode, error: string): StepResult {
  return { ok: false, code, error };
}

function isWhole(n: unknown): n is number {
  return typeof n === 'number' && Number.isInteger(n) && n >= 0;
}

function idxOf(s: HandState, seat: number): number {
  return s.seats.findIndex((p) => p.seat === seat);
}

function at(s: HandState, i: number): HandSeatState {
  const len = s.seats.length;
  return s.seats[((i % len) + len) % len]!;
}

/** Seats in clockwise order starting with the first seat after the button. */
function orderFromButton(s: HandState): HandSeatState[] {
  const b = idxOf(s, s.buttonSeat);
  const out: HandSeatState[] = [];
  for (let k = 1; k <= s.seats.length; k++) out.push(at(s, b + k));
  return out;
}

const live = (p: HandSeatState) => !p.folded;
const canAct = (p: HandSeatState) => !p.folded && !p.allIn;

function othersCanAct(s: HandState, p: HandSeatState): boolean {
  return s.seats.some((q) => q !== p && canAct(q));
}

/** The bet level `p` must reach to stay in. */
function callTarget(s: HandState, p: HandSeatState): number {
  if (othersCanAct(s, p)) return s.currentBet;
  let maxOther = 0;
  for (const q of s.seats) if (q !== p && q.bet > maxOther) maxOther = q.bet;
  return Math.min(s.currentBet, maxOther);
}

function needsToAct(s: HandState, p: HandSeatState): boolean {
  if (!canAct(p)) return false;
  if (p.bet < callTarget(s, p)) return true;
  return !p.acted && othersCanAct(s, p);
}

function computeLegal(s: HandState, p: HandSeatState): LegalActions {
  const toCall = Math.max(0, callTarget(s, p) - p.bet);
  const canCheck = toCall === 0;
  const callAmount = canCheck ? 0 : Math.min(toCall, p.stack);
  const maxTo = p.bet + p.stack;
  const reopened = !p.acted || s.currentBet - p.actedLevel >= s.lastFullRaise;
  const canRaise = maxTo > s.currentBet && othersCanAct(s, p) && reopened;
  if (!canRaise) return { canCheck, callAmount, canRaise: false, minRaiseTo: 0, maxRaiseTo: 0 };
  return {
    canCheck,
    callAmount,
    canRaise: true,
    minRaiseTo: Math.min(s.currentBet + s.lastFullRaise, maxTo),
    maxRaiseTo: maxTo,
  };
}

function logAction(
  s: HandState,
  street: HandRecordAction['street'],
  p: HandSeatState,
  type: HandRecordAction['type'],
  amount: number,
  auto = false,
): void {
  s.log.push({ street, seat: p.seat, type, amount, to: type === 'ante' || type === 'show' || type === 'muck' ? 0 : p.bet, allIn: p.allIn, auto });
}

function putIn(p: HandSeatState, amount: number): void {
  p.stack -= amount;
  p.bet += amount;
  p.committed += amount;
  if (p.stack === 0) p.allIn = true;
}

function deal(s: HandState): Card {
  const c = s.deck[s.deckPos];
  if (c === undefined) throw new Error('deck exhausted');
  s.deckPos++;
  return c;
}

function resetRound(s: HandState): void {
  s.currentBet = 0;
  s.lastFullRaise = s.blinds.bb;
  s.lastAggressor = null;
  for (const p of s.seats) {
    p.bet = 0;
    p.acted = false;
    p.actedLevel = 0;
  }
}

/** Returns the unmatched part of the single highest bet to its owner. */
function returnUncalled(s: HandState): void {
  let top: HandSeatState | null = null;
  let second = 0;
  for (const p of s.seats) {
    if (!top || p.bet > top.bet) {
      if (top) second = Math.max(second, top.bet);
      top = p;
    } else second = Math.max(second, p.bet);
  }
  if (!top || top.bet <= second) return;
  const d = top.bet - second;
  top.bet -= d;
  top.committed -= d;
  top.stack += d;
  if (top.stack > 0) top.allIn = false;
}

/** Rebuilds `pots` from everything committed so far (call with no live bets outstanding). */
function buildPots(s: HandState): void {
  // A big blind ante is dead money in the main pot. Classic antes are layered
  // like any other chips, so a player all-in for less than the ante can win
  // only the matching part of each opponent's ante.
  const dead = (p: HandSeatState) => (s.blinds.anteType === 'bigBlind' ? p.ante : 0);
  const contrib = s.seats.map((p) => p.committed - dead(p));
  const antes = s.seats.reduce((a, p) => a + dead(p), 0);
  const caps = [...new Set(s.seats.filter((p) => live(p) && p.allIn).map((p) => p.committed - dead(p)))].sort((a, b) => a - b);
  caps.push(Infinity);
  const pots: PotView[] = [];
  let prev = 0;
  caps.forEach((cap, li) => {
    let amount = li === 0 ? antes : 0;
    contrib.forEach((c) => {
      amount += Math.min(c, cap) - Math.min(c, prev);
    });
    const eligible = s.seats
      .filter((p, i) => live(p) && (cap === Infinity ? contrib[i]! > prev : contrib[i]! >= cap))
      .map((p) => p.seat);
    prev = cap;
    if (amount === 0) return;
    const last = pots[pots.length - 1];
    if (eligible.length === 0) {
      if (last) last.amount += amount;
      else pots.push({ amount, eligible: s.seats.filter(live).map((p) => p.seat) });
      return;
    }
    if (last && last.eligible.length === eligible.length && last.eligible.every((x, k) => x === eligible[k])) {
      last.amount += amount;
    } else pots.push({ amount, eligible });
  });
  s.pots = pots;
}

function collect(s: HandState, events: GameEvent[]): void {
  returnUncalled(s);
  const anyBets = s.seats.some((p) => p.bet > 0);
  buildPots(s);
  for (const p of s.seats) p.bet = 0;
  if (anyBets) events.push({ t: 'collect' });
}

function showSeat(s: HandState, p: HandSeatState, events: GameEvent[]): void {
  if (p.shown[0] && p.shown[1]) return;
  p.shown = [true, true];
  events.push({ t: 'show', seat: p.seat, cards: [p.cards[0], p.cards[1]] });
  logAction(s, 'showdown', p, 'show', 0);
}

// ───────────────────────────── Flow ─────────────────────────────

/** After any betting change: find the next actor or close the round. */
function proceed(s: HandState, events: GameEvent[], fromIdx: number): void {
  const liveSeats = s.seats.filter(live);
  if (liveSeats.length <= 1) {
    finishFoldOut(s, events);
    return;
  }
  for (let k = 0; k < s.seats.length; k++) {
    const p = at(s, fromIdx + k);
    if (needsToAct(s, p)) {
      s.waiting = { kind: 'action', seat: p.seat };
      s.stage = 'betting';
      return;
    }
  }
  endRound(s, events);
}

function endRound(s: HandState, events: GameEvent[]): void {
  collect(s, events);
  const board0 = s.boards[0]!;
  const liveSeats = s.seats.filter(live);
  const actors = s.seats.filter(canAct).length;
  if (actors <= 1 && board0.length < 5) {
    s.runout = true;
    for (const p of orderFromButton(s)) if (live(p)) showSeat(s, p, events);
    if (s.options.runItTwice === 'always') {
      decideRit(s, true, events);
      return;
    }
    if (s.options.runItTwice === 'ask') {
      s.ritVotes = liveSeats.map((p) => ({ seat: p.seat, agree: null }));
      s.waiting = { kind: 'ritVote', seats: liveSeats.map((p) => p.seat) };
      s.stage = 'ritVote';
      events.push({ t: 'ritAsk' });
      return;
    }
    s.waiting = { kind: 'advance' };
    s.stage = 'runout';
    return;
  }
  s.waiting = { kind: 'advance' };
  s.stage = board0.length === 5 ? 'showdown' : 'betting';
}

function decideRit(s: HandState, twice: boolean, events: GameEvent[]): void {
  s.runTwice = twice;
  if (twice) s.boards.push(s.boards[0]!.slice());
  s.ritVotes = null;
  events.push({ t: 'ritResult', twice });
  s.waiting = { kind: 'advance' };
  s.stage = 'runout';
}

function dealStreet(s: HandState, b: number, events: GameEvent[]): void {
  const board = s.boards[b]!;
  const street: Exclude<Street, 'preflop'> = board.length === 0 ? 'flop' : board.length === 3 ? 'turn' : 'river';
  const cards = street === 'flop' ? [deal(s), deal(s), deal(s)] : [deal(s)];
  board.push(...cards);
  // `street` is the furthest street reached; board 1 of a run-it-twice only catches up.
  if (b === 0) s.street = street;
  for (const p of s.seats) p.lastAction = null;
  events.push({ t: 'street', street, board: b, cards });
}

function finishFoldOut(s: HandState, events: GameEvent[]): void {
  collect(s, events);
  award(s, events, false);
}

function showdown(s: HandState, events: GameEvent[]): void {
  s.stage = 'showdown';
  if (!s.runout) {
    const order: HandSeatState[] = [];
    const startSeat =
      s.lastAggressor !== null && live(s.seats[idxOf(s, s.lastAggressor)]!) ? s.lastAggressor : orderFromButton(s).find(live)!.seat;
    const si = idxOf(s, startSeat);
    for (let k = 0; k < s.seats.length; k++) {
      const p = at(s, si + k);
      if (live(p)) order.push(p);
    }
    const board = s.boards[0]!;
    const value = new Map<number, number>();
    for (const p of order) value.set(p.seat, handValue([...p.cards, ...board]));
    const shownSeats: HandSeatState[] = [];
    for (const p of order) {
      const v = value.get(p.seat)!;
      const cannotWin =
        s.options.autoMuck &&
        shownSeats.length > 0 &&
        s.pots
          .filter((pot) => pot.eligible.includes(p.seat))
          .every((pot) => shownSeats.some((q) => pot.eligible.includes(q.seat) && value.get(q.seat)! > v));
      if (cannotWin) {
        p.mucked = true;
        events.push({ t: 'muck', seat: p.seat });
        logAction(s, 'showdown', p, 'muck', 0);
      } else {
        showSeat(s, p, events);
        shownSeats.push(p);
      }
    }
  }
  award(s, events, true);
}

function award(s: HandState, events: GameEvent[], atShowdown: boolean): void {
  const contenders = s.seats.filter((p) => live(p) && !p.mucked);
  const clockwise = orderFromButton(s);
  const nBoards = s.runTwice ? 2 : 1;
  const results: PotResult[] = [];
  s.pots.forEach((pot, potIndex) => {
    for (let b = 0; b < nBoards; b++) {
      const amount = nBoards === 1 ? pot.amount : b === 0 ? Math.ceil(pot.amount / 2) : Math.floor(pot.amount / 2);
      if (amount === 0) continue;
      let elig = contenders.filter((p) => pot.eligible.includes(p.seat));
      if (elig.length === 0) elig = contenders;
      let winners: HandSeatState[];
      let handDesc: string | null = null;
      let winningCards: Card[] = [];
      if (atShowdown) {
        const board = s.boards[b]!;
        const evals = elig.map((p) => ({ p, e: evaluateHand([...p.cards, ...board]) }));
        const best = Math.max(...evals.map((x) => x.e.value));
        const top = evals.filter((x) => x.e.value === best);
        winners = top.map((x) => x.p);
        handDesc = top[0]!.e.description;
        winningCards = top[0]!.e.cards;
      } else winners = elig;
      winners = clockwise.filter((p) => winners.includes(p));
      const share = Math.floor(amount / winners.length);
      let odd = amount - share * winners.length;
      const paid = winners.map((p) => {
        const a = share + (odd > 0 ? 1 : 0);
        if (odd > 0) odd--;
        return { p, a };
      });
      for (const { p, a } of paid) {
        p.stack += a;
        p.won += a;
        events.push({ t: 'win', seat: p.seat, amount: a, potIndex, board: b });
      }
      results.push({ potIndex, board: b, amount, winners: paid.map(({ p, a }) => ({ seat: p.seat, amount: a })), handDesc, winningCards });
    }
  });
  s.results = results;

  const bounty = s.options.sevenDeuceBounty;
  if (bounty > 0) {
    for (const p of clockwise) {
      if (p.won <= 0) continue;
      const ranks = p.cards.map(cardRank);
      if (!(ranks.includes('7') && ranks.includes('2'))) continue;
      showSeat(s, p, events);
      let total = 0;
      for (const q of s.seats) {
        if (q === p) continue;
        const pay = Math.min(bounty, q.stack);
        q.stack -= pay;
        q.bounty -= pay;
        total += pay;
      }
      p.stack += total;
      p.bounty += total;
      events.push({ t: 'bounty', seat: p.seat, amount: total });
    }
  }
  s.stage = 'complete';
  s.waiting = { kind: 'complete' };
  events.push({ t: 'handEnd', n: s.n });
}

// ───────────────────────────── Public transitions ─────────────────────────────

/**
 * Starts a hand: posts antes and blinds, deals hole cards and returns the
 * first state. Throws on invalid input (a programming error in the room).
 *
 * Events: `handStart`, `post`…, `deal`, and, if nobody can act at all
 * (everyone all-in from the forced bets), the start of the runout.
 * Then look at `state.waiting`.
 */
export function startHand(input: StartHandInput): { state: HandState; events: GameEvent[] } {
  const { n, buttonSeat, blinds, options } = input;
  const players = [...input.players].sort((a, b) => a.seat - b.seat);
  if (players.length < 2) throw new Error('startHand: need at least two players');
  if (new Set(players.map((p) => p.seat)).size !== players.length) throw new Error('startHand: duplicate seat');
  for (const p of players) {
    if (!isWhole(p.stack) || p.stack <= 0) throw new Error(`startHand: seat ${p.seat} has invalid stack ${p.stack}`);
  }
  if (!players.some((p) => p.seat === buttonSeat)) throw new Error('startHand: button seat is not dealt in');
  if (!isWhole(blinds.sb) || !isWhole(blinds.bb) || !isWhole(blinds.ante) || blinds.bb < 1) throw new Error('startHand: invalid blinds');
  if (!isWhole(options.sevenDeuceBounty)) throw new Error('startHand: invalid bounty');
  const valid = new Set<string>(createDeck());
  if (input.deck.length !== 52 || new Set(input.deck).size !== 52 || !input.deck.every((c) => valid.has(c))) {
    throw new Error('startHand: deck must be 52 distinct cards');
  }

  const s: HandState = {
    v: 1,
    n,
    blinds: { sb: blinds.sb, bb: blinds.bb, ante: blinds.ante, anteType: blinds.anteType },
    options: { runItTwice: options.runItTwice, autoMuck: options.autoMuck, sevenDeuceBounty: options.sevenDeuceBounty },
    buttonSeat,
    sbSeat: buttonSeat,
    bbSeat: buttonSeat,
    deck: input.deck.slice(),
    deckPos: 0,
    seats: players.map((p) => ({
      seat: p.seat,
      playerId: p.playerId,
      startStack: p.stack,
      stack: p.stack,
      bet: 0,
      committed: 0,
      ante: 0,
      folded: false,
      allIn: false,
      mucked: false,
      cards: ['2c', '2c'] as [Card, Card],
      shown: [false, false] as [boolean, boolean],
      acted: false,
      actedLevel: 0,
      lastAction: null,
      won: 0,
      bounty: 0,
    })),
    stage: 'betting',
    street: 'preflop',
    boards: [[]],
    pots: [],
    currentBet: 0,
    lastFullRaise: blinds.bb,
    lastAggressor: null,
    waiting: { kind: 'advance' },
    seq: 0,
    runout: false,
    runTwice: false,
    ritVotes: null,
    results: null,
    rabbit: null,
    log: [],
  };
  const events: GameEvent[] = [{ t: 'handStart', n }];
  const bi = idxOf(s, buttonSeat);
  const heads = s.seats.length === 2;
  const sbIdx = heads ? bi : bi + 1;
  const sbP = at(s, sbIdx);
  const bbP = at(s, sbIdx + 1);
  s.sbSeat = blinds.sb > 0 ? sbP.seat : null;
  s.bbSeat = bbP.seat;

  const postAnte = (p: HandSeatState) => {
    const a = Math.min(blinds.ante, p.stack);
    if (a <= 0) return;
    p.stack -= a;
    p.committed += a;
    p.ante += a;
    if (p.stack === 0) p.allIn = true;
    p.lastAction = { type: 'ante', amount: a, allIn: p.allIn };
    events.push({ t: 'post', seat: p.seat, kind: 'ante', amount: a });
    logAction(s, 'preflop', p, 'ante', a);
  };
  const postBlind = (p: HandSeatState, kind: 'sb' | 'bb', size: number) => {
    const a = Math.min(size, p.stack);
    if (a <= 0) return;
    putIn(p, a);
    p.lastAction = { type: kind, amount: a, allIn: p.allIn };
    events.push({ t: 'post', seat: p.seat, kind, amount: a });
    logAction(s, 'preflop', p, kind, a);
  };
  if (blinds.ante > 0 && blinds.anteType === 'classic') for (const p of orderFromButton(s)) postAnte(p);
  postBlind(sbP, 'sb', blinds.sb);
  postBlind(bbP, 'bb', blinds.bb);
  if (blinds.ante > 0 && blinds.anteType === 'bigBlind') postAnte(bbP);
  const antes = s.seats.reduce((a, p) => a + p.ante, 0);
  if (antes > 0) s.pots = [{ amount: antes, eligible: s.seats.map((p) => p.seat) }];

  const order = orderFromButton(s);
  const first: Card[] = order.map(() => deal(s));
  const second: Card[] = order.map(() => deal(s));
  order.forEach((p, i) => (p.cards = [first[i]!, second[i]!]));
  events.push({ t: 'deal' });

  s.currentBet = Math.max(blinds.bb, ...s.seats.map((p) => p.bet));
  s.lastFullRaise = blinds.bb;
  proceed(s, events, idxOf(s, bbP.seat) + 1);
  return { state: s, events };
}

/** Returns why `action` is illegal given `legal`, or null when it is legal. */
function validateAction(legal: LegalActions, action: PlayerAction): string | null {
  switch (action?.type) {
    case 'fold':
      return null;
    case 'check':
      return legal.canCheck ? null : 'Cannot check: there is a bet to call';
    case 'call':
      return legal.canCheck ? 'Nothing to call: check instead' : null;
    case 'raise': {
      const to = action.amount;
      if (!legal.canRaise) return 'Raising is not allowed here';
      if (typeof to !== 'number' || !Number.isInteger(to)) return 'Raise amount must be a whole number';
      if (to < legal.minRaiseTo || to > legal.maxRaiseTo) return `Raise must be to between ${legal.minRaiseTo} and ${legal.maxRaiseTo}`;
      return null;
    }
    default:
      return 'Unknown action';
  }
}

/**
 * Applies the acting player's decision. Only valid while
 * `state.waiting` is `{ kind: 'action', seat }` for this seat.
 *
 * - `fold`: always allowed on your turn.
 * - `check`: only when `legal.canCheck`.
 * - `call`: only when there is something to call (puts in `legal.callAmount`,
 *   which may be all-in for less).
 * - `raise`: `amount` is the raise-to total for this round, a whole number in
 *   `[legal.minRaiseTo, legal.maxRaiseTo]`; `maxRaiseTo` is all-in. Reported
 *   as a `bet` when nobody has bet this round.
 *
 * Illegal input returns `{ ok: false }` and the state is unchanged.
 * `action` events carry `amount` = raise-to total for bet/raise, chips added for call, 0 otherwise.
 */
export function applyAction(state: HandState, seat: number, action: PlayerAction, opts: { auto?: boolean } = {}): StepResult {
  if (state.waiting.kind !== 'action') return fail('not_allowed', 'The hand is not waiting for an action');
  if (state.waiting.seat !== seat) return fail('not_your_turn', `It is seat ${state.waiting.seat}'s turn`);
  const invalid = validateAction(computeLegal(state, state.seats[idxOf(state, seat)]!), action);
  if (invalid) return fail('illegal_action', invalid);
  const s = cloneState(state);
  const i = idxOf(s, seat);
  const p = s.seats[i]!;
  const legal = computeLegal(s, p);
  const auto = opts.auto === true;
  const events: GameEvent[] = [];
  let type: ActionType;
  let shown = 0;
  let added = 0;
  switch (action?.type) {
    case 'fold':
      type = 'fold';
      p.folded = true;
      break;
    case 'check':
      if (!legal.canCheck) return fail('illegal_action', 'Cannot check: there is a bet to call');
      type = 'check';
      p.acted = true;
      p.actedLevel = s.currentBet;
      break;
    case 'call':
      if (legal.canCheck) return fail('illegal_action', 'Nothing to call: check instead');
      type = 'call';
      added = legal.callAmount;
      putIn(p, added);
      shown = added;
      p.acted = true;
      p.actedLevel = s.currentBet;
      break;
    case 'raise': {
      const to = action.amount;
      if (!legal.canRaise) return fail('illegal_action', 'Raising is not allowed here');
      if (typeof to !== 'number' || !Number.isInteger(to)) return fail('illegal_action', 'Raise amount must be a whole number');
      if (to < legal.minRaiseTo || to > legal.maxRaiseTo) {
        return fail('illegal_action', `Raise must be to between ${legal.minRaiseTo} and ${legal.maxRaiseTo}`);
      }
      type = s.currentBet === 0 ? 'bet' : 'raise';
      added = to - p.bet;
      putIn(p, added);
      const inc = to - s.currentBet;
      if (inc >= s.lastFullRaise) s.lastFullRaise = inc;
      s.currentBet = to;
      s.lastAggressor = seat;
      p.acted = true;
      p.actedLevel = to;
      shown = to;
      break;
    }
    default:
      return fail('illegal_action', 'Unknown action');
  }
  p.lastAction = { type, amount: shown, allIn: p.allIn };
  events.push({ t: 'action', seat, action: type, amount: shown, allIn: p.allIn, auto });
  logAction(s, s.street, p, type, added, auto);
  s.seq++;
  proceed(s, events, i + 1);
  return { ok: true, state: s, events };
}

/**
 * For a timed-out or away player: checks if that is legal, otherwise folds.
 * The event and record are marked `auto: true`. Only valid while waiting for an action.
 */
export function forceAction(state: HandState): StepResult {
  if (state.waiting.kind !== 'action') return fail('not_allowed', 'The hand is not waiting for an action');
  const seat = state.waiting.seat;
  const legal = computeLegal(state, state.seats[idxOf(state, seat)]!);
  return applyAction(state, seat, legal.canCheck ? { type: 'check' } : { type: 'fold' }, { auto: true });
}

/**
 * Moves a hand that is waiting for `advance` one step on: deals the next
 * street (then waits for an action, or for another `advance` during a
 * runout), or performs the showdown and completes the hand.
 */
export function advance(state: HandState): StepResult {
  if (state.waiting.kind !== 'advance') return fail('not_allowed', 'The hand is not waiting to advance');
  const s = cloneState(state);
  const events: GameEvent[] = [];
  s.seq++;
  if (s.runout) {
    const b = s.boards.findIndex((bd) => bd.length < 5);
    if (b >= 0) {
      dealStreet(s, b, events);
      s.waiting = { kind: 'advance' };
      s.stage = s.boards.every((bd) => bd.length === 5) ? 'showdown' : 'runout';
    } else showdown(s, events);
    return { ok: true, state: s, events };
  }
  if (s.boards[0]!.length === 5) {
    showdown(s, events);
    return { ok: true, state: s, events };
  }
  resetRound(s);
  dealStreet(s, 0, events);
  proceed(s, events, idxOf(s, s.buttonSeat) + 1);
  return { ok: true, state: s, events };
}

/**
 * Records a run-it-twice vote while `state.waiting.kind === 'ritVote'`.
 * Any "no" decides "once" immediately; the last "yes" decides "twice".
 * Then the hand waits for `advance`.
 */
export function voteRunItTwice(state: HandState, seat: number, agree: boolean): StepResult {
  if (state.waiting.kind !== 'ritVote') return fail('not_allowed', 'No run-it-twice vote in progress');
  if (!state.waiting.seats.includes(seat)) return fail('not_allowed', 'This seat has no vote to cast');
  const s = cloneState(state);
  const events: GameEvent[] = [];
  s.seq++;
  const vote = s.ritVotes!.find((v) => v.seat === seat)!;
  vote.agree = agree === true;
  if (!vote.agree) decideRit(s, false, events);
  else {
    const remaining = s.ritVotes!.filter((v) => v.agree === null).map((v) => v.seat);
    if (remaining.length === 0) decideRit(s, true, events);
    else s.waiting = { kind: 'ritVote', seats: remaining };
  }
  return { ok: true, state: s, events };
}

/** Vote timeout: resolves a pending run-it-twice vote as "once". */
export function declineRunItTwice(state: HandState): StepResult {
  if (state.waiting.kind !== 'ritVote') return fail('not_allowed', 'No run-it-twice vote in progress');
  const s = cloneState(state);
  const events: GameEvent[] = [];
  s.seq++;
  decideRit(s, false, events);
  return { ok: true, state: s, events };
}

/**
 * After the hand is complete, a dealt-in player (folded, mucked or a
 * winner who was not called) reveals one or both hole cards.
 * Fails if those cards are already face up.
 */
export function showCards(state: HandState, seat: number, which: 'both' | 0 | 1): StepResult {
  if (state.waiting.kind !== 'complete') return fail('not_allowed', 'Cards can only be shown once the hand is over');
  const i = idxOf(state, seat);
  if (i < 0) return fail('not_allowed', 'Seat was not dealt in');
  if (which !== 'both' && which !== 0 && which !== 1) return fail('illegal_action', 'Invalid card choice');
  const idxs = which === 'both' ? [0, 1] : [which];
  const s = cloneState(state);
  const p = s.seats[i]!;
  if (idxs.every((k) => p.shown[k as 0 | 1])) return fail('not_allowed', 'Already shown');
  for (const k of idxs) p.shown[k as 0 | 1] = true;
  s.seq++;
  const events: GameEvent[] = [{ t: 'show', seat, cards: [p.shown[0] ? p.cards[0] : null, p.shown[1] ? p.cards[1] : null] }];
  logAction(s, 'showdown', p, 'show', 0);
  return { ok: true, state: s, events };
}

/** True when `rabbitHunt` would succeed. */
export function canRabbitHunt(state: HandState): boolean {
  return state.waiting.kind === 'complete' && !state.runTwice && state.boards[0]!.length < 5 && state.rabbit === null;
}

/**
 * On a completed hand whose board stopped short (and was not run twice),
 * reveals and records the cards that would have come next. Once per hand.
 */
export function rabbitHunt(state: HandState): StepResult {
  if (!canRabbitHunt(state)) return fail('not_allowed', 'No rabbit hunt possible');
  const s = cloneState(state);
  const need = 5 - s.boards[0]!.length;
  s.rabbit = s.deck.slice(s.deckPos, s.deckPos + need);
  s.seq++;
  return { ok: true, state: s, events: [{ t: 'rabbit', cards: s.rabbit.slice() }] };
}

// ───────────────────────────── Queries ─────────────────────────────

/** What the hand is waiting for (same as `state.waiting`). */
export function waitingFor(state: HandState): HandWaiting {
  return state.waiting;
}

/** Legal actions for `seat`, or null unless it is that seat's turn. */
export function legalActionsFor(state: HandState, seat: number): LegalActions | null {
  if (state.waiting.kind !== 'action' || state.waiting.seat !== seat) return null;
  return computeLegal(state, state.seats[idxOf(state, seat)]!);
}

/** Current stack of every dealt-in seat; final stacks once `waiting.kind === 'complete'`. */
export function finalStacks(state: HandState): { seat: number; playerId: string; stack: number }[] {
  return state.seats.map((p) => ({ seat: p.seat, playerId: p.playerId, stack: p.stack }));
}

/** All chips in the middle: collected pots plus current-round bets (0 once complete). */
export function chipsInMiddle(state: HandState): number {
  if (state.waiting.kind === 'complete') return 0;
  return state.pots.reduce((a, p) => a + p.amount, 0) + state.seats.reduce((a, p) => a + p.bet, 0);
}

/** Whether `p`'s hole card `k` is visible to `viewerSeat`. */
function cardsFor(p: HandSeatState, viewerSeat: number | null): [Card | null, Card | null] | null {
  if (viewerSeat === p.seat) return [p.cards[0], p.cards[1]];
  const vis: [Card | null, Card | null] = [p.shown[0] ? p.cards[0] : null, p.shown[1] ? p.cards[1] : null];
  if ((p.folded || p.mucked) && !p.shown[0] && !p.shown[1]) return null;
  return vis;
}

/**
 * The hand as seen by `viewerSeat` (null = spectator). Hidden cards are
 * null. The room fills `actionDeadline`, `actionTotalMs`, `equity` and
 * `ritVote.deadline`.
 */
export function handViewFor(state: HandState, viewerSeat: number | null): HandView {
  const board0 = state.boards[0]!;
  const seats: HandSeatView[] = state.seats.map((p) => {
    const cards = cardsFor(p, viewerSeat);
    const both = cards !== null && cards[0] !== null && cards[1] !== null;
    return {
      seat: p.seat,
      playerId: p.playerId,
      bet: p.bet,
      committed: p.committed,
      folded: p.folded,
      allIn: p.allIn,
      cards,
      lastAction: p.lastAction ? { ...p.lastAction } : null,
      handDesc: both ? describeCards([...p.cards, ...board0]) : null,
      equity: null,
      won: p.won,
    };
  });
  const potSum = state.pots.reduce((a, p) => a + p.amount, 0);
  const complete = state.waiting.kind === 'complete';
  return {
    n: state.n,
    stage: state.stage,
    street: state.street,
    boards: state.boards.map((b) => b.slice()),
    buttonSeat: state.buttonSeat,
    sbSeat: state.sbSeat,
    bbSeat: state.bbSeat,
    sb: state.blinds.sb,
    bb: state.blinds.bb,
    ante: state.blinds.ante,
    seats,
    pots: state.pots.map((p) => ({ amount: p.amount, eligible: p.eligible.slice() })),
    totalPot: potSum + (complete ? 0 : state.seats.reduce((a, p) => a + p.bet, 0)),
    toAct: state.waiting.kind === 'action' ? state.waiting.seat : null,
    seq: state.seq,
    actionDeadline: null,
    actionTotalMs: null,
    currentBet: state.currentBet,
    minRaiseTo: state.currentBet + state.lastFullRaise,
    ritVote: state.waiting.kind === 'ritVote' && state.ritVotes ? { votes: state.ritVotes.map((v) => ({ ...v })), deadline: 0 } : null,
    rabbit: state.rabbit ? state.rabbit.slice() : null,
    results: state.results ? clone(state.results) : null,
  };
}

/** Whether `seat` may call `showCards` right now (hand complete, something still face down). */
export function canShowCards(state: HandState, seat: number): boolean {
  if (state.waiting.kind !== 'complete') return false;
  const p = state.seats.find((q) => q.seat === seat);
  return !!p && !(p.shown[0] && p.shown[1]);
}

/**
 * Builds a 52-card deck that deals the given hole cards and board for a
 * hand with these seats and button (see `StartHandInput.deck` for the deal
 * order). Unspecified positions get the remaining cards in `createDeck`
 * order. For tests and simulations.
 */
export function stackedDeck(
  seats: number[],
  buttonSeat: number,
  holes: Record<number, [Card, Card]>,
  board: Card[] = [],
  extra: Card[] = [],
): Card[] {
  const sorted = [...seats].sort((a, b) => a - b);
  const bi = sorted.indexOf(buttonSeat);
  const order = sorted.map((_, k) => sorted[(bi + 1 + k) % sorted.length]!);
  const slots: (Card | null)[] = [];
  for (const pass of [0, 1]) for (const seat of order) slots.push(holes[seat]?.[pass] ?? null);
  for (let i = 0; i < 5; i++) slots.push(board[i] ?? null);
  for (const c of extra) slots.push(c);
  const used = new Set(slots.filter((c): c is Card => c !== null));
  const restCards = createDeck().filter((c) => !used.has(c));
  const out = slots.map((c) => c ?? restCards.shift()!);
  return [...out, ...restCards];
}
