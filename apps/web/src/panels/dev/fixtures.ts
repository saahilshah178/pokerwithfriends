/**
 * Typed fixtures for /dev/panels. Not shipped: only DevPanels imports this.
 * Stacks, ledger and hand records are internally consistent (nets sum to zero,
 * hand actions add up to the recorded pots and end stacks).
 */
import { DEFAULT_SETTINGS } from '@pwf/shared';
import type {
  ChatMessage,
  HandRecord,
  HandView,
  HandSummary,
  LedgerRow,
  PlayerStats,
  PlayerView,
  RoomSettings,
  RoomView,
  VariantId,
} from '@pwf/shared';

const T0 = Date.UTC(2026, 10, 18, 19, 30, 0);
const MIN = 60_000;

export const fixtureSettings: RoomSettings = {
  ...DEFAULT_SETTINGS,
  maxSeats: 9,
  startingStack: 2000,
  smallBlind: 10,
  bigBlind: 20,
  blindSchedule: { mode: 'hands', interval: 10, multiplier: 1.5, levels: [{ sb: 15, bb: 30, ante: 0 }] },
  turnTimeSec: 20,
  runItTwice: 'ask',
  rebuy: 'host',
  rebuyAmount: 2000,
  sevenDeuceBounty: 50,
};

function player(p: Partial<PlayerView> & Pick<PlayerView, 'id' | 'name'>): PlayerView {
  return {
    seat: null,
    stack: 0,
    status: 'active',
    connected: true,
    isBot: false,
    botLevel: null,
    timeChips: 2,
    rebuys: 0,
    waitingForBigBlind: false,
    leaving: false,
    place: null,
    ...p,
  };
}

export const fixturePlayers: PlayerView[] = [
  player({ id: 'p-alice', name: 'Alice', seat: 0, stack: 5200 }),
  player({ id: 'p-bob', name: 'Bob', seat: 1, stack: 1180, timeChips: 1 }),
  player({ id: 'p-carol', name: 'Carol', seat: 2, stack: 2000, status: 'away' }),
  player({ id: 'bot-1', name: 'Botty McBotface', seat: 4, stack: 3870, isBot: true, botLevel: 'hard' }),
  player({ id: 'p-eve', name: 'Eve', seat: 5, stack: 0, status: 'busted', rebuys: 1, timeChips: 0 }),
  player({ id: 'p-frank', name: 'Franklin Montgomery', seat: 7, stack: 2250, connected: false }),
  player({ id: 'p-grace', name: 'Grace' }),
  player({ id: 'p-hannah', name: 'Hannah' }),
];

const seats: (string | null)[] = Array.from({ length: 9 }, () => null);
for (const p of fixturePlayers) if (p.seat !== null) seats[p.seat] = p.id;

export const fixtureLedger: LedgerRow[] = [
  { playerId: 'p-alice', name: 'Alice', buyIn: 2000, cashOut: 0, stack: 5200, net: 3200, rebuys: 0 },
  { playerId: 'p-bob', name: 'Bob', buyIn: 2000, cashOut: 0, stack: 1180, net: -820, rebuys: 0 },
  { playerId: 'p-carol', name: 'Carol', buyIn: 2000, cashOut: 0, stack: 2000, net: 0, rebuys: 0 },
  { playerId: 'bot-1', name: 'Botty McBotface', buyIn: 2000, cashOut: 0, stack: 3870, net: 1870, rebuys: 0 },
  { playerId: 'p-eve', name: 'Eve', buyIn: 4000, cashOut: 0, stack: 0, net: -4000, rebuys: 1 },
  { playerId: 'p-frank', name: 'Franklin Montgomery', buyIn: 2000, cashOut: 0, stack: 2250, net: 250, rebuys: 0 },
  { playerId: 'p-dan', name: 'Dan', buyIn: 2000, cashOut: 1500, stack: 0, net: -500, rebuys: 0 },
];

function stats(s: Partial<PlayerStats>): PlayerStats {
  return {
    hands: 0,
    vpip: 0,
    pfr: 0,
    sawFlop: 0,
    wentToShowdown: 0,
    wonAtShowdown: 0,
    handsWon: 0,
    bets: 0,
    raises: 0,
    calls: 0,
    folds: 0,
    biggestPot: 0,
    ...s,
  };
}

