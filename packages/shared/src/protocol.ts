/**
 * Wire contract between the room server and the web client.
 *
 * The server is authoritative. After every change it sends each connection a
 * full, per-viewer `RoomView` snapshot (hidden cards are never included), plus
 * the transient `GameEvent`s that led to it, which the client uses for sounds
 * and animation. The client is a renderer: it never computes game rules.
 *
 * All chip amounts are whole numbers. All timestamps are epoch milliseconds on
 * the server clock; `RoomView.serverNow` lets the client correct for skew.
 * Seats are numbered 0 … settings.maxSeats - 1.
 */
import type { Card } from './cards';
import type { VariantId } from './variants';

export const PROTOCOL_VERSION = 3;

// ───────────────────────────── Settings ─────────────────────────────

export interface BlindLevel {
  sb: number;
  bb: number;
  ante: number;
}

export type BlindScheduleMode = 'off' | 'hands' | 'orbits' | 'minutes';

export interface BlindSchedule {
  /** What triggers the next level. 'off' keeps the blinds fixed. */
  mode: BlindScheduleMode;
  /** Hands, orbits or minutes per level, depending on `mode`. */
  interval: number;
  /**
   * Growth factor applied to the previous level once the custom `levels` run
   * out, so blinds keep increasing for ever. See `blindLevelAt`.
   */
  multiplier: number;
  /** Optional hand-written levels for level 2, 3, … (level 1 is the base blinds). */
  levels: BlindLevel[];
}

export type BotLevel = 'easy' | 'medium' | 'hard';

/** Everything here is controlled by the host only. */
export interface RoomSettings {
  /** 2–10. */
  maxSeats: number;
  /** Chips every player sits down with. */
  startingStack: number;
  /** Base (level 1) blinds. */
  smallBlind: number;
  bigBlind: number;
  /** 0 = no ante. */
  ante: number;
  /** 'classic': every dealt-in player posts. 'bigBlind': only the big blind posts it. */
  anteType: 'classic' | 'bigBlind';
  blindSchedule: BlindSchedule;

  /**
   * The games in play (see `VARIANTS` for their rules). Each new hand is dealt
   * as the next entry in the list, in turn, starting with the first.
   * `['holdem']` is plain Texas Hold'em. Never empty, no repeats. A change
   * takes effect with the next deal and restarts the rotation.
   */
  variants: VariantId[];
  /**
   * How many hands `variants` are played for; after that the table goes back
   * to no-limit Texas Hold'em by itself (`variants` becomes `['holdem']`,
   * this 0 and `betLimit` 'noLimit'). 0 = until the host changes it. Counted
   * from the moment either setting last changed. See `RoomView.variant`.
   */
  variantHands: number;
  /**
   * 'potLimit': no bet or raise may be bigger than the pot (the pot after
   * calling). 'noLimit': any amount up to all-in. Applies to every variant.
   */
  betLimit: BetLimit;

  /** Seconds a player has per decision. 0 = no limit. */
  turnTimeSec: number;
  /** Time chips each player gets for the whole game (not refilled). */
  timeChips: number;
  /** Seconds one time chip adds to the current decision. */
  timeChipSec: number;
  /** Consecutive timeouts before a player is marked away. 0 = never. */
  awayAfterTimeouts: number;
  /** Seconds between the end of one hand and the next deal. */
  nextHandDelaySec: number;

  /** If true the host must approve each seat request. */
  seatApproval: boolean;
  /**
   * 'host': a busted player stays in their seat with no chips until the host
   * restocks them (players can never rebuy by themselves). 'off': nobody is
   * restocked, which makes it an elimination game.
   */
  rebuy: 'off' | 'host';
  /** Chips a restock gives. */
  rebuyAmount: number;

  /**
   * Hollywood Hold'em: what trading in your hole cards costs, in big blinds
   * of the current level, paid into the pot. 0 = free.
   */
  redrawFeeBB: number;

  /** 'ask': the all-in players vote and all must agree. Ignored by variants that cannot be run twice. */
  runItTwice: 'off' | 'ask' | 'always';
  /** Let players reveal the undealt board cards after a hand ends early. */
  rabbitHunt: boolean;
  /** Each dealt-in player pays this to anyone who wins a pot holding 7-2. 0 = off. */
  sevenDeuceBounty: number;
  /** Losing hands at showdown are mucked instead of shown. */
  autoMuck: boolean;
  /** Players may voluntarily show their cards after a hand. */
  allowShowCards: boolean;
  /** Show win percentages when players are all-in with cards face up. */
  showEquity: boolean;
  /** Tournament style: away players are still dealt in, post blinds and auto-fold. */
  dealAwayPlayers: boolean;

