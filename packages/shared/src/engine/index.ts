/**
 * Poker rules engine for Texas Hold'em and its variants (see `VARIANTS` in
 * variants.ts): one hand at a time, as a pure, deterministic state machine
 * over plain JSON data. Everything about a hand follows
 * `variantRules(state.variant)`; plain Hold'em behaves exactly as before.
 *
 * ## Calling sequence (for the room)
 *
 * ```ts
 * const rules = variantRules(variant);                    // too many players? deal 'holdem' instead
 * const deck = shuffleDeck(randomInt, rules.deck);        // room supplies randomness; 'short' = 36 cards
 * let { state, events } = startHand({
 *   n, variant, players, buttonSeat, blinds, deck,
 *   options: { runItTwice, autoMuck, sevenDeuceBounty,
 *              betLimit: settings.betLimit,                        // 'noLimit' | 'potLimit'
 *              redrawFee: settings.redrawFeeBB * blinds.bb },      // whole chips
 * });
 * // persist JSON.stringify(state); broadcast handViewFor(state, seat) per viewer + events
 * // (a state stored by an older engine: state = upgradeHandState(JSON.parse(stored)))
 *
 * loop on state.waiting:
 *   { kind: 'action', seat }   → applyAction(state, seat, { type: 'fold'|'check'|'call' } | { type: 'raise', amount })
 *                                legalActionsFor(state, seat) tells the client what is allowed
 *                                (pot-limit caps maxRaiseTo; `maxIsAllIn` says whether the max is all-in).
 *                                On timeout / away: forceAction(state)   (check if legal, else fold; auto: true)
 *   { kind: 'choice', choice, seats }
 *                              → a choice phase: every listed seat decides at the same time.
 *                                choiceFor(state, seat) → { kind, count, cost } | null  (YouView.mustChoose)
 *                                applyChoice(state, seat, playerChoice, randomInt) per seat (a `choose`
 *                                message: { kind: 'discard'|'expose', cards: number[] } or
 *                                { kind: 'redraw', redraw: boolean }). Decisions are final and hidden;
 *                                the last one resolves the phase. An away seat can be answered at once
 *                                with applyChoice(state, seat, defaultChoice(state, seat, randomInt)!,
 *                                randomInt, { auto: true }).
 *                                On timeout: forceChoices(state, randomInt) (defaults for every pending seat).
 *                                The room fills HandView.choice.deadline / totalMs.
 *   { kind: 'ritVote', seats } → voteRunItTwice(state, seat, agree) per seat;
 *                                on timeout: declineRunItTwice(state)
 *   { kind: 'advance' }        → wait a moment for the client to animate, then advance(state)
 *                                (deals the next street (both boards in Double Board), or one runout street,
 *                                or the next red-river card, or does the showdown)
 *   { kind: 'complete' }       → hand over. finalStacks(state) gives stacks to write back.
 *                                buildHandRecord(state, meta) to persist the history.
 *                                Optional afterwards: showCards(state, seat, 'all' | cardIndex), rabbitHunt(state)
 *                                (then rebuild the record). canShowCards / canRabbitHunt say whether allowed.
 * ```
 *
 * Every transition returns `StepResult`: `{ ok: true, state, events }` with
 * a NEW state (the input is never mutated) and the ordered `GameEvent`s it
 * produced, or `{ ok: false, code, error }` for illegal input, with `code`
 * one of the protocol `ErrorCode`s 'not_your_turn' | 'illegal_action' |
 * 'not_allowed'. `startHand` throws only on invalid room input (including
 * more players than `rules.maxPlayers`, or a deck that is not exactly the
 * variant's deck).
 *
 * `state.stage` mirrors `HandView.stage`: 'betting' (also between streets
 * while waiting for `advance`), 'choice', 'ritVote', 'runout' (all-in, board
 * being dealt one street per `advance`), 'showdown' (the next `advance`
 * shows hands and awards pots), 'complete'.
 *
 * ## Choice phases and their events
 *
 * Each starts with a `choiceAsk { kind, seats }` event and ends, when the
 * last decision is in, with:
 * - 'redraw' (Hollywood; right after the deal): `redraw { seat, cost }` per
 *   swapping seat. Only seats with `stack > fee` (any seat when the fee is 0)
 *   are asked; with nobody to ask the phase is skipped. The fee is dead
 *   money in the main pot at once. New cards come from the reshuffled stub
 *   (this is what `randomInt` is for).
 * - 'expose' (Face-Up; after any redraw, before the first bet): a `show`
 *   event per seat with the exposed card(s); they stay face up all hand.
 * - 'discard' (Pineapple after preflop, Crazy Pineapple and Irish after the
 *   flop betting round): a `discard { seat, count }` per seat still in the
 *   hand (all-in or not). Not asked when the hand already ended.
 * Record entries of type 'discard' | 'expose' | 'redraw' are logged on the
 * street they happen on.
 *
 * ## All-in runouts
 *
 * When betting is over early, hands are turned face up (`show` events) only
 * once no discard remains: e.g. Irish all-in preflop deals the flop face
 * down (`advance`), runs the discard phase, THEN shows hands, THEN asks
 * about running it twice, then the runout continues. `state.faceUp` tells
 * that hands are up; `runoutEquity(state, randomInt)` gives the numbers for
 * `HandSeatView.equity` (when settings.showEquity) from then on (null
 * before). Running it twice is only offered when the variant allows it and
 * the deck holds enough cards for both runouts; otherwise it behaves as
 * 'off' (no vote).
 *
 * ## Evaluation for the room and the bots
 *
 * `evaluateVariantHand(variant, hole, board)` → best hand with the five
 * cards used (or null), `describeVariantHand` → `handDesc` text, and the
 * allocation-free `variantEvaluator(variant)` → `(holeCodes, nh, boardCodes,
 * nb) => value` (-1 = no hand yet) for Monte Carlo. Card codes from
 * `cardCode`. `computeEquity(hands, board, randomInt, { variant })` works
 * for every variant (red-river continuation included).
 */
export type { RandomInt, DeckKind } from './deck';
export { createDeck, shuffleDeck, shuffleInPlace, seededRandomInt, lowestRankIndex } from './deck';

export type { HandEvaluation, CodeEvaluator } from './evaluator';
export {
  HandCategory,
  CATEGORY_NAMES,
  evaluateHand,
  evaluateCodes,
  evaluate5,
  handValue,
  compareHands,
  describeValue,
  describeCards,
  valueCategory,
  cardCode,
  CARD_CODES,
  CODE_CARDS,
  variantEvaluator,
  evaluateVariantHand,
  variantHandValue,
  describeVariantHand,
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
  HandChoiceState,
  HandState,
  HandErrorCode,
  StepResult,
  StackedDeckOptions,
} from './hand';
export {
  HAND_STATE_VERSION,
  startHand,
  upgradeHandState,
  applyAction,
  forceAction,
  advance,
  voteRunItTwice,
  declineRunItTwice,
  applyChoice,
  defaultChoice,
  forceChoices,
  choiceFor,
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