export const fixtureStats: Record<string, PlayerStats> = {
  'p-alice': stats({ hands: 48, vpip: 17, pfr: 12, sawFlop: 15, wentToShowdown: 7, wonAtShowdown: 5, handsWon: 14, bets: 21, raises: 15, calls: 12, folds: 30, biggestPot: 7300 }),
  'p-bob': stats({ hands: 48, vpip: 26, pfr: 4, sawFlop: 22, wentToShowdown: 12, wonAtShowdown: 4, handsWon: 8, bets: 6, raises: 5, calls: 31, folds: 22, biggestPot: 3200 }),
  'p-carol': stats({ hands: 31, vpip: 8, pfr: 6, sawFlop: 7, wentToShowdown: 2, wonAtShowdown: 1, handsWon: 5, bets: 9, raises: 7, calls: 3, folds: 23, biggestPot: 900 }),
  'bot-1': stats({ hands: 48, vpip: 20, pfr: 15, sawFlop: 18, wentToShowdown: 8, wonAtShowdown: 5, handsWon: 12, bets: 19, raises: 18, calls: 9, folds: 28, biggestPot: 2415 }),
  'p-eve': stats({ hands: 22, vpip: 15, pfr: 9, sawFlop: 12, wentToShowdown: 6, wonAtShowdown: 1, handsWon: 3, bets: 10, raises: 11, calls: 8, folds: 7, biggestPot: 1600 }),
  'p-frank': stats({ hands: 40, vpip: 11, pfr: 0, sawFlop: 10, wentToShowdown: 0, wonAtShowdown: 0, handsWon: 6, bets: 4, raises: 0, calls: 0, folds: 29, biggestPot: 640 }),
  'p-grace': stats({}),
};

/**
 * Which games the table is playing. 'holdem': plain Hold'em. 'omaha': pot-limit
 * Omaha with 6 hands left. 'mix': Omaha and Big O in turn for the whole game,
 * an Omaha hand under way. 'lastHand': the final hand of an Irish Poker run,
 * Hold'em next. 'hollywood': Hollywood Hold'em with a 2 big blind trade-in fee.
 */
export type FixtureGame = 'holdem' | 'omaha' | 'mix' | 'lastHand' | 'hollywood';

const GAMES: Record<FixtureGame, { settings: Partial<RoomSettings>; hand: VariantId | null; variant: RoomView['variant'] }> = {
  holdem: { settings: {}, hand: null, variant: { next: 'holdem', handsLeft: null } },
  omaha: { settings: { variants: ['omaha'], variantHands: 10, betLimit: 'potLimit' }, hand: 'omaha', variant: { next: 'omaha', handsLeft: 6 } },
  mix: { settings: { variants: ['omaha', 'bigO'], betLimit: 'potLimit' }, hand: 'omaha', variant: { next: 'bigO', handsLeft: null } },
  lastHand: { settings: {}, hand: 'irish', variant: { next: 'holdem', handsLeft: null } },
  hollywood: { settings: { variants: ['hollywood'], redrawFeeBB: 2 }, hand: 'hollywood', variant: { next: 'hollywood', handsLeft: null } },
};

/** A hand under way, with just enough filled in for the chrome around the table. */
function liveHand(n: number, variant: VariantId, betLimit: RoomSettings['betLimit']): HandView {
  return {
    n,
    variant,
    betLimit,
    stage: 'betting',
    street: 'preflop',
    boards: [[]],
    buttonSeat: 0,
    sbSeat: 1,
    bbSeat: 2,
    sb: 15,
    bb: 30,
    ante: 0,
    seats: [],
    pots: [],
    totalPot: 45,
    toAct: 4,
    seq: 3,
    actionDeadline: null,
    actionTotalMs: null,
    currentBet: 30,
    minRaiseTo: 60,
    ritVote: null,
    choice: null,
    rabbit: null,
    results: null,
  };
}

export function makeView(opts: {
  viewer: 'host' | 'guest';
  chipValue?: number;
  empty?: boolean;
  extras?: boolean;
  game?: FixtureGame;
}): RoomView {
  const viewerId = opts.viewer === 'host' ? 'p-alice' : 'p-bob';
  const viewer = fixturePlayers.find((p) => p.id === viewerId);
  const extras = opts.extras ?? true;
  const game = GAMES[opts.game ?? 'holdem'];
  const settings: RoomSettings = { ...fixtureSettings, chipValue: opts.chipValue ?? 0, stats: extras, handHistory: extras, ...game.settings };
  if (opts.empty) {
    const host = player({ id: 'p-alice', name: 'Alice', seat: 0, stack: 2000 });
    const emptySeats: (string | null)[] = Array.from({ length: 9 }, () => null);
    emptySeats[0] = host.id;
    return {
      code: 'K7QX4M',
      serverNow: T0,
      phase: 'lobby',
      stopAfterHand: false,
      endAfterHand: false,
      settings: { ...settings, blindSchedule: { ...settings.blindSchedule, mode: 'off' } },
      hostId: host.id,
      you: { ...baseYou, playerId: host.id, isHost: opts.viewer === 'host', seat: 0 },
      players: [host],
      seats: emptySeats,
      seatRequests: [],
      blinds: { level: 1, sb: 10, bb: 20, ante: 0, next: null, remaining: null, levelEndsAt: null },
      variant: game.variant,
      hand: null,
      handCount: 0,
      nextHandAt: null,
      ledger: [{ playerId: host.id, name: host.name, buyIn: 2000, cashOut: 0, stack: 2000, net: 0, rebuys: 0 }],
      stats: {},
      result: null,
    };
  }
  return {
    code: 'K7QX4M',
    serverNow: T0 + 40 * MIN,
    phase: 'running',
    stopAfterHand: false,
    endAfterHand: false,
    settings,
    hostId: 'p-alice',
    you: { ...baseYou, playerId: viewerId, isHost: opts.viewer === 'host', seat: viewer?.seat ?? null },
    players: fixturePlayers,
    seats,
    seatRequests: [{ playerId: 'p-hannah', name: 'Hannah', seat: 3 }],
    blinds: {
      level: 2,
      sb: 15,
      bb: 30,
      ante: 0,
      next: { sb: 20, bb: 40, ante: 0 },
      remaining: { unit: 'hands', value: 4 },
      levelEndsAt: null,
    },
    variant: game.variant,
    hand: game.hand ? liveHand(14, game.hand, settings.betLimit) : null,
    handCount: 13,
    nextHandAt: null,
    ledger: fixtureLedger,
    stats: fixtureStats,
    result: null,
  };
}