  /** Track per-player statistics and show the Stats tab. */
  stats: boolean;
  /** Keep hand history and offer replays in the Hands tab. */
  handHistory: boolean;

  chat: 'everyone' | 'seated' | 'off';
  /** Players may send private messages (whispers) to one another. Needs chat to be on. */
  whispers: boolean;
  /** Real-money value of one chip, used only by the settle-up screen. 0 = play money. */
  chipValue: number;
  /** Currency symbol for the settle-up screen. */
  currency: string;
}

export type BetLimit = 'noLimit' | 'potLimit';

// ───────────────────────────── Views ─────────────────────────────

export type RoomPhase =
  /** Created, game not started yet. */
  | 'lobby'
  /** Hands are dealt automatically whenever at least two players can play. */
  | 'running'
  /** Host paused; the current hand (if any) finishes first. */
  | 'paused'
  /** Game over: final standings are shown. Host can start a new game. */
  | 'ended';

export type PlayerStatus =
  /** Seated and playing (or spectating when `seat` is null). */
  | 'active'
  /** Sitting out. */
  | 'away'
  /** Seated with no chips. */
  | 'busted';

export interface PlayerView {
  id: string;
  name: string;
  /** null = spectator. */
  seat: number | null;
  /** Chips behind, not counting chips already bet in the current hand. */
  stack: number;
  status: PlayerStatus;
  connected: boolean;
  isBot: boolean;
  botLevel: BotLevel | null;
  /** Time chips left for this game. */
  timeChips: number;
  /** Times the host has restocked this player this game. */
  rebuys: number;
  /** Finishing place once eliminated in a no-rebuy game (1 = winner). */
  place: number | null;
  /**
   * Seated and ready to play, but not dealt in until the big blind reaches
   * their seat. Happens to players who join or come back in the middle of an
   * orbit, so that nobody skips the big blind and nobody else pays it twice.
   */
  waitingForBigBlind: boolean;
  /**
   * Stood up or was removed during a live hand: they fold when the action
   * reaches them and the seat is freed when the hand ends.
   */
  leaving: boolean;
}

export type ActionType = 'fold' | 'check' | 'call' | 'bet' | 'raise';

export interface HandSeatView {
  seat: number;
  playerId: string;
  /** Chips in front of the player in the current betting round. */
  bet: number;
  /** Total chips put in during this hand, across all rounds. */
  committed: number;
  folded: boolean;
  allIn: boolean;
  /**
   * null = holds no cards (folded and mucked, or not dealt in).
   * Otherwise one entry per hole card the player holds right now (two in
   * Hold'em, up to five in other variants, fewer after a discard); an entry is
   * null while that card is face down for this viewer. A viewer always sees
   * their own cards.
   */
  cards: (Card | null)[] | null;
  /**
   * Most recent action in the current betting round, for the seat's action bubble.
   * `amount` is the raise-to total for bet/raise, the chips added for call and
   * blind/ante posts, and 0 for fold/check.
   */
  lastAction: { type: ActionType | 'sb' | 'bb' | 'ante'; amount: number; allIn: boolean } | null;
  /**
   * e.g. "Two Pair, Aces and Kings". Present whenever all of the player's hole
   * cards are visible to the viewer and the variant's rules can name a hand
   * from them (in Omaha only once the flop is out). With two boards from the
   * deal (Double Board) both hands are named, joined by " · ".
   */
  handDesc: string | null;
  /** Win probability 0–1 during an all-in runout (settings.showEquity), else null. */
  equity: number | null;
  /** Chips won in this hand, set once pots have been awarded. */
  won: number;
}

export interface PotView {
  amount: number;
  /** Seats that can win this pot. */
  eligible: number[];
}

export interface PotResult {
  /** Index into `HandView.pots` (0 = main pot). */
  potIndex: number;
  /** Which board this result is for (0, or 1 when the hand was run twice). */
  board: number;
  amount: number;
  winners: { seat: number; amount: number }[];
  /** Winning hand description, null when won without showdown. */
  handDesc: string | null;
  /** The five cards making the winning hand, for highlighting. Empty without showdown. */
  winningCards: Card[];
}

