/**
 * No-Limit Hold'em rules engine: one hand at a time, as a pure,
 * deterministic state machine over plain JSON data.
 *
 * ## Calling sequence (for the room)
 *
 * ```ts
 * const deck = shuffleDeck(randomInt);                    // room supplies randomness
 * let { state, events } = startHand({ n, players, buttonSeat, blinds, deck, options });
 * // persist JSON.stringify(state); broadcast handViewFor(state, seat) per viewer + events
 *
 * loop on state.waiting:
 *   { kind: 'action', seat }   → applyAction(state, seat, { type: 'fold'|'check'|'call' } | { type: 'raise', amount })
 *                                legalActionsFor(state, seat) tells the client what is allowed.
 *                                On timeout / away: forceAction(state)   (check if legal, else fold; auto: true)
 *   { kind: 'ritVote', seats } → voteRunItTwice(state, seat, agree) per seat;
 *                                on timeout: declineRunItTwice(state)
 *   { kind: 'advance' }        → wait a moment for the client to animate, then advance(state)
 *                                (deals the next street, or runs one runout street, or does the showdown)
 *   { kind: 'complete' }       → hand over. finalStacks(state) gives stacks to write back.
 *                                buildHandRecord(state, meta) to persist the history.
 *                                Optional afterwards: showCards(state, seat, 'both'|0|1), rabbitHunt(state)
 *                                (then rebuild the record).
 * ```
 *
 * Every transition returns `StepResult`: `{ ok: true, state, events }` with
 * a NEW state (the input is never mutated) and the ordered `GameEvent`s it
 * produced, or `{ ok: false, code, error }` for illegal input, with `code`
 * one of the protocol `ErrorCode`s 'not_your_turn' | 'illegal_action' |
 * 'not_allowed'. `startHand` throws only on invalid room input.
 *
 * `state.stage` mirrors `HandView.stage`: 'betting' (also between streets
 * while waiting for `advance`), 'ritVote', 'runout' (all-in, hands face up,
 * board being dealt one street per `advance`), 'showdown' (the next `advance`
 * shows hands and awards pots), 'complete'.
 *
 * During a runout, `runoutEquity(state, randomInt)` gives the numbers for
 * `HandSeatView.equity` (when settings.showEquity).
 */
export type { RandomInt } from './deck';
export { createDeck, shuffleDeck, shuffleInPlace, seededRandomInt } from './deck';

export type { HandEvaluation } from './evaluator';
export {
  HandCategory,
  CATEGORY_NAMES,
  evaluateHand,
  evaluateCodes,
  handValue,
  compareHands,
  describeValue,
  describeCards,
  cardCode,
  CARD_CODES,
  CODE_CARDS,
} from './evaluator';

export type { EquityOptions } from './equity';
export { computeEquity } from './equity';

export type {
  HandPlayerInput,
  HandBlinds,
  HandOptions,
  StartHandInput,
  PlayerAction,
  HandSeatState,
  HandWaiting,
  HandState,
  HandErrorCode,
  StepResult,
} from './hand';
export {
  startHand,
  applyAction,
  forceAction,
  advance,
  voteRunItTwice,
  declineRunItTwice,
  showCards,
  canShowCards,
  rabbitHunt,
  canRabbitHunt,
  waitingFor,
  legalActionsFor,
  finalStacks,
  chipsInMiddle,
  handViewFor,
  stackedDeck,
} from './hand';

export type { StoredHandRecord, StoredHandRecordPlayer, HandRecordMeta } from './record';
export { buildHandRecord, viewHandRecord, summarizeHand, runoutEquity } from './record';