const baseYou: RoomView['you'] = {
  playerId: 'p-alice',
  isHost: true,
  seat: 0,
  legal: null,
  mustVoteRit: false,
  mustChoose: null,
  canShow: false,
  shownCards: [false, false],
  canRabbit: false,
  seatRequested: false,
};

let chatId = 1;
function msg(
  minute: number,
  playerId: string | null,
  name: string,
  text: string,
  to: ChatMessage['to'] = null,
): ChatMessage {
  return { id: chatId++, t: T0 + minute * MIN, playerId, name, text, to };
}

export const fixtureChat: ChatMessage[] = [
  msg(0, null, '', 'Alice created the room.'),
  msg(1, 'p-alice', 'Alice', 'Welcome everyone! Blinds go up every 10 hands.'),
  msg(2, 'p-bob', 'Bob', 'gl all'),
  msg(2, 'p-carol', 'Carol', 'good luck 🍀'),
  msg(3, null, '', 'Botty McBotface sat down in seat 5.'),
  msg(9, 'p-eve', 'Eve', 'how did that river hit AGAIN'),
  msg(9, 'p-alice', 'Alice', 'Set over set, nothing to be done there.'),
  msg(10, 'p-frank', 'Franklin Montgomery', 'brb, grabbing a drink'),
  msg(14, 'p-bob', 'Bob', 'Can we turn on run it twice? Some of these all-ins are brutal and I would rather take some variance off the table when we are this deep.'),
  msg(15, 'p-alice', 'Alice', 'Done, it asks the all-in players now.'),
  msg(15, null, '', 'The host changed the settings: run it twice is now "ask".'),
  msg(21, 'p-grace', 'Grace', 'watching from the rail 👀'),
  msg(30, 'p-eve', 'Eve', 'busted, host can I get a restock?'),
  msg(31, 'p-carol', 'Carol', 'nh'),
  msg(32, 'p-bob', 'Bob', 'psst, are you folding that flush draw?', { playerId: 'p-alice', name: 'Alice' }),
  msg(33, 'p-alice', 'Alice', 'Only if he keeps betting big. Do not tell Eve.', { playerId: 'p-bob', name: 'Bob' }),
];

/** A simple hand: preflop raise, c-bet, fold. Rabbit hunt revealed turn and river. */
export const handSimple: HandRecord = {
  n: 3,
  variant: 'holdem',
  startedAt: T0 + 8 * MIN,
  endedAt: T0 + 9 * MIN,
  level: 1,
  sb: 10,
  bb: 20,
  ante: 0,
  buttonSeat: 0,
  sbSeat: 1,
  bbSeat: 2,
  players: [
    { seat: 0, playerId: 'p-alice', name: 'Alice', startStack: 2000, endStack: 2070, cards: ['Ks', 'Kh'], discarded: [] },
    { seat: 1, playerId: 'p-bob', name: 'Bob', startStack: 2000, endStack: 1990, cards: null, discarded: [] },
    { seat: 2, playerId: 'p-carol', name: 'Carol', startStack: 2000, endStack: 1940, cards: [null, null], discarded: [] },
  ],
  actions: [
    { street: 'preflop', seat: 1, type: 'sb', amount: 10, to: 10, allIn: false, auto: false },
    { street: 'preflop', seat: 2, type: 'bb', amount: 20, to: 20, allIn: false, auto: false },
    { street: 'preflop', seat: 0, type: 'raise', amount: 60, to: 60, allIn: false, auto: false },
    { street: 'preflop', seat: 1, type: 'fold', amount: 0, to: 10, allIn: false, auto: false },
    { street: 'preflop', seat: 2, type: 'call', amount: 40, to: 60, allIn: false, auto: false },
    { street: 'flop', seat: 2, type: 'check', amount: 0, to: 0, allIn: false, auto: false },
    { street: 'flop', seat: 0, type: 'bet', amount: 80, to: 80, allIn: false, auto: false },
    { street: 'flop', seat: 2, type: 'fold', amount: 0, to: 0, allIn: false, auto: true },
  ],
  boards: [['Ah', '9d', '4c']],
  rabbit: ['Qs', '2h'],
  totalPot: 130,
  results: [{ potIndex: 0, board: 0, amount: 130, winners: [{ seat: 0, amount: 130 }], handDesc: null, winningCards: [] }],
};