export type HandStage =
  /** Players are acting, or a finished betting round is waiting for the next street (`toAct` is null then). */
  | 'betting'
  /** All-in players are voting on running it twice. */
  | 'ritVote'
  /** No more betting possible; remaining streets are being dealt. */
  | 'runout'
  /**
   * Some players have a decision to make away from the betting: which hole
   * cards to discard, which to turn face up, or whether to swap them for new
   * ones. See `HandView.choice`. Everybody decides at the same time and
   * nothing is revealed until the last decision is in.
   */
  | 'choice'
  /** Hands are being shown and pots awarded. */
  | 'showdown'
  /** Hand is over; `results` is final. */
  | 'complete';

/**
 * A betting round. 'red1', 'red2' and 'red3' follow the first, second and
 * third extra community card of a Red River hand. See `STREETS`,
 * `boardSizeAt` and `streetName` in variants.ts.
 */
export type Street = 'preflop' | 'flop' | 'turn' | 'river' | 'red1' | 'red2' | 'red3';

/**
 * 'discard': throw away `count` of your hole cards. 'expose': turn `count` of
 * them face up for the whole table. 'redraw': keep your hole cards or shuffle
 * all of them back into the deck for new ones.
 */
export type ChoiceKind = 'discard' | 'expose' | 'redraw';

export interface ChoiceView {
  kind: ChoiceKind;
  /** Hole cards to pick for 'discard' and 'expose'. 0 for 'redraw'. */
  count: number;
  /** Chips a redraw costs (dead money into the pot). 0 when free or not a redraw. */
  cost: number;
  /** Seats that still have to decide. Seats that have decided are not told apart further. */
  pending: number[];
  /** When the undecided seats get the default decision. null = no limit. */
  deadline: number | null;
  /** Total time granted for the decision in ms, for the countdown ring. null = no limit. */
  totalMs: number | null;
}

export interface HandView {
  /** 1-based hand number within this game. */
  n: number;
  /** The game this hand is played as. */
  variant: VariantId;
  /** Betting limit in force for this hand. */
  betLimit: BetLimit;
  stage: HandStage;
  street: Street;
  /**
   * One board normally, two when running it twice or in Double Board. Each
   * lists all its cards so far: up to five, or up to eight in Red River.
   */
  boards: Card[][];
  buttonSeat: number;
  /** null when there is no small blind this hand. */
  sbSeat: number | null;
  bbSeat: number | null;
  /** Blinds in force for this hand. */
  sb: number;
  bb: number;
  ante: number;
  /** One entry per seat dealt into this hand, in seat order. */
  seats: HandSeatView[];
  /** Chips collected from completed betting rounds (main pot first). */
  pots: PotView[];
  /** All chips in the middle: `pots` plus every current-round bet. */
  totalPot: number;
  /** Seat whose turn it is, or null. */
  toAct: number | null;
  /** Increments with every action; the client echoes it in `act` so stale clicks are ignored. */
  seq: number;
  /** When the acting player's time runs out. null = no limit. */
  actionDeadline: number | null;
  /** Total time granted for this decision in ms (grows when a time chip is used). */
  actionTotalMs: number | null;
  /** Highest bet in the current round. */
  currentBet: number;
  /** Smallest legal raise-to total in the current round. */
  minRaiseTo: number;
  /** Run-it-twice vote state while `stage` is 'ritVote', else null. */
  ritVote: { votes: { seat: number; agree: boolean | null }[]; deadline: number } | null;
  /** What is being decided while `stage` is 'choice', else null. */
  choice: ChoiceView | null;
  /** Board cards revealed by a rabbit hunt, else null. Never set in a hand with two boards. */
  rabbit: Card[] | null;
  /** Final pot results once `stage` is 'complete'. */
  results: PotResult[] | null;
}

export interface LegalActions {
  canCheck: boolean;
  /** Chips to add to call (already capped at the player's stack). 0 when checking is possible. */
  callAmount: number;
  canRaise: boolean;
  /**
   * Raise-to totals for this round. When equal, that is the only raise.
   * `maxRaiseTo` is all-in in no-limit; in pot-limit it is the pot-sized raise
   * when that is less than all-in (see `maxIsAllIn`).
   */
  minRaiseTo: number;
  maxRaiseTo: number;
  /** Raising to `maxRaiseTo` puts the player all-in. */
  maxIsAllIn: boolean;
}

