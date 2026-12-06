import { cardRank, isRedCard, type Card } from '../cards';
import type {
  ActionType,
  BetLimit,
  ChoiceKind,
  ChoiceView,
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
import {
  RED_RIVER_MAX_EXTRA,
  boardSizeAt,
  isVariantId,
  streetOfBoardSize,
  variantRules,
  type PlayerChoice,
  type VariantId,
  type VariantRules,
} from '../variants';
import { createDeck, shuffleInPlace, type DeckKind, type RandomInt } from './deck';
import { cardCode, describeVariantHand, evaluateVariantHand, handValue, variantEvaluator } from './evaluator';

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
  /** Ignored (treated as 'off') in variants that cannot be run twice. */
  runItTwice: 'off' | 'ask' | 'always';
  autoMuck: boolean;
  /** 0 = off. Only paid in variants with two hole cards from the full deck. */
  sevenDeuceBounty: number;
  /** Default 'noLimit'. */
  betLimit?: BetLimit;
  /**
   * Hollywood Hold'em: chips a redraw costs (whole number ≥ 0, default 0).
   * The room computes it as `settings.redrawFeeBB` × the big blind.
   */
  redrawFee?: number;
}

/** Everything `startHand` needs. The room decides all of it. */
export interface StartHandInput {
  /** 1-based hand number within the game. */
  n: number;
  /** Default 'holdem'. */
  variant?: VariantId;
  /**
   * At least two players, each with stack > 0, at most
   * `variantRules(variant).maxPlayers`. Any order; the engine sorts by seat.
   */
  players: HandPlayerInput[];
  /** Must be one of the dealt-in seats. */
  buttonSeat: number;
  blinds: HandBlinds;
  /**
   * Exactly the variant's deck, already shuffled: the 52 cards, or for
   * Short Deck the 36 cards from sixes up (`shuffleDeck(randomInt, kind)`).
   * There are no burn cards. Cards are taken from index 0 onwards:
   *
   * 1. Hole cards one at a time clockwise starting with the first seat after
   *    the button, `holeCards` passes (2 in Hold'em, Face-Up, Hollywood, Red
   *    River, Short Deck and Double Board; 3 in Pineapple, Crazy Pineapple and
   *    Lazy Pineapple; 4 in Omaha and Irish; 5 in Big O).
   * 2. One board: flop (3), turn (1), river (1), then in Red River each extra
   *    card (up to `RED_RIVER_MAX_EXTRA`) as it is needed.
   *    Double Board: flop of board 0 (3), flop of board 1 (3), turn of
   *    board 0, turn of board 1, river of board 0, river of board 1.
   * 3. Running it twice: once the first board is complete, the second board's
   *    missing streets come next (turn and river, or whatever is missing).
   * 4. A rabbit hunt reveals the next undealt cards, following the red chain
   *    in Red River.
   *
   * Discards take nothing from the deck. A Hollywood redraw (before any board
   * card) shuffles the traded-in cards together with the undealt rest of the
   * deck using the `randomInt` given to `applyChoice` / `forceChoices`, then
   * deals the new cards from the front of that shuffled stub one at a time
   * clockwise; the board follows from what is left. (The stub is shuffled as
   * `[...undealt rest, ...traded-in cards]`, so a `randomInt` that always
   * returns `max - 1` leaves it in that order, which tests use.)
   * `stackedDeck` builds decks for tests.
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

/** Current `HandState.v`. */
export const HAND_STATE_VERSION = 2;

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
  /** All chips put in this hand, antes and fees included (net of uncalled chips returned). */
  committed: number;
  /** Dead ante posted (part of `committed`, never part of `bet`). */
  ante: number;
  /** Redraw fee paid (dead money in the main pot; part of `committed`, never part of `bet`). */
  fee: number;
  folded: boolean;
  allIn: boolean;
  /** Mucked at showdown (cards kept so they can still be shown afterwards). */
  mucked: boolean;
  /**
   * Real hole cards held right now (`holeCards` of them at the deal, fewer
   * after a discard). Never send this to clients; use `handViewFor`.
   */
  cards: Card[];
  /** Which hole cards are face up for everyone, parallel to `cards`. */
  shown: boolean[];
  /** Hole cards thrown away (discard) or traded in (redraw) this hand, in that order. Private to the player. */
  discarded: Card[];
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
 * - `choice`: these seats still have to make a `choice` decision → `applyChoice`
 *   per seat (or `forceChoices` on timeout).
 * - `advance`: nothing to decide; call `advance` after a short animation delay.
 * - `complete`: the hand is over. `showCards` / `rabbitHunt` / `buildHandRecord` may still be called.
 */
export type HandWaiting =
  | { kind: 'action'; seat: number }
  | { kind: 'ritVote'; seats: number[] }
  | { kind: 'choice'; choice: ChoiceKind; seats: number[] }
  | { kind: 'advance' }
  | { kind: 'complete' };

/** A choice phase in progress. Decisions stay hidden until the last one is in. */
export interface HandChoiceState {
  kind: ChoiceKind;
  /** Cards to pick (discard / expose); 0 for redraw. */
  count: number;
  /** Chips a redraw costs; 0 otherwise. */
  cost: number;
  /** One entry per asked seat, ascending seat order; `choice` null while undecided. */
  decisions: { seat: number; choice: PlayerChoice | null; auto: boolean }[];
}

/**
 * Complete state of one hand. Plain JSON data: safe to `JSON.stringify`,
 * persist and reload between any two calls. Contains hidden information
 * (deck, hole cards, pending decisions), so never send it to clients.
 * States stored by an older engine go through `upgradeHandState` first.
 */
export interface HandState {
  v: 2;
  n: number;
  variant: VariantId;
  blinds: HandBlinds;
  options: Required<HandOptions>;
  buttonSeat: number;
  /** Small blind position, or null when the small blind is 0. */
  sbSeat: number | null;
  bbSeat: number;
  /**
   * A permutation of the variant's whole deck. `deck.slice(0, deckPos)` are
   * the cards that have left it (held, on a board, or discarded: dead) and
   * `deck.slice(deckPos)` the undealt stub, in the order it will be dealt.
   * Every card of the deck is in exactly one of the two parts; a redraw
   * moves the traded-in cards back into the (reshuffled) stub.
   */
  deck: Card[];
  deckPos: number;
  /** Dealt-in seats in ascending seat order. */
  seats: HandSeatState[];
  stage: HandStage;
  /** The furthest betting round reached (on board 0). */
  street: Street;
  /** One board, or two in Double Board or once it has been decided to run it twice. */
  boards: Card[][];
  /** Chips collected from completed betting rounds (and dead antes and fees), main pot first. */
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
  /** True once betting is over and the board is being run out (hands may still be face down while a discard is pending). */
  runout: boolean;
  /** True once the live hands have been turned face up for the runout (equity applies from then on). */
  faceUp: boolean;
  runTwice: boolean;
  ritVotes: { seat: number; agree: boolean | null }[] | null;
  /** The variant's discard has been made. */
  discardDone: boolean;
  /** The choice phase in progress, else null. */
  choice: HandChoiceState | null;
  results: PotResult[] | null;
  rabbit: Card[] | null;
  /** Every action including posts, choices, shows and mucks, for the hand history. */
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

function cloneWaiting(w: HandWaiting): HandWaiting {
  switch (w.kind) {
    case 'ritVote':
      return { kind: 'ritVote', seats: w.seats.slice() };
    case 'choice':
      return { kind: 'choice', choice: w.choice, seats: w.seats.slice() };
    default:
      return { ...w };
  }
}

function clonePlayerChoice(c: PlayerChoice | null): PlayerChoice | null {
  if (c === null) return null;
  return c.kind === 'redraw' ? { ...c } : { ...c, cards: c.cards.slice() };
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
      cards: p.cards.slice(),
      shown: p.shown.slice(),
      discarded: p.discarded.slice(),
      lastAction: p.lastAction ? { ...p.lastAction } : null,
    })),
    boards: st.boards.map((b) => b.slice()),
    pots: st.pots.map((p) => ({ amount: p.amount, eligible: p.eligible.slice() })),
    waiting: cloneWaiting(st.waiting),
    ritVotes: st.ritVotes ? st.ritVotes.map((v) => ({ ...v })) : null,
    choice: st.choice
      ? { ...st.choice, decisions: st.choice.decisions.map((d) => ({ ...d, choice: clonePlayerChoice(d.choice) })) }
      : null,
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