/** Four-way all-in with antes, a main pot and two side pots. */
export const handSidePots: HandRecord = {
  n: 7,
  variant: 'holdem',
  startedAt: T0 + 26 * MIN,
  endedAt: T0 + 28 * MIN,
  level: 2,
  sb: 15,
  bb: 30,
  ante: 5,
  buttonSeat: 4,
  sbSeat: 0,
  bbSeat: 1,
  players: [
    { seat: 0, playerId: 'p-alice', name: 'Alice', startStack: 3000, endStack: 4600, cards: ['Ac', 'Ad'], discarded: [] },
    { seat: 1, playerId: 'p-bob', name: 'Bob', startStack: 800, endStack: 3200, cards: ['7h', '7s'], discarded: [] },
    { seat: 2, playerId: 'p-carol', name: 'Carol', startStack: 1500, endStack: 0, cards: ['Kc', 'Ks'], discarded: [] },
    { seat: 4, playerId: 'bot-1', name: 'Botty McBotface', startStack: 2500, endStack: 0, cards: ['Jd', 'Td'], discarded: [] },
  ],
  actions: [
    { street: 'preflop', seat: 0, type: 'ante', amount: 5, to: 0, allIn: false, auto: false },
    { street: 'preflop', seat: 1, type: 'ante', amount: 5, to: 0, allIn: false, auto: false },
    { street: 'preflop', seat: 2, type: 'ante', amount: 5, to: 0, allIn: false, auto: false },
    { street: 'preflop', seat: 4, type: 'ante', amount: 5, to: 0, allIn: false, auto: false },
    { street: 'preflop', seat: 0, type: 'sb', amount: 15, to: 15, allIn: false, auto: false },
    { street: 'preflop', seat: 1, type: 'bb', amount: 30, to: 30, allIn: false, auto: false },
    { street: 'preflop', seat: 2, type: 'raise', amount: 120, to: 120, allIn: false, auto: false },
    { street: 'preflop', seat: 4, type: 'call', amount: 120, to: 120, allIn: false, auto: false },
    { street: 'preflop', seat: 0, type: 'raise', amount: 485, to: 500, allIn: false, auto: false },
    { street: 'preflop', seat: 1, type: 'raise', amount: 765, to: 795, allIn: true, auto: false },
    { street: 'preflop', seat: 2, type: 'raise', amount: 1375, to: 1495, allIn: true, auto: false },
    { street: 'preflop', seat: 4, type: 'call', amount: 1375, to: 1495, allIn: false, auto: false },
    { street: 'preflop', seat: 0, type: 'call', amount: 995, to: 1495, allIn: false, auto: false },
    { street: 'flop', seat: 0, type: 'check', amount: 0, to: 0, allIn: false, auto: false },
    { street: 'flop', seat: 4, type: 'bet', amount: 600, to: 600, allIn: false, auto: false },
    { street: 'flop', seat: 0, type: 'call', amount: 600, to: 600, allIn: false, auto: false },
    { street: 'turn', seat: 0, type: 'check', amount: 0, to: 0, allIn: false, auto: false },
    { street: 'turn', seat: 4, type: 'bet', amount: 400, to: 400, allIn: true, auto: false },
    { street: 'turn', seat: 0, type: 'call', amount: 400, to: 400, allIn: false, auto: false },
    { street: 'showdown', seat: 0, type: 'show', amount: 0, to: 0, allIn: false, auto: false },
    { street: 'showdown', seat: 1, type: 'show', amount: 0, to: 0, allIn: false, auto: false },
    { street: 'showdown', seat: 2, type: 'show', amount: 0, to: 0, allIn: false, auto: false },
    { street: 'showdown', seat: 4, type: 'show', amount: 0, to: 0, allIn: false, auto: false },
  ],
  boards: [['7d', 'Qh', '2c', '9c', '3s']],
  rabbit: null,
  totalPot: 7300,
  results: [
    {
      potIndex: 0,
      board: 0,
      amount: 3200,
      winners: [{ seat: 1, amount: 3200 }],
      handDesc: 'Three of a Kind, Sevens',
      winningCards: ['7h', '7s', '7d', 'Qh', '9c'],
    },
    {
      potIndex: 1,
      board: 0,
      amount: 2100,
      winners: [{ seat: 0, amount: 2100 }],
      handDesc: 'Pair of Aces',
      winningCards: ['Ac', 'Ad', 'Qh', '9c', '7d'],
    },
    {
      potIndex: 2,
      board: 0,
      amount: 2000,
      winners: [{ seat: 0, amount: 2000 }],
      handDesc: 'Pair of Aces',
      winningCards: ['Ac', 'Ad', 'Qh', '9c', '7d'],
    },
  ],
};