export interface YouView {
  playerId: string;
  isHost: boolean;
  seat: number | null;
  /** Non-null only while it is your turn. */
  legal: LegalActions | null;
  /** You must vote on running it twice. */
  mustVoteRit: boolean;
  /**
   * You have a decision to make right now (`hand.stage` is 'choice' and you
   * have not decided yet); answer with a `choose` message. Else null.
   */
  mustChoose: { kind: ChoiceKind; count: number; cost: number } | null;
  /** You may show your cards right now. */
  canShow: boolean;
  /** Which of your hole cards the whole table can already see, one entry per card you hold. */
  shownCards: boolean[];
  /** You may trigger a rabbit hunt right now. */
  canRabbit: boolean;
  seatRequested: boolean;
}

export interface BlindsView {
  /** 1-based. */
  level: number;
  sb: number;
  bb: number;
  ante: number;
  /** null when the schedule is off. */
  next: BlindLevel | null;
  /** How much of the current level is left, in the schedule's own unit. */
  remaining: { unit: 'hands' | 'orbits' | 'ms'; value: number } | null;
  /** For timed levels while the clock is running: when the level ends. null when paused or untimed. */
  levelEndsAt: number | null;
}

export interface SeatRequestView {
  playerId: string;
  name: string;
  seat: number;
}

export interface LedgerRow {
  playerId: string;
  name: string;
  /** All chips received: first buy-in, rebuys and chips added by the host. */
  buyIn: number;
  /** Chips taken off the table (removed by the host). */
  cashOut: number;
  /** Chips currently held, including chips bet in the current hand. */
  stack: number;
  /** stack + cashOut - buyIn. */
  net: number;
  rebuys: number;
}

/** Raw counters for this game; the client turns them into percentages. */
export interface PlayerStats {
  /** Hands dealt in. */
  hands: number;
  /** Hands where the player voluntarily put chips in preflop. */
  vpip: number;
  /** Hands where the player raised preflop. */
  pfr: number;
  /** Hands that reached the flop with the player still in. */
  sawFlop: number;
  /** Hands that went to showdown with the player still in. */
  wentToShowdown: number;
  /** Showdowns won (any share of a pot). */
  wonAtShowdown: number;
  /** Hands won, with or without showdown. */
  handsWon: number;
  bets: number;
  raises: number;
  calls: number;
  folds: number;
  /** Largest pot won. */
  biggestPot: number;
}

export interface GameResult {
  endedAt: number;
  /** Best first. */
  standings: { playerId: string; name: string; place: number; stack: number; net: number }[];
}

export interface VariantStatus {
  /** What the next hand will be dealt as. (The current hand's game is `hand.variant`.) */
  next: VariantId;
  /**
   * Hands still to be dealt from `settings.variants` before the table goes
   * back to Texas Hold'em. null = no limit (`settings.variantHands` is 0).
   */
  handsLeft: number | null;
}

export interface RoomView {
  code: string;
  /** Server clock when this view was built. */
  serverNow: number;
  phase: RoomPhase;
  /** Host asked to pause once the current hand is over. */
  stopAfterHand: boolean;
  /** Host asked to end the game once the current hand is over. */
  endAfterHand: boolean;
  settings: RoomSettings;
  hostId: string;
  you: YouView;
  /** Everyone in the room: seated players, bots and connected spectators. */
  players: PlayerView[];
  /** Seat index → player id, length = settings.maxSeats. */
  seats: (string | null)[];
  seatRequests: SeatRequestView[];
  blinds: BlindsView;
  variant: VariantStatus;
  /** Current hand, or the one that just finished. null before the first deal. */
  hand: HandView | null;
  /** Hands completed this game. */
  handCount: number;
  /** When the next hand will be dealt, if one is scheduled. */
  nextHandAt: number | null;
  ledger: LedgerRow[];
  /** Keyed by player id. Empty when `settings.stats` is off. */
  stats: Record<string, PlayerStats>;
  /** Set while `phase` is 'ended'. */
  result: GameResult | null;
}

// ───────────────────────────── Events and chat ─────────────────────────────