function rulesOf(s: HandState): VariantRules {
  return variantRules(s.variant);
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

function middle(s: HandState): number {
  return s.pots.reduce((a, p) => a + p.amount, 0) + s.seats.reduce((a, p) => a + p.bet, 0);
}

function computeLegal(s: HandState, p: HandSeatState): LegalActions {
  const toCall = Math.max(0, callTarget(s, p) - p.bet);
  const canCheck = toCall === 0;
  const callAmount = canCheck ? 0 : Math.min(toCall, p.stack);
  const maxTo = p.bet + p.stack;
  const reopened = !p.acted || s.currentBet - p.actedLevel >= s.lastFullRaise;
  const canRaise = maxTo > s.currentBet && othersCanAct(s, p) && reopened;
  if (!canRaise) {
    return { canCheck, callAmount, canRaise: false, minRaiseTo: 0, maxRaiseTo: 0, maxIsAllIn: s.options.betLimit === 'noLimit' };
  }
  const minRaiseTo = Math.min(s.currentBet + s.lastFullRaise, maxTo);
  let maxRaiseTo = maxTo;
  if (s.options.betLimit === 'potLimit') {
    // Pot-sized raise: call first, then raise by the whole pot after the call.
    const potTo = s.currentBet + middle(s) + (s.currentBet - p.bet);
    maxRaiseTo = Math.max(minRaiseTo, Math.min(maxTo, potTo));
  }
  return { canCheck, callAmount, canRaise: true, minRaiseTo, maxRaiseTo, maxIsAllIn: maxRaiseTo === maxTo };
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
  // A big blind ante and redraw fees are dead money in the main pot. Classic
  // antes are layered like any other chips, so a player all-in for less than
  // the ante can win only the matching part of each opponent's ante.
  const dead = (p: HandSeatState) => (s.blinds.anteType === 'bigBlind' ? p.ante : 0) + p.fee;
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
  if (p.shown.every(Boolean)) return;
  p.shown = p.cards.map(() => true);
  events.push({ t: 'show', seat: p.seat, cards: p.cards.slice() });
  logAction(s, 'showdown', p, 'show', 0);
}

/** Whether `board` has all the cards it will get (five, or in Red River until a black card or the cap). */
function boardDone(rules: VariantRules, board: readonly Card[]): boolean {
  if (board.length < 5) return false;
  if (!rules.redRiver || board.length - 5 >= RED_RIVER_MAX_EXTRA) return true;
  return !isRedCard(board[board.length - 1]!);
}

function boardsDone(s: HandState): boolean {
  const rules = rulesOf(s);
  return s.boards.every((b) => boardDone(rules, b));
}

/** The variant's discard has to be made now (its street has been reached). */
function discardDue(s: HandState): boolean {
  const d = rulesOf(s).discard;
  return d !== null && !s.discardDone && s.boards[0]!.length >= boardSizeAt(d.after);
}

/** The variant's discard is still to come. */
function discardAhead(s: HandState): boolean {
  return rulesOf(s).discard !== null && !s.discardDone;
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

/** The first betting round starts once the deal and any redraw / expose phases are over. */
function beginBetting(s: HandState, events: GameEvent[]): void {
  proceed(s, events, idxOf(s, s.bbSeat) + 1);
}

/** A betting round is over (or there was nobody to bet). */
function endRound(s: HandState, events: GameEvent[]): void {
  collect(s, events);
  if (discardDue(s) && startChoice(s, 'discard', events)) return;
  afterRound(s, events);
}

/** After a betting round and its discard: next street, runout or showdown. */
function afterRound(s: HandState, events: GameEvent[]): void {
  const actors = s.seats.filter(canAct).length;
  if (actors <= 1 && !boardsDone(s)) {
    s.runout = true;
    s.waiting = { kind: 'advance' };
    s.stage = 'runout';
    // Hands stay face down while a discard is still to be made from them.
    if (!discardAhead(s) && !s.faceUp) beginRunoutShow(s, events);
    return;
  }
  s.waiting = { kind: 'advance' };
  s.stage = boardsDone(s) ? 'showdown' : s.runout ? 'runout' : 'betting';
}

/** Whether this hand may be run twice from here (variant, option and enough cards for both runouts). */
function ritPossible(s: HandState): boolean {
  if (!rulesOf(s).runItTwice || s.options.runItTwice === 'off' || s.boards.length !== 1) return false;
  const missing = 5 - s.boards[0]!.length;
  return missing > 0 && s.deck.length - s.deckPos >= 2 * missing;
}

/** All-in runout with no discard left: turn the live hands face up, then settle running it twice. */
function beginRunoutShow(s: HandState, events: GameEvent[]): void {
  s.faceUp = true;
  for (const p of orderFromButton(s)) if (live(p)) showSeat(s, p, events);
  if (ritPossible(s)) {
    if (s.options.runItTwice === 'always') {
      decideRit(s, true, events);
      return;
    }
    const liveSeats = s.seats.filter(live);
    s.ritVotes = liveSeats.map((p) => ({ seat: p.seat, agree: null }));
    s.waiting = { kind: 'ritVote', seats: liveSeats.map((p) => p.seat) };
    s.stage = 'ritVote';
    events.push({ t: 'ritAsk' });
    return;
  }
  s.waiting = { kind: 'advance' };
  s.stage = 'runout';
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
  const cards = board.length === 0 ? [deal(s), deal(s), deal(s)] : [deal(s)];
  board.push(...cards);
  const street = streetOfBoardSize(board.length) as Exclude<Street, 'preflop'>;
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
  if (!s.faceUp) {
    const order: HandSeatState[] = [];
    const startSeat =
      s.lastAggressor !== null && live(s.seats[idxOf(s, s.lastAggressor)]!) ? s.lastAggressor : orderFromButton(s).find(live)!.seat;
    const si = idxOf(s, startSeat);
    for (let k = 0; k < s.seats.length; k++) {
      const p = at(s, si + k);
      if (live(p)) order.push(p);
    }
    const evaluate = variantEvaluator(rulesOf(s));
    const boardCodes = s.boards.map((b) => b.map(cardCode));
    const values = new Map<number, number[]>();
    for (const p of order) {
      const hc = p.cards.map(cardCode);
      values.set(
        p.seat,
        boardCodes.map((bc) => evaluate(hc, hc.length, bc, bc.length)),
      );
    }
    const shownSeats: HandSeatState[] = [];
    for (const p of order) {
      const v = values.get(p.seat)!;
      // Mucked only if the hand cannot win a share of any pot on any board.
      const cannotWin =
        s.options.autoMuck &&
        shownSeats.length > 0 &&
        s.pots
          .filter((pot) => pot.eligible.includes(p.seat))
          .every((pot) => v.every((vb, b) => shownSeats.some((q) => pot.eligible.includes(q.seat) && values.get(q.seat)![b]! > vb)));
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
  const rules = rulesOf(s);
  const contenders = s.seats.filter((p) => live(p) && !p.mucked);
  const clockwise = orderFromButton(s);
  const nBoards = atShowdown ? s.boards.length : 1;
  const results: PotResult[] = [];
  const evals = new Map<string, ReturnType<typeof evaluateVariantHand>>();
  const evalOf = (p: HandSeatState, b: number) => {
    const key = `${p.seat}:${b}`;
    if (!evals.has(key)) evals.set(key, evaluateVariantHand(rules, p.cards, s.boards[b]!));
    return evals.get(key)!;
  };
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
        const scored = elig.map((p) => ({ p, e: evalOf(p, b) }));
        const best = Math.max(...scored.map((x) => x.e?.value ?? -1));
        const top = scored.filter((x) => (x.e?.value ?? -1) === best);
        winners = top.map((x) => x.p);
        handDesc = top[0]!.e?.description ?? null;
        winningCards = top[0]!.e?.cards.slice() ?? [];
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
  if (bounty > 0 && rules.holeCards === 2 && rules.deck === 'full') {
    for (const p of clockwise) {
      if (p.won <= 0) continue;
      const ranks = p.cards.map(cardRank);
      if (!(p.cards.length === 2 && ranks.includes('7') && ranks.includes('2'))) continue;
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

// ───────────────────────────── Choice phases ─────────────────────────────

/** Starts a choice phase for every seat concerned; false (nothing changed) when nobody is. */
function startChoice(s: HandState, kind: ChoiceKind, events: GameEvent[]): boolean {
  const rules = rulesOf(s);
  let asked: HandSeatState[];
  let count = 0;
  let cost = 0;
  if (kind === 'redraw') {
    cost = s.options.redrawFee;
    asked = s.seats.filter((p) => live(p) && (cost === 0 || p.stack > cost));
  } else if (kind === 'expose') {
    count = rules.expose;
    asked = s.seats.filter((p) => live(p) && p.cards.length >= count);
  } else {
    count = rules.discard?.count ?? 0;
    asked = s.seats.filter((p) => live(p) && p.cards.length > count);
  }
  if (asked.length === 0 || (kind !== 'redraw' && count <= 0)) return false;
  const seats = asked.map((p) => p.seat);
  s.choice = { kind, count, cost, decisions: seats.map((seat) => ({ seat, choice: null, auto: false })) };
  s.waiting = { kind: 'choice', choice: kind, seats: seats.slice() };
  s.stage = 'choice';
  events.push({ t: 'choiceAsk', kind, seats: seats.slice() });
  return true;
}

/** After the deal (and after each pre-betting phase): redraw, then expose, then the first betting round. */
function beforeBetting(s: HandState, events: GameEvent[], after: 'deal' | 'redraw' | 'expose'): void {
  const rules = rulesOf(s);
  if (after === 'deal' && rules.redraw && startChoice(s, 'redraw', events)) return;
  if (after !== 'expose' && rules.expose > 0 && startChoice(s, 'expose', events)) return;
  beginBetting(s, events);
}

function validateChoice(c: HandChoiceState, p: HandSeatState, choice: PlayerChoice): string | null {
  if (!choice || typeof choice !== 'object' || choice.kind !== c.kind) return `Expected a '${c.kind}' decision`;
  if (choice.kind === 'redraw') return typeof choice.redraw === 'boolean' ? null : 'redraw must be true or false';
  const idx = choice.cards;
  if (!Array.isArray(idx) || idx.length !== c.count) return `Pick exactly ${c.count} card${c.count === 1 ? '' : 's'}`;
  if (!idx.every((k) => Number.isInteger(k) && k >= 0 && k < p.cards.length)) return 'Card index out of range';
  if (new Set(idx).size !== idx.length) return 'Each card can be picked only once';
  return null;
}

function resolveChoice(s: HandState, events: GameEvent[], randomInt: RandomInt): void {
  const c = s.choice!;
  s.choice = null;
  const decided = new Map(c.decisions.map((d) => [d.seat, d]));
  const order = orderFromButton(s).filter((p) => decided.has(p.seat));
  const rules = rulesOf(s);
  if (c.kind === 'discard') {
    for (const p of order) {
      const d = decided.get(p.seat)!;
      const drop = new Set(d.choice!.kind === 'redraw' ? [] : d.choice!.cards);
      p.discarded.push(...p.cards.filter((_, k) => drop.has(k)));
      p.shown = p.shown.filter((_, k) => !drop.has(k));
      p.cards = p.cards.filter((_, k) => !drop.has(k));
      events.push({ t: 'discard', seat: p.seat, count: drop.size });
      logAction(s, s.street, p, 'discard', 0, d.auto);
    }
    s.discardDone = true;
    afterRound(s, events);
    return;
  }
  if (c.kind === 'expose') {
    for (const p of order) {
      const d = decided.get(p.seat)!;
      if (d.choice!.kind === 'redraw') continue;
      for (const k of d.choice!.cards) p.shown[k] = true;
      events.push({ t: 'show', seat: p.seat, cards: p.cards.map((card, k) => (p.shown[k] ? card : null)) });
      logAction(s, s.street, p, 'expose', 0, d.auto);
    }
    beforeBetting(s, events, 'expose');
    return;
  }
  const swappers = order.filter((p) => {
    const ch = decided.get(p.seat)!.choice!;
    return ch.kind === 'redraw' && ch.redraw;
  });
  if (swappers.length > 0) {
    const fee = c.cost;
    for (const p of swappers) {
      if (fee > 0) {
        p.stack -= fee;
        p.committed += fee;
        p.fee += fee;
        if (s.pots.length === 0) s.pots = [{ amount: fee, eligible: s.seats.filter(live).map((q) => q.seat) }];
        else s.pots[0]!.amount += fee;
      }
      events.push({ t: 'redraw', seat: p.seat, cost: fee });
      logAction(s, s.street, p, 'redraw', fee, decided.get(p.seat)!.auto);
    }
    const returned = new Set<Card>();
    for (const p of swappers) {
      for (const card of p.cards) returned.add(card);
      p.discarded.push(...p.cards);
      p.cards = [];
      p.shown = [];
    }
    const out = s.deck.slice(0, s.deckPos).filter((card) => !returned.has(card));
    const stub = [...s.deck.slice(s.deckPos), ...returned];
    shuffleInPlace(stub, randomInt);
    s.deck = [...out, ...stub];
    s.deckPos = out.length;
    for (let pass = 0; pass < rules.holeCards; pass++) {
      for (const p of swappers) {
        p.cards.push(deal(s));
        p.shown.push(false);
      }
    }
  }
  beforeBetting(s, events, 'redraw');
}

// ───────────────────────────── Public transitions ─────────────────────────────

/**
 * Starts a hand: posts antes and blinds, deals hole cards and returns the
 * first state. Throws on invalid input (a programming error in the room),
 * including more players than the variant's `maxPlayers`.
 *
 * Events: `handStart`, `post`…, `deal`, then either `choiceAsk` (Hollywood
 * redraw / Face-Up expose phase), or, if nobody can act at all (everyone
 * all-in from the forced bets), whatever ending the first round brings.
 * Then look at `state.waiting`.
 */
export function startHand(input: StartHandInput): { state: HandState; events: GameEvent[] } {
  const { n, buttonSeat, blinds, options } = input;
  const variant: VariantId = input.variant ?? 'holdem';
  if (!isVariantId(variant)) throw new Error(`startHand: unknown variant ${String(variant)}`);
  const rules = variantRules(variant);
  const players = [...input.players].sort((a, b) => a.seat - b.seat);
  if (players.length < 2) throw new Error('startHand: need at least two players');
  if (players.length > rules.maxPlayers) throw new Error(`startHand: ${rules.name} deals at most ${rules.maxPlayers} players`);
  if (new Set(players.map((p) => p.seat)).size !== players.length) throw new Error('startHand: duplicate seat');
  for (const p of players) {
    if (!isWhole(p.stack) || p.stack <= 0) throw new Error(`startHand: seat ${p.seat} has invalid stack ${p.stack}`);
  }
  if (!players.some((p) => p.seat === buttonSeat)) throw new Error('startHand: button seat is not dealt in');
  if (!isWhole(blinds.sb) || !isWhole(blinds.bb) || !isWhole(blinds.ante) || blinds.bb < 1) throw new Error('startHand: invalid blinds');
  if (!isWhole(options.sevenDeuceBounty)) throw new Error('startHand: invalid bounty');
  const betLimit = options.betLimit ?? 'noLimit';
  if (betLimit !== 'noLimit' && betLimit !== 'potLimit') throw new Error('startHand: invalid bet limit');
  const redrawFee = options.redrawFee ?? 0;
  if (!isWhole(redrawFee)) throw new Error('startHand: invalid redraw fee');
  const full = createDeck(rules.deck);
  const valid = new Set<string>(full);
  if (input.deck.length !== full.length || new Set(input.deck).size !== full.length || !input.deck.every((c) => valid.has(c))) {
    throw new Error(`startHand: deck must be the ${full.length} distinct cards of the ${rules.deck} deck`);
  }

  const s: HandState = {
    v: 2,
    n,
    variant,
    blinds: { sb: blinds.sb, bb: blinds.bb, ante: blinds.ante, anteType: blinds.anteType },
    options: {
      runItTwice: options.runItTwice,
      autoMuck: options.autoMuck,
      sevenDeuceBounty: options.sevenDeuceBounty,
      betLimit,
      redrawFee,
    },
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
      fee: 0,
      folded: false,
      allIn: false,
      mucked: false,
      cards: [],
      shown: [],
      discarded: [],
      acted: false,
      actedLevel: 0,
      lastAction: null,
      won: 0,
      bounty: 0,
    })),
    stage: 'betting',
    street: 'preflop',
    boards: rules.boards === 2 ? [[], []] : [[]],
    pots: [],
    currentBet: 0,
    lastFullRaise: blinds.bb,
    lastAggressor: null,
    waiting: { kind: 'advance' },
    seq: 0,
    runout: false,
    faceUp: false,
    runTwice: false,
    ritVotes: null,
    discardDone: false,
    choice: null,
    results: null,
    rabbit: null,
    log: [],
  };
  const events: GameEvent[] = [{ t: 'handStart', n, variant }];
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
  for (let pass = 0; pass < rules.holeCards; pass++) {
    for (const p of order) {
      p.cards.push(deal(s));
      p.shown.push(false);
    }
  }
  events.push({ t: 'deal' });

  s.currentBet = Math.max(blinds.bb, ...s.seats.map((p) => p.bet));
  s.lastFullRaise = blinds.bb;
  beforeBetting(s, events, 'deal');
  return { state: s, events };
}

/**
 * Turns a stored state from any engine version into a current one. A
 * version-1 state (Hold'em only, possibly mid-hand) becomes the same hand
 * played as Texas Hold'em, no-limit. Current states are returned unchanged.
 * Throws on anything else.
 */
export function upgradeHandState(old: unknown): HandState {
  const o = old as { v?: unknown } | null;
  if (!o || typeof o !== 'object') throw new Error('upgradeHandState: not a hand state');
  if (o.v === HAND_STATE_VERSION) return o as HandState;
  if (o.v !== 1) throw new Error(`upgradeHandState: unknown version ${String(o.v)}`);
  type V1Seat = Omit<HandSeatState, 'fee' | 'discarded'>;
  type V1 = Omit<HandState, 'v' | 'variant' | 'options' | 'seats' | 'faceUp' | 'discardDone' | 'choice'> & {
    options: Pick<HandOptions, 'runItTwice' | 'autoMuck' | 'sevenDeuceBounty'>;
    seats: V1Seat[];
  };
  const s = clone(o) as unknown as V1;
  const { v: _v, ...rest } = s as V1 & { v: number };
  void _v;
  return {
    v: 2,
    n: rest.n,
    variant: 'holdem',
    blinds: rest.blinds,
    options: { ...rest.options, betLimit: 'noLimit', redrawFee: 0 },
    buttonSeat: rest.buttonSeat,
    sbSeat: rest.sbSeat,
    bbSeat: rest.bbSeat,
    deck: rest.deck,
    deckPos: rest.deckPos,
    seats: rest.seats.map((p) => ({ ...p, fee: 0, cards: p.cards.slice(), shown: p.shown.slice(), discarded: [] })),
    stage: rest.stage,
    street: rest.street,
    boards: rest.boards,
    pots: rest.pots,
    currentBet: rest.currentBet,
    lastFullRaise: rest.lastFullRaise,
    lastAggressor: rest.lastAggressor,
    waiting: rest.waiting,
    seq: rest.seq,
    runout: rest.runout,
    // Version 1 turned hands face up as soon as a runout began.
    faceUp: rest.runout,
    runTwice: rest.runTwice,
    ritVotes: rest.ritVotes,
    discardDone: false,
    choice: null,
    results: rest.results,
    rabbit: rest.rabbit,
    log: rest.log,
  };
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
 *   `[legal.minRaiseTo, legal.maxRaiseTo]` (pot-limit caps `maxRaiseTo` at
 *   the pot-sized raise). Reported as a `bet` when nobody has bet this round.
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
  switch (action.type) {
    case 'fold':
      type = 'fold';
      p.folded = true;
      break;
    case 'check':
      type = 'check';
      p.acted = true;
      p.actedLevel = s.currentBet;
      break;
    case 'call':
      type = 'call';
      added = legal.callAmount;
      putIn(p, added);
      shown = added;
      p.acted = true;
      p.actedLevel = s.currentBet;
      break;
    case 'raise': {
      const to = action.amount;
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
 * street (on both boards in Double Board; then waits for an action, or for
 * another `advance` during a runout, or for a discard), or performs the
 * showdown and completes the hand.
 */
export function advance(state: HandState): StepResult {
  if (state.waiting.kind !== 'advance') return fail('not_allowed', 'The hand is not waiting to advance');
  const s = cloneState(state);
  const events: GameEvent[] = [];
  const rules = rulesOf(s);
  s.seq++;
  if (s.runout) {
    if (!boardsDone(s)) {
      if (s.boards.length === 2 && !s.runTwice) {
        // Double Board: the next street on each board.
        for (let b = 0; b < 2; b++) if (!boardDone(rules, s.boards[b]!)) dealStreet(s, b, events);
      } else dealStreet(s, s.boards.findIndex((bd) => !boardDone(rules, bd)), events);
      if (discardDue(s) && startChoice(s, 'discard', events)) return { ok: true, state: s, events };
      s.waiting = { kind: 'advance' };
      s.stage = boardsDone(s) ? 'showdown' : 'runout';
    } else showdown(s, events);
    return { ok: true, state: s, events };
  }
  if (boardsDone(s)) {
    showdown(s, events);
    return { ok: true, state: s, events };
  }
  resetRound(s);
  for (let b = 0; b < s.boards.length; b++) dealStreet(s, b, events);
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
 * What `seat` has to decide right now (for `YouView.mustChoose`), or null
 * unless the hand is in a choice phase and this seat has not decided yet.
 */
export function choiceFor(state: HandState, seat: number): { kind: ChoiceKind; count: number; cost: number } | null {
  if (state.waiting.kind !== 'choice' || !state.choice || !state.waiting.seats.includes(seat)) return null;
  return { kind: state.choice.kind, count: state.choice.count, cost: state.choice.cost };
}

/**
 * Records `seat`'s decision while `state.waiting.kind === 'choice'`. The
 * decision is final and stays hidden (no events) until the last pending seat
 * has decided; that call resolves the phase for everyone at once:
 * - discard: a `discard` event per seat (clockwise from the button's left),
 *   then the hand moves on as after any betting round (`advance`, or a
 *   runout that may turn hands up and ask about running it twice);
 * - expose: a `show` event per seat with the exposed card(s), then the
 *   first betting round starts;
 * - redraw: a `redraw` event per swapping seat (fee paid into the pot), new
 *   cards dealt from the reshuffled stub (uses `randomInt`), then the expose
 *   phase or the first betting round.
 * Validates the kind, exactly `count` distinct in-range card indexes for
 * discard/expose, and a boolean for redraw.
 */
export function applyChoice(state: HandState, seat: number, choice: PlayerChoice, randomInt: RandomInt, opts: { auto?: boolean } = {}): StepResult {
  if (state.waiting.kind !== 'choice' || !state.choice) return fail('not_allowed', 'Nothing to decide right now');
  if (!state.waiting.seats.includes(seat)) {
    return state.choice.decisions.some((d) => d.seat === seat)
      ? fail('not_allowed', 'You have already decided')
      : fail('not_allowed', 'This seat has nothing to decide');
  }
  const invalid = validateChoice(state.choice, state.seats[idxOf(state, seat)]!, choice);
  if (invalid) return fail('illegal_action', invalid);
  const s = cloneState(state);
  const events: GameEvent[] = [];
  s.seq++;
  const d = s.choice!.decisions.find((x) => x.seat === seat)!;
  d.choice = clonePlayerChoice(choice)!;
  if (d.choice.kind !== 'redraw') d.choice.cards = d.choice.cards.slice().sort((a, b) => a - b);
  d.auto = opts.auto === true;
  const remaining = s.choice!.decisions.filter((x) => x.choice === null).map((x) => x.seat);
  if (remaining.length > 0) {
    s.waiting = { kind: 'choice', choice: s.choice!.kind, seats: remaining };
    return { ok: true, state: s, events };
  }
  resolveChoice(s, events, randomInt);
  return { ok: true, state: s, events };
}

/** Every k-subset of 0 … n-1, in lexicographic order. */
function subsets(n: number, k: number): number[][] {
  const out: number[][] = [];
  const rec = (from: number, acc: number[]) => {
    if (acc.length === k) {
      out.push(acc.slice());
      return;
    }
    for (let i = from; i < n; i++) {
      acc.push(i);
      rec(i + 1, acc);
      acc.pop();
    }
  };
  rec(0, []);
  return out;
}

/**
 * The decision a timed-out or away player gets (also what `forceChoices`
 * uses), or null when `seat` has nothing to decide.
 * - redraw: keep the cards.
 * - expose: `count` card(s) picked uniformly at random with `randomInt`, so
 *   a timeout tells the table nothing.
 * - discard: keep the cards that make the best hand right now with the
 *   board (the variant's rules after the discard). Ties, and every preflop
 *   discard, are settled by the kept cards on their own: a pair first, then
 *   the highest cards (rank by rank), then suited over offsuit, then the
 *   earliest positions in the hand.
 */
export function defaultChoice(state: HandState, seat: number, randomInt: RandomInt): PlayerChoice | null {
  const c = choiceFor(state, seat);
  if (!c) return null;
  const p = state.seats[idxOf(state, seat)]!;
  if (c.kind === 'redraw') return { kind: 'redraw', redraw: false };
  if (c.kind === 'expose') {
    const idx = p.cards.map((_, k) => k);
    for (let i = 0; i < c.count; i++) {
      const j = i + randomInt(idx.length - i);
      const tmp = idx[i]!;
      idx[i] = idx[j]!;
      idx[j] = tmp;
    }
    return { kind: 'expose', cards: idx.slice(0, c.count).sort((a, b) => a - b) };
  }
  const rules = rulesOf(state);
  const deck: DeckKind = rules.deck;
  const evaluate = variantEvaluator(rules);
  const board = state.boards[0]!.map(cardCode);
  const hole = p.cards.map(cardCode);
  const keepN = p.cards.length - c.count;
  let bestKeep: number[] = [];
  let bestKey: number[] | null = null;
  for (const keep of subsets(p.cards.length, keepN)) {
    const kept = keep.map((k) => hole[k]!);
    const keptCards = keep.map((k) => p.cards[k]!);
    const key = [
      board.length > 0 ? evaluate(kept, kept.length, board, board.length) : 0,
      handValue(keptCards, deck),
      keptCards.every((x) => x[1] === keptCards[0]![1]) ? 1 : 0,
    ];
    const k = bestKey === null ? -1 : key.findIndex((v, i) => v !== bestKey![i]);
    if (bestKey === null || (k >= 0 && key[k]! > bestKey[k]!)) {
      bestKey = key;
      bestKeep = keep;
    }
  }
  const keepSet = new Set(bestKeep);
  return { kind: 'discard', cards: p.cards.map((_, k) => k).filter((k) => !keepSet.has(k)) };
}

/**
 * Choice timeout: every seat that has not decided gets `defaultChoice`
 * (marked auto in the record) and the phase resolves as in `applyChoice`.
 */
export function forceChoices(state: HandState, randomInt: RandomInt): StepResult {
  if (state.waiting.kind !== 'choice' || !state.choice) return fail('not_allowed', 'Nothing to decide right now');
  let cur = state;
  let events: GameEvent[] = [];
  for (const seat of state.waiting.seats) {
    const ch = defaultChoice(cur, seat, randomInt)!;
    const r = applyChoice(cur, seat, ch, randomInt, { auto: true });
    if (!r.ok) return r;
    cur = r.state;
    events = r.events;
  }
  // Only one transition happened as far as the room is concerned.
  cur.seq = state.seq + 1;
  return { ok: true, state: cur, events };
}

/**
 * After the hand is complete, a dealt-in player (folded, mucked or a
 * winner who was not called) reveals all their hole cards ('all'), or the
 * one at this index. Fails if those cards are already face up.
 * ('both' is accepted as an old name for 'all'.)
 */
export function showCards(state: HandState, seat: number, which: 'all' | 'both' | number): StepResult {
  if (state.waiting.kind !== 'complete') return fail('not_allowed', 'Cards can only be shown once the hand is over');
  const i = idxOf(state, seat);
  if (i < 0) return fail('not_allowed', 'Seat was not dealt in');
  const held = state.seats[i]!.cards.length;
  let idxs: number[];
  if (which === 'all' || which === 'both') idxs = state.seats[i]!.cards.map((_, k) => k);
  else if (Number.isInteger(which) && (which as number) >= 0 && (which as number) < held) idxs = [which as number];
  else return fail('illegal_action', 'Invalid card choice');
  const s = cloneState(state);
  const p = s.seats[i]!;
  if (idxs.every((k) => p.shown[k])) return fail('not_allowed', 'Already shown');
  for (const k of idxs) p.shown[k] = true;
  s.seq++;
  const events: GameEvent[] = [{ t: 'show', seat, cards: p.cards.map((c, k) => (p.shown[k] ? c : null)) }];
  logAction(s, 'showdown', p, 'show', 0);
  return { ok: true, state: s, events };
}

/** True when `rabbitHunt` would succeed. */
export function canRabbitHunt(state: HandState): boolean {
  return (
    state.waiting.kind === 'complete' &&
    !state.runTwice &&
    state.boards.length === 1 &&
    !boardDone(rulesOf(state), state.boards[0]!) &&
    state.rabbit === null
  );
}

/**
 * On a completed hand whose single board stopped short (and was not run
 * twice), reveals and records the cards that would have come next,
 * following the red chain in Red River. Once per hand.
 */
export function rabbitHunt(state: HandState): StepResult {
  if (!canRabbitHunt(state)) return fail('not_allowed', 'No rabbit hunt possible');
  const s = cloneState(state);
  const rules = rulesOf(s);
  const board = s.boards[0]!.slice();
  let pos = s.deckPos;
  while (!boardDone(rules, board) && pos < s.deck.length) board.push(s.deck[pos++]!);
  s.rabbit = board.slice(s.boards[0]!.length);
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
  return middle(state);
}

/** `p`'s hole cards as `viewerSeat` sees them (null entries face down), or null when the seat holds no visible cards. */
function cardsFor(p: HandSeatState, viewerSeat: number | null): (Card | null)[] | null {
  if (viewerSeat === p.seat) return p.cards.slice();
  if ((p.folded || p.mucked) && !p.shown.some(Boolean)) return null;
  return p.cards.map((c, k) => (p.shown[k] ? c : null));
}

/**
 * `HandSeatView.handDesc` for a fully visible hand: the variant's best hand
 * with board 0, or with two boards from the deal (Double Board, once cards
 * are out) both hands joined by " · ".
 */
function describeSeat(s: HandState, p: HandSeatState): string | null {
  const rules = rulesOf(s);
  const d0 = describeVariantHand(rules, p.cards, s.boards[0]!);
  if (rules.boards === 2 && s.boards.length === 2 && s.boards[1]!.length > 0) {
    const d1 = describeVariantHand(rules, p.cards, s.boards[1]!);
    return d0 !== null && d1 !== null ? `${d0} · ${d1}` : null;
  }
  return d0;
}

/**
 * The hand as seen by `viewerSeat` (null = spectator). Hidden cards are
 * null. The room fills `actionDeadline`, `actionTotalMs`, `equity`,
 * `ritVote.deadline`, `choice.deadline` and `choice.totalMs`.
 */
export function handViewFor(state: HandState, viewerSeat: number | null): HandView {
  const seats: HandSeatView[] = state.seats.map((p) => {
    const cards = cardsFor(p, viewerSeat);
    const all = cards !== null && cards.length > 0 && cards.every((c) => c !== null);
    return {
      seat: p.seat,
      playerId: p.playerId,
      bet: p.bet,
      committed: p.committed,
      folded: p.folded,
      allIn: p.allIn,
      cards,
      lastAction: p.lastAction ? { ...p.lastAction } : null,
      handDesc: all ? describeSeat(state, p) : null,
      equity: null,
      won: p.won,
    };
  });
  const potSum = state.pots.reduce((a, p) => a + p.amount, 0);
  const complete = state.waiting.kind === 'complete';
  const choice: ChoiceView | null =
    state.waiting.kind === 'choice' && state.choice
      ? {
          kind: state.choice.kind,
          count: state.choice.count,
          cost: state.choice.cost,
          pending: state.waiting.seats.slice(),
          deadline: null,
          totalMs: null,
        }
      : null;
  return {
    n: state.n,
    variant: state.variant,
    betLimit: state.options.betLimit,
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
    choice,
    rabbit: state.rabbit ? state.rabbit.slice() : null,
    results: state.results ? clone(state.results) : null,
  };
}

/** Whether `seat` may call `showCards` right now (hand complete, something still face down). */
export function canShowCards(state: HandState, seat: number): boolean {
  if (state.waiting.kind !== 'complete') return false;
  const p = state.seats.find((q) => q.seat === seat);
  return !!p && !p.shown.every(Boolean);
}

/** Options for `stackedDeck`. */
export interface StackedDeckOptions {
  /** Deck to build from. Default 'full'. */
  kind?: DeckKind;
  /** Hole cards per seat (passes of the deal). Default: the longest entry of `holes`, at least 2. */
  holeCards?: number;
}

/**
 * Builds a deck that deals the given hole cards and board(s) for a hand with
 * these seats and button (see `StartHandInput.deck` for the deal order).
 * - `holes`: the cards for some seats, in deal order (pass 1, pass 2, …).
 * - `board`: one board (any length; positions past the fifth card are the
 *   red-river extras), or two boards `[board0, board1]` for Double Board.
 * - `extra`: the cards that follow the board(s): a second run-it-twice
 *   board's missing streets, then rabbit-hunt or redraw stock.
 * Unspecified positions get the remaining cards in `createDeck(kind)` order.
 * Throws when a card is used twice or is not in the deck. For tests and
 * simulations.
 */
export function stackedDeck(
  seats: number[],
  buttonSeat: number,
  holes: Record<number, readonly Card[]>,
  board: readonly Card[] | readonly (readonly Card[])[] = [],
  extra: readonly Card[] = [],
  opts: StackedDeckOptions = {},
): Card[] {
  const kind = opts.kind ?? 'full';
  const sorted = [...seats].sort((a, b) => a - b);
  const bi = sorted.indexOf(buttonSeat);
  const order = sorted.map((_, k) => sorted[(bi + 1 + k) % sorted.length]!);
  const holeCards = opts.holeCards ?? Math.max(2, ...Object.values(holes).map((h) => h.length));
  const slots: (Card | null)[] = [];
  for (let pass = 0; pass < holeCards; pass++) for (const seat of order) slots.push(holes[seat]?.[pass] ?? null);
  const two = board.length > 0 && Array.isArray(board[0]);
  if (two) {
    const [b0, b1] = board as readonly (readonly Card[])[];
    const pick = (b: readonly Card[] | undefined, i: number) => b?.[i] ?? null;
    for (let i = 0; i < 3; i++) slots.push(pick(b0, i));
    for (let i = 0; i < 3; i++) slots.push(pick(b1, i));
    for (const i of [3, 4]) slots.push(pick(b0, i), pick(b1, i));
  } else {
    const b = board as readonly Card[];
    for (let i = 0; i < Math.max(5, b.length); i++) slots.push(b[i] ?? null);
  }
  for (const c of extra) slots.push(c);
  const all = createDeck(kind);
  const valid = new Set(all);
  const used = new Set<Card>();
  for (const c of slots) {
    if (c === null) continue;
    if (!valid.has(c)) throw new Error(`stackedDeck: ${c} is not in the ${kind} deck`);
    if (used.has(c)) throw new Error(`stackedDeck: ${c} used twice`);
    used.add(c);
  }
  const restCards = all.filter((c) => !used.has(c));
  const out = slots.map((c) => c ?? restCards.shift()!);
  return [...out, ...restCards];
}