/** All-in preflop, run twice, one board each. */
export const handRunTwice: HandRecord = {
  n: 8,
  variant: 'holdem',
  startedAt: T0 + 29 * MIN,
  endedAt: T0 + 30 * MIN,
  level: 2,
  sb: 15,
  bb: 30,
  ante: 0,
  buttonSeat: 0,
  sbSeat: 1,
  bbSeat: 4,
  players: [
    { seat: 0, playerId: 'p-alice', name: 'Alice', startStack: 2400, endStack: 2407, cards: ['As', 'Qd'], discarded: [] },
    { seat: 1, playerId: 'p-bob', name: 'Bob', startStack: 1500, endStack: 1485, cards: null, discarded: [] },
    { seat: 4, playerId: 'bot-1', name: 'Botty McBotface', startStack: 1200, endStack: 1208, cards: ['Jc', 'Jd'], discarded: [] },
  ],
  actions: [
    { street: 'preflop', seat: 1, type: 'sb', amount: 15, to: 15, allIn: false, auto: false },
    { street: 'preflop', seat: 4, type: 'bb', amount: 30, to: 30, allIn: false, auto: false },
    { street: 'preflop', seat: 0, type: 'raise', amount: 90, to: 90, allIn: false, auto: false },
    { street: 'preflop', seat: 1, type: 'fold', amount: 0, to: 15, allIn: false, auto: false },
    { street: 'preflop', seat: 4, type: 'raise', amount: 1170, to: 1200, allIn: true, auto: false },
    { street: 'preflop', seat: 0, type: 'call', amount: 1110, to: 1200, allIn: false, auto: false },
    { street: 'showdown', seat: 4, type: 'show', amount: 0, to: 0, allIn: false, auto: false },
    { street: 'showdown', seat: 0, type: 'show', amount: 0, to: 0, allIn: false, auto: false },
  ],
  boards: [
    ['Jh', '8s', '3d', 'Kc', '2s'],
    ['9h', '9c', '4s', 'Ah', '6d'],
  ],
  rabbit: null,
  totalPot: 2415,
  results: [
    {
      potIndex: 0,
      board: 0,
      amount: 1208,
      winners: [{ seat: 4, amount: 1208 }],
      handDesc: 'Three of a Kind, Jacks',
      winningCards: ['Jc', 'Jd', 'Jh', 'Kc', '8s'],
    },
    {
      potIndex: 0,
      board: 1,
      amount: 1207,
      winners: [{ seat: 0, amount: 1207 }],
      handDesc: 'Two Pair, Aces and Nines',
      winningCards: ['As', 'Ah', '9h', '9c', 'Qd'],
    },
  ],
};