/** Transient things that just happened, in order. Used for sound and animation only. */
export type GameEvent =
  | { t: 'handStart'; n: number; variant: VariantId }
  | { t: 'post'; seat: number; kind: 'ante' | 'sb' | 'bb'; amount: number }
  | { t: 'deal' }
  /** `amount`: raise-to total for bet/raise, chips added for call, 0 for fold/check. `auto`: forced by a timeout or away status. */
  | { t: 'action'; seat: number; action: ActionType; amount: number; allIn: boolean; auto: boolean }
  | { t: 'collect' }
  | { t: 'street'; street: Exclude<Street, 'preflop'>; board: number; cards: Card[] }
  /** The listed seats have something to decide (`HandView.choice`). */
  | { t: 'choiceAsk'; kind: ChoiceKind; seats: number[] }
  /** Sent for every seat once all decisions are in. The cards themselves stay hidden. */
  | { t: 'discard'; seat: number; count: number }
  /** A seat swapped its hole cards for new ones, paying `cost` into the pot. */
  | { t: 'redraw'; seat: number; cost: number }
  | { t: 'ritAsk' }
  | { t: 'ritResult'; twice: boolean }
  /** Cards turned face up: at showdown, voluntarily after the hand, or the forced card in Face-Up Hold'em. One entry per hole card held; null = still face down. */
  | { t: 'show'; seat: number; cards: (Card | null)[] }
  | { t: 'muck'; seat: number }
  | { t: 'win'; seat: number; amount: number; potIndex: number; board: number }
  | { t: 'bounty'; seat: number; amount: number }
  | { t: 'handEnd'; n: number }
  | { t: 'rabbit'; cards: Card[] }
  | { t: 'timeChip'; seat: number }
  | { t: 'blindsUp'; level: number; sb: number; bb: number; ante: number }
  | { t: 'emote'; playerId: string; emoji: string; target: string | null }
  | { t: 'notice'; text: string };

export interface ChatMessage {
  id: number;
  t: number;
  /** null for system messages. */
  playerId: string | null;
  name: string;
  text: string;
  /**
   * Set on a whisper: the one player, besides the sender, who receives it.
   * Nobody else (not even the host) is ever sent the message. null for
   * ordinary table chat.
   */
  to: { playerId: string; name: string } | null;
}

// ───────────────────────────── Hand history ─────────────────────────────

export interface HandRecordPlayer {
  seat: number;
  playerId: string;
  name: string;
  startStack: number;
  endStack: number;
  /**
   * The hole cards the player ended the hand with, as visible to the
   * requesting viewer: their own cards, plus any shown at the table.
   */
  cards: (Card | null)[] | null;
  /** Hole cards the viewer themselves threw away or swapped during the hand; empty for everyone else. */
  discarded: Card[];
}

export interface HandRecordAction {
  street: Street | 'showdown';
  seat: number;
  /**
   * 'discard': threw hole cards away. 'expose': turned a hole card face up
   * (Face-Up Hold'em). 'redraw': swapped hole cards for new ones. These three
   * are recorded on the street they happened on.
   */
  type: ActionType | 'ante' | 'sb' | 'bb' | 'show' | 'muck' | 'discard' | 'expose' | 'redraw';
  /** Chips this action added to the pot (the fee for a 'redraw'). */
  amount: number;
  /** The player's total bet in this betting round after the action. */
  to: number;
  allIn: boolean;
  /** Made automatically (timeout or away). */
  auto: boolean;
}

export interface HandRecord {
  n: number;
  variant: VariantId;
  startedAt: number;
  endedAt: number;
  level: number;
  sb: number;
  bb: number;
  ante: number;
  buttonSeat: number;
  sbSeat: number | null;
  bbSeat: number | null;
  players: HandRecordPlayer[];
  actions: HandRecordAction[];
  boards: Card[][];
  rabbit: Card[] | null;
  totalPot: number;
  results: PotResult[];
}

export interface HandSummary {
  n: number;
  variant: VariantId;
  endedAt: number;
  totalPot: number;
  /** First board. */
  board: Card[];
  winners: { playerId: string; name: string; amount: number }[];
  /** The viewer's own cards and result in that hand, if they were dealt in. */
  yourCards: Card[] | null;
  yourNet: number | null;
}

// ───────────────────────────── Client → server ─────────────────────────────

export type HostCommand =
  | { cmd: 'updateSettings'; patch: Partial<RoomSettings> }
  | { cmd: 'start' }
  | { cmd: 'pause' }
  | { cmd: 'resume' }
  | { cmd: 'stopAfterHand'; value: boolean }
  /** Finish the game (after the current hand) and show final standings. */
  | { cmd: 'endGame' }
  /** Reset stacks, ledger, stats, blinds and time chips; back to the lobby. */
  | { cmd: 'newGame' }
  | { cmd: 'approveSeat'; playerId: string }
  | { cmd: 'denySeat'; playerId: string }
  /** Give a busted player `settings.rebuyAmount` chips. Only with `settings.rebuy: 'host'`. */
  | { cmd: 'restock'; playerId: string }
  /** Remove a player (or bot) from their seat. */
  | { cmd: 'kick'; playerId: string }
  /** Set a player's stack; takes effect between hands. */
  | { cmd: 'setStack'; playerId: string; stack: number }
  | { cmd: 'setAway'; playerId: string; away: boolean }
  | { cmd: 'setTimeChips'; playerId: string; count: number }
  | { cmd: 'moveSeat'; playerId: string; seat: number }
  | { cmd: 'shuffleSeats' }
  | { cmd: 'transferHost'; playerId: string }
  | { cmd: 'addBot'; seat?: number; level: BotLevel; name?: string }
  /** Jump to a blind level (1-based) from the next hand. */
  | { cmd: 'setBlindLevel'; level: number };