/** Irish Poker, seen by Alice: everyone throws two cards away after the flop; Alice's own discards are known. */
export const handIrish: HandRecord = {
  n: 9,
  variant: 'irish',
  startedAt: T0 + 31 * MIN,
  endedAt: T0 + 33 * MIN,
  level: 2,
  sb: 15,
  bb: 30,
  ante: 0,
  buttonSeat: 0,
  sbSeat: 1,
  bbSeat: 4,
  players: [
    { seat: 0, playerId: 'p-alice', name: 'Alice', startStack: 2400, endStack: 4440, cards: ['Ah', 'Kh'], discarded: ['7c', '2d'] },
    { seat: 1, playerId: 'p-bob', name: 'Bob', startStack: 1500, endStack: 0, cards: ['Qs', 'Qd'], discarded: [] },
    { seat: 4, playerId: 'bot-1', name: 'Botty McBotface', startStack: 1200, endStack: 660, cards: null, discarded: [] },
  ],
  actions: [
    { street: 'preflop', seat: 1, type: 'sb', amount: 15, to: 15, allIn: false, auto: false },
    { street: 'preflop', seat: 4, type: 'bb', amount: 30, to: 30, allIn: false, auto: false },
    { street: 'preflop', seat: 0, type: 'raise', amount: 90, to: 90, allIn: false, auto: false },
    { street: 'preflop', seat: 1, type: 'call', amount: 75, to: 90, allIn: false, auto: false },
    { street: 'preflop', seat: 4, type: 'call', amount: 60, to: 90, allIn: false, auto: false },
    { street: 'flop', seat: 1, type: 'check', amount: 0, to: 0, allIn: false, auto: false },
    { street: 'flop', seat: 4, type: 'check', amount: 0, to: 0, allIn: false, auto: false },
    { street: 'flop', seat: 0, type: 'bet', amount: 150, to: 150, allIn: false, auto: false },
    { street: 'flop', seat: 1, type: 'call', amount: 150, to: 150, allIn: false, auto: false },
    { street: 'flop', seat: 4, type: 'call', amount: 150, to: 150, allIn: false, auto: false },
    { street: 'flop', seat: 1, type: 'discard', amount: 0, to: 150, allIn: false, auto: false },
    { street: 'flop', seat: 4, type: 'discard', amount: 0, to: 150, allIn: false, auto: false },
    { street: 'flop', seat: 0, type: 'discard', amount: 0, to: 150, allIn: false, auto: false },
    { street: 'turn', seat: 1, type: 'check', amount: 0, to: 0, allIn: false, auto: false },
    { street: 'turn', seat: 4, type: 'bet', amount: 300, to: 300, allIn: false, auto: false },
    { street: 'turn', seat: 0, type: 'raise', amount: 900, to: 900, allIn: false, auto: false },
    { street: 'turn', seat: 1, type: 'call', amount: 900, to: 900, allIn: false, auto: false },
    { street: 'turn', seat: 4, type: 'fold', amount: 0, to: 300, allIn: false, auto: false },
    { street: 'river', seat: 1, type: 'check', amount: 0, to: 0, allIn: false, auto: false },
    { street: 'river', seat: 0, type: 'bet', amount: 1260, to: 1260, allIn: true, auto: false },
    { street: 'river', seat: 1, type: 'call', amount: 360, to: 360, allIn: true, auto: false },
    { street: 'showdown', seat: 1, type: 'show', amount: 0, to: 0, allIn: true, auto: false },
    { street: 'showdown', seat: 0, type: 'show', amount: 0, to: 0, allIn: false, auto: false },
  ],
  boards: [['Kd', '8h', '3c', '5s', 'Kc']],
  rabbit: null,
  totalPot: 3540,
  results: [
    {
      potIndex: 0,
      board: 0,
      amount: 3540,
      winners: [{ seat: 0, amount: 3540 }],
      handDesc: 'Three of a Kind, Kings',
      winningCards: ['Kh', 'Kd', 'Kc', 'Ah', '8h'],
    },
  ],
};

/** Double Board: one pot, each board wins half. */
export const handDoubleBoard: HandRecord = {
  n: 10,
  variant: 'doubleBoard',
  startedAt: T0 + 34 * MIN,
  endedAt: T0 + 35 * MIN,
  level: 2,
  sb: 15,
  bb: 30,
  ante: 0,
  buttonSeat: 0,
  sbSeat: 0,
  bbSeat: 2,
  players: [
    { seat: 0, playerId: 'p-alice', name: 'Alice', startStack: 2000, endStack: 2000, cards: ['Jh', 'Tc'], discarded: [] },
    { seat: 2, playerId: 'p-carol', name: 'Carol', startStack: 2000, endStack: 2000, cards: ['As', '3s'], discarded: [] },
  ],
  actions: [
    { street: 'preflop', seat: 0, type: 'sb', amount: 15, to: 15, allIn: false, auto: false },
    { street: 'preflop', seat: 2, type: 'bb', amount: 30, to: 30, allIn: false, auto: false },
    { street: 'preflop', seat: 0, type: 'call', amount: 15, to: 30, allIn: false, auto: false },
    { street: 'preflop', seat: 2, type: 'check', amount: 0, to: 30, allIn: false, auto: false },
    { street: 'flop', seat: 2, type: 'check', amount: 0, to: 0, allIn: false, auto: false },
    { street: 'flop', seat: 0, type: 'bet', amount: 40, to: 40, allIn: false, auto: false },
    { street: 'flop', seat: 2, type: 'call', amount: 40, to: 40, allIn: false, auto: false },
    { street: 'turn', seat: 2, type: 'check', amount: 0, to: 0, allIn: false, auto: false },
    { street: 'turn', seat: 0, type: 'check', amount: 0, to: 0, allIn: false, auto: false },
    { street: 'river', seat: 2, type: 'bet', amount: 100, to: 100, allIn: false, auto: false },
    { street: 'river', seat: 0, type: 'call', amount: 100, to: 100, allIn: false, auto: false },
    { street: 'showdown', seat: 2, type: 'show', amount: 0, to: 0, allIn: false, auto: false },
    { street: 'showdown', seat: 0, type: 'show', amount: 0, to: 0, allIn: false, auto: false },
  ],
  boards: [
    ['Js', '9d', '2h', '6c', 'Qh'],
    ['Ac', 'Td', '4s', '4d', '8c'],
  ],
  rabbit: null,
  totalPot: 340,
  results: [
    { potIndex: 0, board: 0, amount: 170, winners: [{ seat: 0, amount: 170 }], handDesc: 'Pair of Jacks', winningCards: ['Jh', 'Js', 'Qh', 'Tc', '9d'] },
    {
      potIndex: 0,
      board: 1,
      amount: 170,
      winners: [{ seat: 2, amount: 170 }],
      handDesc: 'Two Pair, Aces and Fours',
      winningCards: ['As', 'Ac', '4s', '4d', 'Td'],
    },
  ],
};