export type ClientMessage =
  /**
   * Must be the first message on every connection. `token` is the device's
   * secret id. `name` is used only the first time a device joins a room: names
   * cannot be changed afterwards.
   */
  | { type: 'hello'; protocol: number; token: string; name: string }
  /** Take a seat (or ask the host for it when approval is on). */
  | { type: 'sit'; seat: number }
  | { type: 'cancelSit' }
  /** Leave the seat and keep watching. Folds the current hand. */
  | { type: 'stand' }
  | { type: 'away'; away: boolean }
  /**
   * `raise` covers both betting and raising; `amount` is the raise-to total
   * for this round. Raising to `maxRaiseTo` is all-in.
   */
  | { type: 'act'; hand: number; seq: number; action: 'fold' | 'check' | 'call' | 'raise'; amount?: number }
  | { type: 'timeChip' }
  /** After the hand: show all your hole cards, or just the one at this index. */
  | { type: 'show'; cards: 'all' | number }
  /**
   * Your decision while `you.mustChoose` is set. `hand` is the hand number
   * (stale answers are ignored). For 'discard' and 'expose', `cards` lists the
   * indexes (into your hole cards, as in `HandSeatView.cards`) of exactly
   * `count` distinct cards. For 'redraw', `redraw` says whether to swap.
   * A decision is final once sent.
   */
  | { type: 'choose'; hand: number; cards?: number[]; redraw?: boolean }
  | { type: 'ritVote'; agree: boolean }
  | { type: 'rabbit' }
  /** With `to` (a player id) the message is a whisper only that player and you can see. */
  | { type: 'chat'; text: string; to?: string }
  | { type: 'emote'; emoji: string; target?: string }
  /** Page through hand summaries, newest first. Refused when `settings.handHistory` is off. */
  | { type: 'getHands'; before?: number; limit?: number }
  | { type: 'getHand'; n: number }
  | ({ type: 'host' } & HostCommand);

// ───────────────────────────── Server → client ─────────────────────────────

export type ErrorCode =
  | 'room_not_found'
  | 'bad_protocol'
  | 'bad_request'
  | 'not_host'
  | 'not_allowed'
  | 'seat_taken'
  | 'room_full'
  | 'not_your_turn'
  | 'illegal_action'
  | 'rate_limited';

export type ServerMessage =
  | { type: 'welcome'; protocol: number; view: RoomView; chat: ChatMessage[] }
  | { type: 'state'; view: RoomView; events: GameEvent[] }
  | { type: 'chat'; message: ChatMessage }
  | { type: 'hands'; hands: HandSummary[]; more: boolean }
  | { type: 'hand'; record: HandRecord }
  /** `fatal` errors are followed by the server closing the socket. */
  | { type: 'error'; code: ErrorCode; message: string; fatal: boolean };

/**
 * Keep-alive: the client sends this bare string (not JSON) every so often and
 * the server answers with `KEEPALIVE_PONG` without waking the room.
 */
export const KEEPALIVE_PING = 'ping';
export const KEEPALIVE_PONG = 'pong';

// ───────────────────────────── HTTP API ─────────────────────────────

/** POST /api/rooms */
export interface CreateRoomRequest {
  token: string;
  name: string;
  settings?: Partial<RoomSettings>;
}
export interface CreateRoomResponse {
  code: string;
}

/** GET /api/rooms/:code */
export interface RoomInfoResponse {
  exists: boolean;
  phase?: RoomPhase;
  hostName?: string;
  seated?: number;
  maxSeats?: number;
}

export const ROOM_CODE_LENGTH = 6;
/** No 0/O/1/I/L so codes are easy to read aloud. */
export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const MAX_NAME_LENGTH = 20;
export const MAX_CHAT_LENGTH = 300;