/** Red River: the river is red, so one more card comes, with one more round of betting. */
export const handRedRiver: HandRecord = {
  n: 11,
  variant: 'redRiver',
  startedAt: T0 + 36 * MIN,
  endedAt: T0 + 38 * MIN,
  level: 2,
  sb: 15,
  bb: 30,
  ante: 0,
  buttonSeat: 1,
  sbSeat: 1,
  bbSeat: 0,
  players: [
    { seat: 0, playerId: 'p-alice', name: 'Alice', startStack: 2000, endStack: 2070, cards: ['Ks', 'Qc'], discarded: [] },
    { seat: 1, playerId: 'p-bob', name: 'Bob', startStack: 2000, endStack: 1930, cards: null, discarded: [] },
  ],
  actions: [
    { street: 'preflop', seat: 1, type: 'sb', amount: 15, to: 15, allIn: false, auto: false },
    { street: 'preflop', seat: 0, type: 'bb', amount: 30, to: 30, allIn: false, auto: false },
    { street: 'preflop', seat: 1, type: 'call', amount: 15, to: 30, allIn: false, auto: false },
    { street: 'preflop', seat: 0, type: 'check', amount: 0, to: 30, allIn: false, auto: false },
    { street: 'flop', seat: 0, type: 'check', amount: 0, to: 0, allIn: false, auto: false },
    { street: 'flop', seat: 1, type: 'check', amount: 0, to: 0, allIn: false, auto: false },
    { street: 'turn', seat: 0, type: 'check', amount: 0, to: 0, allIn: false, auto: false },
    { street: 'turn', seat: 1, type: 'check', amount: 0, to: 0, allIn: false, auto: false },
    { street: 'river', seat: 0, type: 'bet', amount: 40, to: 40, allIn: false, auto: false },
    { street: 'river', seat: 1, type: 'call', amount: 40, to: 40, allIn: false, auto: false },
    { street: 'red1', seat: 0, type: 'bet', amount: 100, to: 100, allIn: false, auto: false },
    { street: 'red1', seat: 1, type: 'fold', amount: 0, to: 0, allIn: false, auto: false },
  ],
  boards: [['9h', '4d', 'Tc', 'Kd', '3h', '7s']],
  rabbit: null,
  totalPot: 140,
  results: [{ potIndex: 0, board: 0, amount: 140, winners: [{ seat: 0, amount: 140 }], handDesc: null, winningCards: [] }],
};

/** Hollywood Hold'em: Alice and Carol trade their cards in for 1 big blind each. */
export const handHollywood: HandRecord = {
  n: 12,
  variant: 'hollywood',
  startedAt: T0 + 39 * MIN,
  endedAt: T0 + 40 * MIN,
  level: 2,
  sb: 15,
  bb: 30,
  ante: 0,
  buttonSeat: 0,
  sbSeat: 1,
  bbSeat: 2,
  players: [
    { seat: 0, playerId: 'p-alice', name: 'Alice', startStack: 2000, endStack: 2135, cards: ['8d', '8s'], discarded: ['7h', '2c'] },
    { seat: 1, playerId: 'p-bob', name: 'Bob', startStack: 2000, endStack: 1985, cards: null, discarded: [] },
    { seat: 2, playerId: 'p-carol', name: 'Carol', startStack: 2000, endStack: 1880, cards: [null, null], discarded: [] },
  ],
  actions: [
    { street: 'preflop', seat: 1, type: 'sb', amount: 15, to: 15, allIn: false, auto: false },
    { street: 'preflop', seat: 2, type: 'bb', amount: 30, to: 30, allIn: false, auto: false },
    { street: 'preflop', seat: 0, type: 'redraw', amount: 30, to: 0, allIn: false, auto: false },
    { street: 'preflop', seat: 2, type: 'redraw', amount: 30, to: 30, allIn: false, auto: false },
    { street: 'preflop', seat: 0, type: 'raise', amount: 90, to: 90, allIn: false, auto: false },
    { street: 'preflop', seat: 1, type: 'fold', amount: 0, to: 15, allIn: false, auto: false },
    { street: 'preflop', seat: 2, type: 'call', amount: 60, to: 90, allIn: false, auto: false },
    { street: 'flop', seat: 2, type: 'check', amount: 0, to: 0, allIn: false, auto: false },
    { street: 'flop', seat: 0, type: 'bet', amount: 120, to: 120, allIn: false, auto: false },
    { street: 'flop', seat: 2, type: 'fold', amount: 0, to: 0, allIn: false, auto: false },
  ],
  boards: [['8c', 'Jd', '3s']],
  rabbit: null,
  totalPot: 255,
  results: [{ potIndex: 0, board: 0, amount: 255, winners: [{ seat: 0, amount: 255 }], handDesc: null, winningCards: [] }],
};

export const fixtureHandRecords: Record<number, HandRecord> = {
  3: handSimple,
  7: handSidePots,
  8: handRunTwice,
  9: handIrish,
  10: handDoubleBoard,
  11: handRedRiver,
  12: handHollywood,
};

export const fixtureHands: HandSummary[] = [
  {
    n: 13,
    variant: 'bigO',
    endedAt: T0 + 41 * MIN,
    totalPot: 960,
    board: ['Ts', '9s', '2d', 'Jc', '4h'],
    winners: [{ playerId: 'p-bob', name: 'Bob', amount: 960 }],
    yourCards: ['Ks', 'Qs', '8h', '8c', '3d'],
    yourNet: -480,
  },
  {
    n: 12,
    variant: 'hollywood',
    endedAt: handHollywood.endedAt,
    totalPot: 255,
    board: ['8c', 'Jd', '3s'],
    winners: [{ playerId: 'p-alice', name: 'Alice', amount: 255 }],
    yourCards: ['8d', '8s'],
    yourNet: 135,
  },
  {
    n: 11,
    variant: 'redRiver',
    endedAt: handRedRiver.endedAt,
    totalPot: 140,
    board: ['9h', '4d', 'Tc', 'Kd', '3h', '7s'],
    winners: [{ playerId: 'p-alice', name: 'Alice', amount: 140 }],
    yourCards: ['Ks', 'Qc'],
    yourNet: 70,
  },
  {
    n: 10,
    variant: 'doubleBoard',
    endedAt: handDoubleBoard.endedAt,
    totalPot: 340,
    board: ['Js', '9d', '2h', '6c', 'Qh'],
    winners: [
      { playerId: 'p-alice', name: 'Alice', amount: 170 },
      { playerId: 'p-carol', name: 'Carol', amount: 170 },
    ],
    yourCards: ['Jh', 'Tc'],
    yourNet: 0,
  },
  {
    n: 9,
    variant: 'irish',
    endedAt: handIrish.endedAt,
    totalPot: 3540,
    board: ['Kd', '8h', '3c', '5s', 'Kc'],
    winners: [{ playerId: 'p-alice', name: 'Alice', amount: 3540 }],
    yourCards: ['Ah', 'Kh'],
    yourNet: 2040,
  },
  {
    n: 8,
    variant: 'holdem',
    endedAt: handRunTwice.endedAt,
    totalPot: 2415,
    board: ['Jh', '8s', '3d', 'Kc', '2s'],
    winners: [
      { playerId: 'bot-1', name: 'Botty McBotface', amount: 1208 },
      { playerId: 'p-alice', name: 'Alice', amount: 1207 },
    ],
    yourCards: ['As', 'Qd'],
    yourNet: 7,
  },
  {
    n: 7,
    variant: 'holdem',
    endedAt: handSidePots.endedAt,
    totalPot: 7300,
    board: ['7d', 'Qh', '2c', '9c', '3s'],
    winners: [
      { playerId: 'p-alice', name: 'Alice', amount: 4100 },
      { playerId: 'p-bob', name: 'Bob', amount: 3200 },
    ],
    yourCards: ['Ac', 'Ad'],
    yourNet: 1600,
  },
  {
    n: 6,
    variant: 'holdem',
    endedAt: T0 + 22 * MIN,
    totalPot: 60,
    board: [],
    winners: [{ playerId: 'p-carol', name: 'Carol', amount: 60 }],
    yourCards: null,
    yourNet: null,
  },
  {
    n: 5,
    variant: 'holdem',
    endedAt: T0 + 18 * MIN,
    totalPot: 1640,
    board: ['Tc', 'Th', '5s', 'Jd'],
    winners: [{ playerId: 'p-frank', name: 'Franklin Montgomery', amount: 1640 }],
    yourCards: ['9s', '8s'],
    yourNet: -420,
  },
  {
    n: 4,
    variant: 'holdem',
    endedAt: T0 + 13 * MIN,
    totalPot: 300,
    board: ['2d', '6h', 'Ks'],
    winners: [{ playerId: 'bot-1', name: 'Botty McBotface', amount: 300 }],
    yourCards: ['Qc', 'Jc'],
    yourNet: -60,
  },
  {
    n: 3,
    variant: 'holdem',
    endedAt: handSimple.endedAt,
    totalPot: 130,
    board: ['Ah', '9d', '4c'],
    winners: [{ playerId: 'p-alice', name: 'Alice', amount: 130 }],
    yourCards: ['Ks', 'Kh'],
    yourNet: 70,
  },
];
