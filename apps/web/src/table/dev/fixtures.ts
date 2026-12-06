/**
 * Hand-written RoomView fixtures for the /dev/table gallery. Each is a
 * function so deadlines are fresh (relative to now) every time one is loaded.
 */
import type { PlayerView, RoomView, VariantId } from '@pwf/shared';
import { VARIANTS } from '@pwf/shared';
import { blinds, bot, cards, down, hand, hole, inSec, ME, player, room, seatView, you } from './build';

export interface Fixture {
  id: string;
  label: string;
  group: string;
  build: () => RoomView;
}

const riley = (seat: number | null, stack = 2140, extra = {}) => player(ME, 'Riley', seat, stack, extra);

// ───────── Lobby ─────────

const lobbyHost: Fixture = {
  id: 'lobby-host',
  label: 'Lobby (host)',
  group: 'Lobby',
  build: () =>
    room({
      phase: 'lobby',
      players: [riley(0, 2000), player('maya', 'Maya', 3, 2000), player('jo', 'Jo', 6, 2000), player('kim', 'Kim', null, 0)],
      you: you({ isHost: true, seat: 0 }),
    }),
};

const lobbyHostAlone: Fixture = {
  id: 'lobby-host-alone',
  label: 'Lobby (host, alone)',
  group: 'Lobby',
  build: () =>
    room({
      phase: 'lobby',
      players: [riley(0, 2000)],
      you: you({ isHost: true, seat: 0 }),
    }),
};

const lobbyGuest: Fixture = {
  id: 'lobby-guest',
  label: 'Lobby (guest)',
  group: 'Lobby',
  build: () =>
    room({
      phase: 'lobby',
      hostId: 'maya',
      players: [player('maya', 'Maya', 0, 2000), riley(4, 2000), player('jo', 'Jo', 6, 2000)],
      you: you({ seat: 4 }),
    }),
};

const seatRequests: Fixture = {
  id: 'seat-requests',
  label: 'Seat requests (host)',
  group: 'Lobby',
  build: () =>
    room({
      phase: 'lobby',
      settings: { seatApproval: true },
      players: [
        riley(0, 2000),
        player('maya', 'Maya', 3, 2000),
        player('kim', 'Kim', null, 0),
        player('zed', 'Zed Alexander-Pope', null, 0),
        player('lou', 'Lou', null, 0),
      ],
      seatRequests: [
        { playerId: 'kim', name: 'Kim', seat: 2 },
        { playerId: 'lou', name: 'Lou', seat: 2 },
        { playerId: 'zed', name: 'Zed Alexander-Pope', seat: 6 },
      ],
      you: you({ isHost: true, seat: 0 }),
    }),
};

const seatRequestGuest: Fixture = {
  id: 'seat-request-guest',
  label: 'Seat request pending (guest)',
  group: 'Lobby',
  build: () =>
    room({
      phase: 'lobby',
      hostId: 'maya',
      settings: { seatApproval: true },
      players: [player('maya', 'Maya', 0, 2000), player('jo', 'Jo', 3, 2000), riley(null, 0)],
      seatRequests: [{ playerId: ME, name: 'Riley', seat: 5 }],
      you: you({ seatRequested: true }),
    }),
};

// ───────── Betting ─────────

const sixMax = (stacks: number[] = [1490, 1980, 1940, 2140, 2000, 2000]) => [
  player('maya', 'Maya', 0, stacks[0]!),
  player('jo', 'Jo', 1, stacks[1]!),
  player('priya', 'Priya', 2, stacks[2]!),
  riley(3, stacks[3]!),
  bot('b1', 'Botvinnik', 4, stacks[4]!, 'hard'),
  player('alex', 'Alex', 5, stacks[5]!),
];

const preflopFacingRaise: Fixture = {
  id: 'preflop-raise',
  label: 'Preflop: your turn, facing a raise',
  group: 'Your turn',
  build: () =>
    room({
      settings: { maxSeats: 6, blindSchedule: { mode: 'minutes', interval: 15, multiplier: 1.5, levels: [] } },
      blinds: blinds({ level: 2, sb: 10, bb: 20, next: { sb: 15, bb: 30, ante: 0 }, remaining: { unit: 'ms', value: 252_000 }, levelEndsAt: inSec(252) }),
      players: sixMax(),
      you: you({
        seat: 3,
        legal: { canCheck: false, callAmount: 60, canRaise: true, minRaiseTo: 100, maxRaiseTo: 2140, maxIsAllIn: true },
      }),
      hand: hand({
        n: 12,
        street: 'preflop',
        buttonSeat: 5,
        sbSeat: 0,
        bbSeat: 1,
        seats: [
          seatView(0, 'maya', { bet: 10, committed: 10, lastAction: { type: 'sb', amount: 10, allIn: false } }),
          seatView(1, 'jo', { bet: 20, committed: 20, lastAction: { type: 'bb', amount: 20, allIn: false } }),
          seatView(2, 'priya', { bet: 60, committed: 60, lastAction: { type: 'raise', amount: 60, allIn: false } }),
          seatView(3, ME, { cards: hole('Ah Kh'), handDesc: 'High Card, Ace' }),
          seatView(4, 'b1'),
          seatView(5, 'alex'),
        ],
        totalPot: 90,
        toAct: 3,
        seq: 5,
        actionDeadline: inSec(22),
        actionTotalMs: 30_000,
        currentBet: 60,
        minRaiseTo: 100,
      }),
    }),
};

const yourTurnCheck: Fixture = {
  id: 'turn-check',
  label: 'Flop: your turn, check available',
  group: 'Your turn',
  build: () =>
    room({
      settings: { maxSeats: 6, blindSchedule: { mode: 'hands', interval: 10, multiplier: 1.5, levels: [] } },
      blinds: blinds({ level: 3, sb: 10, bb: 20, next: { sb: 15, bb: 30, ante: 0 }, remaining: { unit: 'hands', value: 3 } }),
      players: sixMax([1450, 1960, 1940, 2100, 2000, 2000]),
      you: you({
        seat: 3,
        legal: { canCheck: true, callAmount: 0, canRaise: true, minRaiseTo: 20, maxRaiseTo: 2100, maxIsAllIn: true },
      }),
      hand: hand({
        n: 13,
        street: 'flop',
        boards: [cards('Qs 7h 2d')],
        buttonSeat: 2,
        sbSeat: 3,
        bbSeat: 4,
        seats: [
          seatView(0, 'maya', { committed: 40, folded: true, cards: null, lastAction: null }),
          seatView(1, 'jo', { committed: 40, lastAction: null }),
          seatView(2, 'priya', { committed: 40, folded: true, cards: null }),
          seatView(3, ME, { committed: 40, cards: hole('Qh Jh'), handDesc: 'Pair of Queens' }),
          seatView(4, 'b1', { committed: 40, lastAction: { type: 'check', amount: 0, allIn: false } }),
          seatView(5, 'alex', { committed: 0, folded: true, cards: null }),
        ],
        pots: [{ amount: 160, eligible: [1, 3, 4] }],
        totalPot: 160,
        toAct: 3,
        seq: 14,
        actionDeadline: inSec(27),
        actionTotalMs: 30_000,
        currentBet: 0,
        minRaiseTo: 20,
      }),
    }),
};

const preActions: Fixture = {
  id: 'pre-actions',
  label: 'Turn: not your turn (pre-actions)',
  group: 'In the hand',
  build: () =>
    room({
      settings: { maxSeats: 6 },
      players: sixMax([1450, 1840, 1940, 2100, 2000, 2000]),
      you: you({ seat: 3 }),
      hand: hand({
        n: 14,
        street: 'turn',
        boards: [cards('9c 8c 3s Kd')],
        buttonSeat: 2,
        sbSeat: 3,
        bbSeat: 4,
        seats: [
          seatView(0, 'maya', { committed: 100 }),
          seatView(1, 'jo', { bet: 120, committed: 220, lastAction: { type: 'bet', amount: 120, allIn: false } }),
          seatView(2, 'priya', { folded: true, cards: null }),
          seatView(3, ME, { committed: 100, cards: hole('Tc Jc'), handDesc: 'High Card, King' }),
          seatView(4, 'b1', { folded: true, cards: null, lastAction: { type: 'fold', amount: 0, allIn: false } }),
          seatView(5, 'alex', { folded: true, cards: null }),
        ],
        pots: [{ amount: 340, eligible: [0, 1, 3] }],
        totalPot: 460,
        toAct: 0,
        seq: 21,
        actionDeadline: inSec(18),
        actionTotalMs: 30_000,
        currentBet: 120,
        minRaiseTo: 240,
      }),
    }),
};

const opponentTimer: Fixture = {
  id: 'opponent-timer',
  label: "Opponent's turn, timer nearly out",
  group: 'In the hand',
  build: () =>
    room({
      settings: { maxSeats: 6 },
      players: sixMax([1450, 1840, 1940, 2100, 2000, 2000]),
      you: you({ seat: 3 }),
      hand: hand({
        n: 15,
        street: 'river',
        boards: [cards('9c 8c 3s Kd 2h')],
        buttonSeat: 3,
        sbSeat: 4,
        bbSeat: 5,
        seats: [
          seatView(0, 'maya', { bet: 300, committed: 500, lastAction: { type: 'bet', amount: 300, allIn: false } }),
          seatView(1, 'jo', { committed: 200 }),
          seatView(3, ME, { committed: 200, folded: true, cards: null, lastAction: { type: 'fold', amount: 0, allIn: false } }),
          seatView(4, 'b1', { committed: 200, folded: true, cards: null }),
        ],
        pots: [{ amount: 800, eligible: [0, 1] }],
        totalPot: 1100,
        toAct: 1,
        seq: 31,
        actionDeadline: inSec(3.5),
        actionTotalMs: 30_000,
        currentBet: 300,
        minRaiseTo: 600,
      }),
    }),
};

const sidePots: Fixture = {
  id: 'side-pots',
  label: 'Flop with bets and side pots',
  group: 'In the hand',
  build: () =>
    room({
      settings: { maxSeats: 6 },
      players: sixMax([980, 0, 1340, 1760, 0, 2400]),
      you: you({ seat: 3 }),
      hand: hand({
        n: 16,
        street: 'flop',
        boards: [cards('Ad Th 6s')],
        buttonSeat: 0,
        sbSeat: 1,
        bbSeat: 2,
        seats: [
          seatView(0, 'maya', { bet: 200, committed: 520, lastAction: { type: 'bet', amount: 200, allIn: false } }),
          seatView(1, 'jo', { committed: 150, allIn: true, lastAction: null }),
          seatView(2, 'priya', { bet: 600, committed: 920, lastAction: { type: 'raise', amount: 600, allIn: false } }),
          seatView(3, ME, { committed: 320, cards: hole('As Qs'), handDesc: 'Pair of Aces' }),
          seatView(4, 'b1', { committed: 320, allIn: true }),
          seatView(5, 'alex', { committed: 320 }),
        ],
        pots: [
          { amount: 900, eligible: [0, 1, 2, 3, 4] },
          { amount: 680, eligible: [0, 2, 3, 4] },
          { amount: 0, eligible: [0, 2, 3] },
        ].filter((p) => p.amount > 0),
        totalPot: 900 + 680 + 800,
        toAct: 5,
        seq: 40,
        actionDeadline: null,
        actionTotalMs: null,
        currentBet: 600,
        minRaiseTo: 1000,
      }),
    }),
};

const allInRunout: Fixture = {
  id: 'allin-runout',
  label: 'All-in runout with equities',
  group: 'All-in',
  build: () =>
    room({
      settings: { maxSeats: 6 },
      players: sixMax([1200, 0, 1940, 0, 2000, 0]),
      you: you({ seat: 3 }),
      hand: hand({
        n: 17,
        stage: 'runout',
        street: 'turn',
        boards: [cards('Jh Td 4c 9s')],
        buttonSeat: 5,
        sbSeat: 0,
        bbSeat: 1,
        seats: [
          seatView(0, 'maya', { committed: 20, folded: true, cards: null }),
          seatView(1, 'jo', { committed: 1960, allIn: true, cards: hole('8s 8d'), handDesc: 'Pair of Eights', equity: 0.16, lastAction: { type: 'call', amount: 1940, allIn: true } }),
          seatView(3, ME, { committed: 1960, allIn: true, cards: hole('Ah Jd'), handDesc: 'Pair of Jacks', equity: 0.05, lastAction: { type: 'raise', amount: 1960, allIn: true } }),
          seatView(5, 'alex', { committed: 1960, allIn: true, cards: hole('Qc Kc'), handDesc: 'Straight, King high', equity: 0.79, lastAction: { type: 'call', amount: 1960, allIn: true } }),
        ],
        pots: [{ amount: 5900, eligible: [1, 3, 5] }],
        totalPot: 5900,
        seq: 50,
        currentBet: 0,
      }),
    }),
};

const ritVote: Fixture = {
  id: 'rit-vote',
  label: 'Run it twice vote',
  group: 'All-in',
  build: () =>
    room({
      settings: { maxSeats: 6, runItTwice: 'ask' },
      players: sixMax([1200, 0, 1940, 0, 2000, 2000]),
      you: you({ seat: 3, mustVoteRit: true }),
      hand: hand({
        n: 18,
        stage: 'ritVote',
        street: 'flop',
        boards: [cards('Ks 8h 3c')],
        buttonSeat: 3,
        sbSeat: 4,
        bbSeat: 5,
        seats: [
          seatView(1, 'jo', { committed: 2000, allIn: true, cards: hole('Kd Kh'), handDesc: 'Three of a Kind, Kings', equity: 0.91 }),
          seatView(3, ME, { committed: 2000, allIn: true, cards: hole('Ah Ad'), handDesc: 'Pair of Aces', equity: 0.09 }),
          seatView(4, 'b1', { committed: 10, folded: true, cards: null }),
          seatView(5, 'alex', { committed: 20, folded: true, cards: null }),
        ],
        pots: [{ amount: 4030, eligible: [1, 3] }],
        totalPot: 4030,
        seq: 60,
        ritVote: { votes: [{ seat: 1, agree: true }, { seat: 3, agree: null }], deadline: inSec(12) },
      }),
    }),
};

const twoBoards: Fixture = {
  id: 'two-boards',
  label: 'Ran twice, both boards complete',
  group: 'All-in',
  build: () =>
    room({
      settings: { maxSeats: 6, runItTwice: 'ask' },
      players: sixMax([1200, 2015, 1940, 2015, 1990, 1980]),
      you: you({ seat: 3 }),
      nextHandAt: inSec(5),
      hand: hand({
        n: 19,
        stage: 'complete',
        street: 'river',
        boards: [cards('Ks 8h 3c 2d 9s'), cards('Ks 8h 3c Ac 8d')],
        buttonSeat: 3,
        sbSeat: 4,
        bbSeat: 5,
        seats: [
          seatView(1, 'jo', { committed: 2000, allIn: true, cards: hole('Kd Kh'), handDesc: 'Three of a Kind, Kings', won: 2015 }),
          seatView(3, ME, { committed: 2000, allIn: true, cards: hole('Ah Ad'), handDesc: 'Full House, Aces full of Eights', won: 2015 }),
          seatView(4, 'b1', { committed: 10, folded: true, cards: null }),
          seatView(5, 'alex', { committed: 20, folded: true, cards: null }),
        ],
        pots: [{ amount: 4030, eligible: [1, 3] }],
        totalPot: 4030,
        seq: 70,
        results: [
          { potIndex: 0, board: 0, amount: 2015, winners: [{ seat: 1, amount: 2015 }], handDesc: 'Three of a Kind, Kings', winningCards: cards('Kd Kh Ks 9s 8h') },
          { potIndex: 0, board: 1, amount: 2015, winners: [{ seat: 3, amount: 2015 }], handDesc: 'Full House, Aces full of Eights', winningCards: cards('Ah Ad Ac 8h 8d') },
        ],
      }),
    }),
};

const splitPot: Fixture = {
  id: 'split-pot',
  label: 'Showdown with a split pot',
  group: 'Results',
  build: () =>
    room({
      settings: { maxSeats: 6, autoMuck: false },
      players: sixMax([1450, 2900, 1940, 3000, 2000, 2000]),
      you: you({ seat: 3 }),
      nextHandAt: inSec(4),
      hand: hand({
        n: 20,
        stage: 'complete',
        street: 'river',
        boards: [cards('Ah Kd Qs Jc 4h')],
        buttonSeat: 0,
        sbSeat: 1,
        bbSeat: 2,
        seats: [
          seatView(0, 'maya', { committed: 600, cards: hole('Ac Kc'), handDesc: 'Two Pair, Aces and Kings' }),
          seatView(1, 'jo', { committed: 600, cards: hole('Ts 9s'), handDesc: 'Straight, Ace high', won: 900 }),
          seatView(2, 'priya', { committed: 20, folded: true, cards: null }),
          seatView(3, ME, { committed: 600, cards: hole('Th 3c'), handDesc: 'Straight, Ace high', won: 900 }),
        ],
        pots: [{ amount: 1820, eligible: [0, 1, 3] }],
        totalPot: 1820,
        seq: 80,
        results: [
          {
            potIndex: 0,
            board: 0,
            amount: 1820,
            winners: [
              { seat: 1, amount: 910 },
              { seat: 3, amount: 910 },
            ],
            handDesc: 'Straight, Ace high',
            winningCards: cards('Ah Kd Qs Jc Th Ts'),
          },
        ],
      }),
    }),
};

const showdownSidePots: Fixture = {
  id: 'showdown-side-pots',
  label: 'Showdown, main and side pot to different winners',
  group: 'Results',
  build: () =>
    room({
      settings: { maxSeats: 9 },
      players: [
        player('maya', 'Maya', 0, 2400),
        player('jo', 'Jo', 2, 3100),
        riley(4, 2600),
        player('priya', 'Priya', 6, 1200),
        bot('b1', 'Botvinnik', 8, 800),
      ],
      you: you({ seat: 4 }),
      nextHandAt: inSec(4),
      hand: hand({
        n: 21,
        stage: 'complete',
        street: 'river',
        boards: [cards('7d 7s 2c Jh 5d')],
        buttonSeat: 8,
        sbSeat: 0,
        bbSeat: 2,
        seats: [
          seatView(0, 'maya', { committed: 600, allIn: true, cards: hole('Jd Js'), handDesc: 'Full House, Jacks full of Sevens', won: 2400 }),
          seatView(2, 'jo', { committed: 1500, cards: hole('Ac 7c'), handDesc: 'Three of a Kind, Sevens', won: 1800 }),
          seatView(4, ME, { committed: 1500, cards: hole('Kh Kd'), handDesc: 'Two Pair, Kings and Sevens' }),
        ],
        pots: [
          { amount: 1800, eligible: [0, 2, 4] },
          { amount: 1800, eligible: [2, 4] },
        ],
        totalPot: 3600,
        seq: 88,
        results: [
          { potIndex: 0, board: 0, amount: 1800, winners: [{ seat: 0, amount: 1800 }], handDesc: 'Full House, Jacks full of Sevens', winningCards: cards('Jd Js Jh 7d 7s') },
          { potIndex: 1, board: 0, amount: 1800, winners: [{ seat: 2, amount: 1800 }], handDesc: 'Three of a Kind, Sevens', winningCards: cards('7c 7d 7s Ac Jh') },
        ],
      }),
    }),
};

const wonNoShowdown = (rabbit: boolean): Fixture => ({
  id: rabbit ? 'rabbit-shown' : 'won-no-showdown',
  label: rabbit ? 'Rabbit hunt shown' : 'Won without showdown (show / rabbit)',
  group: 'Results',
  build: () =>
    room({
      settings: { maxSeats: 6, rabbitHunt: true },
      players: sixMax([1450, 1900, 1940, 2440, 2000, 2000]),
      you: you({ seat: 3, canShow: !rabbit, canRabbit: !rabbit }),
      nextHandAt: inSec(6),
      hand: hand({
        n: 22,
        stage: 'complete',
        street: 'flop',
        boards: [cards('Qs 7h 2d')],
        buttonSeat: 2,
        sbSeat: 3,
        bbSeat: 4,
        seats: [
          seatView(0, 'maya', { committed: 60, folded: true, cards: null, lastAction: { type: 'fold', amount: 0, allIn: false } }),
          seatView(1, 'jo', { committed: 60, folded: true, cards: null }),
          seatView(3, ME, { committed: 160, cards: hole('9s 9d'), handDesc: 'Pair of Nines', won: 340, lastAction: { type: 'bet', amount: 100, allIn: false } }),
          seatView(4, 'b1', { committed: 60, folded: true, cards: null }),
        ],
        pots: [{ amount: 340, eligible: [3] }],
        totalPot: 340,
        seq: 90,
        rabbit: rabbit ? cards('9c Qd') : null,
        results: [{ potIndex: 0, board: 0, amount: 340, winners: [{ seat: 3, amount: 340 }], handDesc: null, winningCards: [] }],
      }),
    }),
});

// ───────── Variants ─────────

const omahaTurn: Fixture = {
  id: 'omaha-turn',
  label: 'Omaha, pot-limit: your turn on the turn',
  group: 'Variants',
  build: () =>
    room({
      settings: { maxSeats: 6, variants: ['omaha'], betLimit: 'potLimit' },
      players: sixMax([1450, 1640, 1940, 1900, 2000, 2000]),
      you: you({
        seat: 3,
        // Pot 640 after calling 120, so the pot-sized raise is to 120 + 640 = 760, well short of all-in.
        legal: { canCheck: false, callAmount: 120, canRaise: true, minRaiseTo: 240, maxRaiseTo: 760, maxIsAllIn: false },
      }),
      hand: hand({
        n: 41,
        variant: 'omaha',
        betLimit: 'potLimit',
        street: 'turn',
        boards: [cards('Jh 9h 4c 2s')],
        buttonSeat: 1,
        sbSeat: 2,
        bbSeat: 3,
        seats: [
          seatView(0, 'maya', { committed: 100, folded: true, cards: null }),
          seatView(1, 'jo', { bet: 120, committed: 320, cards: down(4), lastAction: { type: 'bet', amount: 120, allIn: false } }),
          seatView(2, 'priya', { committed: 20, folded: true, cards: null }),
          seatView(3, ME, { committed: 200, cards: hole('Ad Kh Td 8s'), handDesc: 'High Card, Ace' }),
          seatView(4, 'b1', { committed: 200, cards: down(4), lastAction: { type: 'check', amount: 0, allIn: false } }),
          seatView(5, 'alex', { committed: 0, folded: true, cards: null }),
        ],
        pots: [{ amount: 400, eligible: [1, 3, 4] }],
        totalPot: 520,
        toAct: 3,
        seq: 22,
        actionDeadline: inSec(24),
        actionTotalMs: 30_000,
        currentBet: 120,
        minRaiseTo: 240,
      }),
    }),
};

const omahaShowdown: Fixture = {
  id: 'omaha-showdown',
  label: 'Omaha showdown (four cards each)',
  group: 'Variants',
  build: () =>
    room({
      settings: { maxSeats: 6, variants: ['omaha'], autoMuck: false },
      players: sixMax([1450, 2900, 1940, 1100, 2000, 2000]),
      you: you({ seat: 3 }),
      nextHandAt: inSec(5),
      hand: hand({
        n: 42,
        variant: 'omaha',
        stage: 'complete',
        street: 'river',
        boards: [cards('Jh 9h 4c 2s 7h')],
        buttonSeat: 1,
        sbSeat: 2,
        bbSeat: 3,
        seats: [
          seatView(1, 'jo', { committed: 900, cards: hole('Qh 3h Kc Kd'), handDesc: 'Flush, Queen high', won: 1820 }),
          seatView(2, 'priya', { committed: 20, folded: true, cards: null }),
          seatView(3, ME, { committed: 900, cards: hole('Ad Kh Td 8s'), handDesc: 'Straight, Jack high' }),
          seatView(4, 'b1', { committed: 200, folded: true, cards: null }),
        ],
        pots: [{ amount: 2020, eligible: [1, 3] }],
        totalPot: 2020,
        seq: 60,
        results: [
          {
            potIndex: 0,
            board: 0,
            amount: 2020,
            winners: [{ seat: 1, amount: 2020 }],
            handDesc: 'Flush, Queen high',
            winningCards: cards('Qh 3h Jh 9h 7h'),
          },
        ],
      }),
    }),
};

const omahaShowCards: Fixture = {
  id: 'omaha-show',
  label: 'Omaha, won without showdown: show cards',
  group: 'Variants',
  build: () =>
    room({
      settings: { maxSeats: 6, variants: ['omaha'], rabbitHunt: true },
      players: sixMax([1450, 1900, 1940, 2440, 2000, 2000]),
      you: you({ seat: 3, canShow: true, canRabbit: true, shownCards: [false, true, false, false] }),
      nextHandAt: inSec(6),
      hand: hand({
        n: 43,
        variant: 'omaha',
        stage: 'complete',
        street: 'flop',
        boards: [cards('Qs 7h 2d')],
        buttonSeat: 2,
        sbSeat: 3,
        bbSeat: 4,
        seats: [
          seatView(0, 'maya', { committed: 60, folded: true, cards: null }),
          seatView(3, ME, { committed: 160, cards: hole('9s Qd 9d 4c'), won: 340, lastAction: { type: 'bet', amount: 100, allIn: false } }),
          seatView(4, 'b1', { committed: 60, folded: true, cards: null }),
        ],
        pots: [{ amount: 340, eligible: [3] }],
        totalPot: 340,
        seq: 90,
        results: [{ potIndex: 0, board: 0, amount: 340, winners: [{ seat: 3, amount: 340 }], handDesc: null, winningCards: [] }],
      }),
    }),
};

const bigOPreflop: Fixture = {
  id: 'bigo-preflop',
  label: 'Big O: five hole cards, pre-actions',
  group: 'Variants',
  build: () =>
    room({
      settings: { maxSeats: 6, variants: ['bigO'], betLimit: 'potLimit' },
      players: sixMax(),
      you: you({ seat: 3 }),
      variant: { next: 'bigO', handsLeft: 4 },
      hand: hand({
        n: 44,
        variant: 'bigO',
        betLimit: 'potLimit',
        street: 'preflop',
        buttonSeat: 5,
        sbSeat: 0,
        bbSeat: 1,
        seats: [
          seatView(0, 'maya', { bet: 10, committed: 10, cards: down(5), lastAction: { type: 'sb', amount: 10, allIn: false } }),
          seatView(1, 'jo', { bet: 20, committed: 20, cards: down(5), lastAction: { type: 'bb', amount: 20, allIn: false } }),
          seatView(2, 'priya', { bet: 70, committed: 70, cards: down(5), lastAction: { type: 'raise', amount: 70, allIn: false } }),
          seatView(3, ME, { cards: hole('As Ks Qd Jd 5c') }),
          seatView(4, 'b1', { cards: down(5) }),
          seatView(5, 'alex', { cards: down(5) }),
        ],
        totalPot: 100,
        toAct: 4,
        seq: 5,
        actionDeadline: inSec(20),
        actionTotalMs: 30_000,
        currentBet: 70,
        minRaiseTo: 120,
      }),
    }),
};

/** A choice step after the flop (or before it) with you, Maya and the bot still in. */
function choiceFixture(o: {
  id: string;
  label: string;
  variant: 'crazyPineapple' | 'irish' | 'faceUp' | 'hollywood' | 'pineapple';
  kind: 'discard' | 'expose' | 'redraw';
  count: number;
  cost?: number;
  mine: string;
  dealt: number;
  /** You have already decided. */
  done: boolean;
  preflop?: boolean;
}): Fixture {
  return {
    id: o.id,
    label: o.label,
    group: 'Choices',
    build: () => {
      // Before the flop everyone is still in; after it, Maya, the bot and you.
      const inHand = o.preflop ? [0, 1, 2, 3, 4, 5] : [0, 3, 4];
      const pending = inHand.filter((seat) => !(o.done && seat === 3));
      return room({
        settings: { maxSeats: 6, variants: [o.variant] },
        players: sixMax([1450, 1840, 1940, 1900, 2000, 2000]),
        you: you({ seat: 3, mustChoose: o.done ? null : { kind: o.kind, count: o.count, cost: o.cost ?? 0 } }),
        hand: hand({
          n: 50,
          variant: o.variant,
          stage: 'choice',
          street: o.preflop ? 'preflop' : 'flop',
          boards: [o.preflop ? [] : cards('Kh 8d 3c')],
          buttonSeat: 2,
          sbSeat: 3,
          bbSeat: 4,
          seats: [0, 1, 2, 3, 4, 5].map((seat) => {
            const id = ['maya', 'jo', 'priya', ME, 'b1', 'alex'][seat]!;
            const blind = o.preflop && seat === 3 ? 10 : o.preflop && seat === 4 ? 20 : 0;
            if (!inHand.includes(seat)) return seatView(seat, id, { committed: 40, folded: true, cards: null });
            return seatView(seat, id, {
              committed: o.preflop ? blind : 100,
              bet: blind,
              cards: seat === 3 ? hole(o.mine) : down(o.dealt),
              lastAction: blind ? { type: seat === 3 ? 'sb' : 'bb', amount: blind, allIn: false } : null,
            });
          }),
          pots: o.preflop ? [] : [{ amount: 340, eligible: inHand }],
          totalPot: o.preflop ? 30 : 340,
          seq: 30,
          currentBet: o.preflop ? 20 : 0,
          choice: { kind: o.kind, count: o.count, cost: o.cost ?? 0, pending, deadline: inSec(14), totalMs: 20_000 },
        }),
      });
    },
  };
}

const crazyPineappleChoice = choiceFixture({
  id: 'choice-crazy-pineapple',
  label: 'Crazy Pineapple: discard one (you choose)',
  variant: 'crazyPineapple',
  kind: 'discard',
  count: 1,
  mine: 'Kd Qs 8h',
  dealt: 3,
  done: false,
});
const irishChoice = choiceFixture({
  id: 'choice-irish',
  label: 'Irish: discard two (you choose)',
  variant: 'irish',
  kind: 'discard',
  count: 2,
  mine: 'Ac Kc 8s 3d',
  dealt: 4,
  done: false,
});
const irishChoiceDone = choiceFixture({
  id: 'choice-irish-done',
  label: 'Irish: you discarded, two still deciding',
  variant: 'irish',
  kind: 'discard',
  count: 2,
  mine: 'Ac Kc 8s 3d',
  dealt: 4,
  done: true,
});
const faceUpChoice = choiceFixture({
  id: 'choice-face-up',
  label: 'Face-Up: pick the card to show',
  variant: 'faceUp',
  kind: 'expose',
  count: 1,
  mine: 'Qc 7d',
  dealt: 2,
  done: false,
  preflop: true,
});
const hollywoodChoice = choiceFixture({
  id: 'choice-hollywood',
  label: 'Hollywood: keep or trade in (costs 20)',
  variant: 'hollywood',
  kind: 'redraw',
  count: 0,
  cost: 20,
  mine: '9c 4h',
  dealt: 2,
  done: false,
  preflop: true,
});

const faceUpFlop: Fixture = {
  id: 'face-up-flop',
  label: "Face-Up Hold'em on the flop: exposed cards",
  group: 'Variants',
  build: () =>
    room({
      settings: { maxSeats: 6, variants: ['faceUp'] },
      players: sixMax([1450, 1840, 1940, 1900, 2000, 2000]),
      you: you({ seat: 3, shownCards: [false, true] }),
      hand: hand({
        n: 51,
        variant: 'faceUp',
        street: 'flop',
        boards: [cards('Kh 8d 3c')],
        buttonSeat: 2,
        sbSeat: 3,
        bbSeat: 4,
        seats: [
          seatView(0, 'maya', { committed: 100, bet: 80, cards: hole('- Ks'), lastAction: { type: 'bet', amount: 80, allIn: false } }),
          seatView(1, 'jo', { committed: 40, folded: true, cards: hole('Jd -'), lastAction: { type: 'fold', amount: 0, allIn: false } }),
          seatView(2, 'priya', { committed: 0, folded: true, cards: null }),
          seatView(3, ME, { committed: 100, cards: hole('Qc 7d'), handDesc: 'High Card, King' }),
          seatView(4, 'b1', { committed: 100, cards: hole('8s -') }),
          seatView(5, 'alex', { committed: 100, cards: hole('- Ad') }),
        ],
        pots: [{ amount: 440, eligible: [0, 3, 4, 5] }],
        totalPot: 520,
        toAct: 4,
        seq: 34,
        actionDeadline: inSec(18),
        actionTotalMs: 30_000,
        currentBet: 80,
        minRaiseTo: 160,
      }),
    }),
};

const redRiver = (complete: boolean): Fixture => ({
  id: complete ? 'red-river-8' : 'red-river-6',
  label: complete ? 'Red River: eight-card board at showdown' : 'Red River: first red river, your turn',
  group: 'Variants',
  build: () =>
    room({
      settings: { maxSeats: 6, variants: ['redRiver'], autoMuck: false },
      players: sixMax([1450, 1640, 1940, 1700, 2000, 2000]),
      you: you({
        seat: 3,
        legal: complete ? null : { canCheck: true, callAmount: 0, canRaise: true, minRaiseTo: 20, maxRaiseTo: 1700, maxIsAllIn: true },
      }),
      nextHandAt: complete ? inSec(5) : null,
      hand: hand({
        n: 52,
        variant: 'redRiver',
        stage: complete ? 'complete' : 'betting',
        street: complete ? 'red3' : 'red1',
        boards: [complete ? cards('Qs 9c 4h 2d 7h Jd 5h Tc') : cards('Qs 9c 4h 2d 7h Jd')],
        buttonSeat: 1,
        sbSeat: 2,
        bbSeat: 3,
        seats: [
          seatView(1, 'jo', {
            committed: 600,
            cards: complete ? hole('Kc Ks') : down(2),
            handDesc: complete ? 'Straight, King high' : null,
            won: complete ? 1220 : 0,
            lastAction: complete ? null : { type: 'check', amount: 0, allIn: false },
          }),
          seatView(2, 'priya', { committed: 20, folded: true, cards: null }),
          seatView(3, ME, { committed: 600, cards: hole('Qh Qd'), handDesc: 'Three of a Kind, Queens' }),
        ],
        pots: [{ amount: 1220, eligible: [1, 3] }],
        totalPot: 1220,
        toAct: complete ? null : 3,
        seq: 70,
        actionDeadline: complete ? null : inSec(25),
        actionTotalMs: complete ? null : 30_000,
        results: complete
          ? [{ potIndex: 0, board: 0, amount: 1220, winners: [{ seat: 1, amount: 1220 }], handDesc: 'Straight, King high', winningCards: cards('Kc Qs Jd Tc 9c') }]
          : null,
      }),
    }),
});

const doubleBoard = (complete: boolean): Fixture => ({
  id: complete ? 'double-board-showdown' : 'double-board-flop',
  label: complete ? 'Double Board: showdown, each board to a different player' : 'Double Board: two flops, your turn',
  group: 'Variants',
  build: () =>
    room({
      settings: { maxSeats: 6, variants: ['doubleBoard'], autoMuck: false },
      players: sixMax([1450, 2240, 1940, 2160, 2000, 2000]),
      you: you({
        seat: 3,
        legal: complete ? null : { canCheck: false, callAmount: 100, canRaise: true, minRaiseTo: 200, maxRaiseTo: 1900, maxIsAllIn: true },
      }),
      nextHandAt: complete ? inSec(5) : null,
      hand: hand({
        n: 53,
        variant: 'doubleBoard',
        stage: complete ? 'complete' : 'betting',
        street: complete ? 'river' : 'flop',
        boards: complete ? [cards('Ks 8h 3c 2d 9s'), cards('Ah Th 5h Jc 4d')] : [cards('Ks 8h 3c'), cards('Ah Th 5h')],
        buttonSeat: 1,
        sbSeat: 2,
        bbSeat: 3,
        seats: [
          seatView(1, 'jo', {
            committed: complete ? 500 : 200,
            bet: complete ? 0 : 100,
            cards: complete ? hole('Kd Kc') : down(2),
            handDesc: complete ? 'Three of a Kind, Kings · Pair of Kings' : null,
            won: complete ? 510 : 0,
            lastAction: complete ? null : { type: 'bet', amount: 100, allIn: false },
          }),
          seatView(2, 'priya', { committed: 20, folded: true, cards: null }),
          seatView(3, ME, {
            committed: complete ? 500 : 100,
            cards: hole('Qh 9h'),
            handDesc: complete ? 'Pair of Nines · Flush, Ace high' : 'High Card, King · Flush, Ace high',
            won: complete ? 510 : 0,
          }),
        ],
        pots: [{ amount: complete ? 1020 : 320, eligible: [1, 3] }],
        totalPot: complete ? 1020 : 420,
        toAct: complete ? null : 3,
        seq: 80,
        actionDeadline: complete ? null : inSec(21),
        actionTotalMs: complete ? null : 30_000,
        currentBet: complete ? 0 : 100,
        results: complete
          ? [
              { potIndex: 0, board: 0, amount: 510, winners: [{ seat: 1, amount: 510 }], handDesc: 'Three of a Kind, Kings', winningCards: cards('Kd Kc Ks 9s 8h') },
              { potIndex: 0, board: 1, amount: 510, winners: [{ seat: 3, amount: 510 }], handDesc: 'Flush, Ace high', winningCards: cards('Ah Qh Th 9h 5h') },
            ]
          : null,
      }),
    }),
});

const shortDeck: Fixture = {
  id: 'short-deck',
  label: 'Short Deck: turn, your turn',
  group: 'Variants',
  build: () => {
    const v = yourTurnCheck.build();
    v.settings = { ...v.settings, variants: ['shortDeck'] };
    v.variant = { next: 'shortDeck', handsLeft: null };
    v.hand = {
      ...v.hand!,
      variant: 'shortDeck',
      street: 'turn',
      boards: [cards('Qs 7h 6d Ac')],
      seats: v.hand!.seats.map((s) => (s.playerId === ME ? { ...s, cards: hole('Qh Jh'), handDesc: 'Pair of Queens' } : s)),
    };
    return v;
  },
};

// ───────── States ─────────

const paused: Fixture = {
  id: 'paused',
  label: 'Paused (host)',
  group: 'States',
  build: () => {
    const v = wonNoShowdown(true).build();
    v.phase = 'paused';
    v.nextHandAt = null;
    v.you = { ...v.you, isHost: true };
    v.hostId = ME;
    v.hand = null;
    return v;
  },
};

const pausedGuest: Fixture = {
  id: 'paused-guest',
  label: 'Paused (guest), after a hand',
  group: 'States',
  build: () => {
    const v = splitPot.build();
    v.phase = 'paused';
    v.nextHandAt = null;
    v.hostId = 'maya';
    return v;
  },
};

const stopAfterHand: Fixture = {
  id: 'stop-after-hand',
  label: 'Host: pausing after this hand',
  group: 'States',
  build: () => {
    const v = preActions.build();
    v.stopAfterHand = true;
    v.you = { ...v.you, isHost: true };
    v.hostId = ME;
    return v;
  },
};

const waiting: Fixture = {
  id: 'waiting',
  label: 'Waiting for players',
  group: 'States',
  build: () =>
    room({
      players: [riley(0, 3800), player('maya', 'Maya', 4, 0, { status: 'busted' }), player('jo', 'Jo', 6, 1200, { status: 'away' })],
      you: you({ isHost: true, seat: 0 }),
      settings: { rebuy: 'off' },
      handCount: 30,
    }),
};

const bustedHand = () =>
  hand({
    n: 23,
    street: 'flop',
    boards: [cards('5h 5c Td')],
    buttonSeat: 4,
    sbSeat: 5,
    bbSeat: 0,
    seats: [
      seatView(0, 'maya', { committed: 60, bet: 80, lastAction: { type: 'bet', amount: 80, allIn: false } }),
      seatView(1, 'jo', { committed: 60 }),
      seatView(5, 'alex', { committed: 60, folded: true, cards: null }),
    ],
    pots: [{ amount: 180, eligible: [0, 1] }],
    totalPot: 260,
    toAct: 1,
    seq: 12,
    actionDeadline: inSec(25),
    actionTotalMs: 30_000,
    currentBet: 80,
  });

const bustOut = (ids: string[]) => (p: PlayerView): PlayerView => (ids.includes(p.id) ? { ...p, stack: 0, status: 'busted' as const } : p);

const bustedPlayer: Fixture = {
  id: 'busted-player',
  label: 'Busted, host can restock',
  group: 'States',
  build: () =>
    room({
      settings: { maxSeats: 6, rebuy: 'host', rebuyAmount: 2000 },
      players: sixMax([1450, 1840, 1940, 0, 2000, 2000]).map(bustOut([ME])),
      you: you({ seat: 3 }),
      hand: bustedHand(),
    }),
};

const bustedHost: Fixture = {
  id: 'busted-host',
  label: 'Host sees busted players (Restock)',
  group: 'States',
  build: () =>
    room({
      settings: { maxSeats: 6, rebuy: 'host', rebuyAmount: 2000 },
      hostId: ME,
      players: sixMax([1450, 1840, 1940, 2140, 0, 0]).map(bustOut(['b1', 'alex'])),
      you: you({ seat: 3, isHost: true }),
      hand: null,
      phase: 'running',
    }),
};

const bustedHostLive: Fixture = {
  id: 'busted-host-live',
  label: 'Host, busted opponents during a hand',
  group: 'States',
  build: () =>
    room({
      settings: { maxSeats: 6, rebuy: 'host', rebuyAmount: 2000 },
      hostId: ME,
      players: sixMax([1450, 1840, 1940, 2140, 0, 2000]).map(bustOut(['b1'])),
      you: you({ seat: 3, isHost: true }),
      hand: bustedHand(),
    }),
};

const bustedElimination: Fixture = {
  id: 'busted-elimination',
  label: 'Busted in an elimination game',
  group: 'States',
  build: () =>
    room({
      settings: { maxSeats: 6, rebuy: 'off' },
      players: sixMax([1450, 1840, 1940, 0, 2000, 2000]).map((p) => (p.id === ME ? { ...p, stack: 0, status: 'busted' as const, place: 5 } : p)),
      you: you({ seat: 3 }),
      hand: bustedHand(),
    }),
};

const bustedTen: Fixture = {
  id: 'busted-host-10',
  label: '10 seats, host sees busted players',
  group: 'Table sizes',
  build: () => {
    const v = bigTable(10, true).build();
    const ids = v.players.filter((p) => p.id !== ME).slice(0, 4).map((p) => p.id);
    v.settings = { ...v.settings, rebuy: 'host', rebuyAmount: 2000 };
    v.players = v.players.map(bustOut(ids));
    if (v.hand) v.hand = { ...v.hand, seats: v.hand.seats.filter((x) => !ids.includes(x.playerId)) };
    return v;
  },
};

const bustedTwo: Fixture = {
  id: 'busted-host-2',
  label: 'Heads-up, host sees busted opponent',
  group: 'Table sizes',
  build: () =>
    room({
      settings: { maxSeats: 2, rebuy: 'host', rebuyAmount: 2000 },
      hostId: ME,
      players: [riley(0, 4000), { ...bot('b1', 'Botvinnik', 1, 0, 'hard'), status: 'busted' as const }],
      you: you({ seat: 0, isHost: true }),
      phase: 'running',
      hand: null,
    }),
};

const spectator = (pending: boolean): Fixture => ({
  id: pending ? 'spectator-pending' : 'spectator',
  label: pending ? 'Spectator with a pending seat request' : 'Spectator watching a hand',
  group: 'States',
  build: () => {
    const v = preActions.build();
    v.players = v.players.map((p) => (p.id === ME ? { ...p, seat: null, stack: 0 } : p)).filter((p) => p.id !== 'b1');
    v.seats = v.seats.map((id) => (id === ME || id === 'b1' ? null : id));
    v.hand = v.hand && { ...v.hand, seats: v.hand.seats.filter((s) => s.playerId !== ME && s.playerId !== 'b1') };
    v.you = you({ seatRequested: pending });
    if (pending) {
      v.settings = { ...v.settings, seatApproval: true };
      v.seatRequests = [{ playerId: ME, name: 'Riley', seat: 3 }];
    }
    return v;
  },
});

const gameOver = (host: boolean): Fixture => ({
  id: host ? 'game-over-host' : 'game-over',
  label: host ? 'Game over (host)' : 'Game over (guest)',
  group: 'States',
  build: () =>
    room({
      phase: 'ended',
      hostId: host ? ME : 'maya',
      players: [player('maya', 'Maya', 0, 7400), riley(2, 3100), player('jo', 'Jo', 4, 0), player('priya', 'Priya', 6, 0), bot('b1', 'Botvinnik', 8, 0)],
      you: you({ isHost: host, seat: 2 }),
      result: {
        endedAt: Date.now(),
        standings: [
          { playerId: 'maya', name: 'Maya', place: 1, stack: 7400, net: 5400 },
          { playerId: ME, name: 'Riley', place: 2, stack: 3100, net: 1100 },
          { playerId: 'jo', name: 'Jo', place: 3, stack: 0, net: -2000 },
          { playerId: 'priya', name: 'Priya', place: 4, stack: 0, net: -2000 },
          { playerId: 'b1', name: 'Botvinnik', place: 5, stack: 0, net: -2500 },
        ],
      },
    }),
});

// ───────── Table sizes ─────────

const headsUp: Fixture = {
  id: 'heads-up',
  label: '2 seats: heads-up, your turn',
  group: 'Table sizes',
  build: () =>
    room({
      settings: { maxSeats: 2 },
      players: [riley(0, 1990), bot('b1', 'Deep Blue', 1, 1980, 'hard')],
      you: you({ seat: 0, isHost: true, legal: { canCheck: false, callAmount: 10, canRaise: true, minRaiseTo: 40, maxRaiseTo: 2000, maxIsAllIn: true } }),
      hand: hand({
        n: 4,
        street: 'preflop',
        buttonSeat: 0,
        sbSeat: 0,
        bbSeat: 1,
        seats: [
          seatView(0, ME, { bet: 10, committed: 10, cards: hole('7c 7d'), handDesc: 'Pair of Sevens', lastAction: { type: 'sb', amount: 10, allIn: false } }),
          seatView(1, 'b1', { bet: 20, committed: 20, lastAction: { type: 'bb', amount: 20, allIn: false } }),
        ],
        totalPot: 30,
        toAct: 0,
        seq: 2,
        actionDeadline: inSec(30),
        actionTotalMs: 30_000,
        currentBet: 20,
        minRaiseTo: 40,
      }),
    }),
};

const LONG = [
  'Bartholomew Fitzgera',
  'Anastasia Konstantin',
  'Maximilian Wolfgang',
  'Riley',
  'Guadalupe Hernandez',
  'Christopher Columbus',
  'Oluwaseun Adebayo',
  'Siobhan Ní Bhriain',
  'Xiangling Zhou-Smith',
  'Bot Ignatius Reilly',
];

const STACKS = [98_765_432, 1_234_567, 45_000_000, 12_345_678, 999_999, 250_000_000, 7_654_321, 88_000, 33_333_333, 5_500_000];

/** Your hole cards at the big tables, per game. */
const BIG_HANDS: Partial<Record<VariantId, string>> = { holdem: 'Js Jc', omaha: 'Js Jc Ah 7d', bigO: 'Js Jc Ah 7d 6d' };

function bigTable(seats: number, myTurn: boolean, variant: VariantId = 'holdem'): Fixture {
  const game = variant === 'holdem' ? '' : `-${variant}`;
  return {
    id: `table-${seats}${myTurn ? '-turn' : ''}${game}`,
    label: `${seats} seats: long names, huge stacks${myTurn ? ', your turn' : ''}${game ? ` (${VARIANTS[variant].name})` : ''}`,
    group: game ? 'Variants' : 'Table sizes',
    build: () => {
      const players = Array.from({ length: seats }, (_, i) => {
        const id = i === 3 ? ME : `p${i}`;
        const name = LONG[i] ?? `Player ${i}`;
        if (i === 9) return bot(id, name, i, STACKS[i]!, 'easy');
        return player(id, name, i, STACKS[i]!, {
          connected: i !== 1,
          status: i === 7 ? 'away' : 'active',
          timeChips: i % 3,
        });
      });
      const bb = 50_000;
      const inHand = players.filter((p) => p.status === 'active');
      const handSeats = inHand.map((p, k) => {
        const s = p.seat!;
        const folded = k === 2 || k === 5;
        const bet = folded ? 0 : s === 0 ? 400_000 : s === 1 ? 1_200_000 : s === 4 ? 1_200_000 : 0;
        return seatView(s, p.id, {
          committed: 150_000 + bet,
          bet,
          folded,
          cards: folded ? null : p.id === ME ? hole(BIG_HANDS[variant]!) : down(VARIANTS[variant].holeCards),
          handDesc: p.id === ME ? 'Pair of Jacks' : null,
          lastAction: folded
            ? { type: 'fold', amount: 0, allIn: false }
            : bet === 400_000
              ? { type: 'bet', amount: 400_000, allIn: false }
              : bet === 1_200_000 && s === 1
                ? { type: 'raise', amount: 1_200_000, allIn: false }
                : bet > 0
                  ? { type: 'call', amount: 1_200_000, allIn: false }
                  : null,
        });
      });
      const totalBets = handSeats.reduce((a, s) => a + s.bet, 0);
      const meStack = STACKS[3]!;
      return room({
        settings: { maxSeats: seats, smallBlind: 25_000, bigBlind: bb, startingStack: 10_000_000, ante: 5000, variants: [variant] },
        blinds: blinds({ level: 9, sb: 25_000, bb, ante: 5000, next: { sb: 40_000, bb: 80_000, ante: 8000 }, remaining: { unit: 'orbits', value: 1 } }),
        players,
        you: you({
          seat: 3,
          isHost: true,
          legal: myTurn ? { canCheck: false, callAmount: 1_200_000, canRaise: true, minRaiseTo: 2_000_000, maxRaiseTo: meStack, maxIsAllIn: true } : null,
        }),
        hand: hand({
          n: 187,
          variant,
          street: 'flop',
          boards: [cards('Jh 7s 2c')],
          buttonSeat: seats - 1,
          sbSeat: 0,
          bbSeat: 1,
          sb: 25_000,
          bb,
          ante: 5000,
          seats: handSeats,
          pots: [{ amount: 150_000 * handSeats.length, eligible: handSeats.map((s) => s.seat) }],
          totalPot: 150_000 * handSeats.length + totalBets,
          toAct: myTurn ? 3 : 4,
          seq: 300,
          actionDeadline: inSec(myTurn ? 14 : 9),
          actionTotalMs: 30_000,
          currentBet: 1_200_000,
          minRaiseTo: 2_000_000,
        }),
      });
    },
  };
}

const tenSpectator: Fixture = {
  id: 'table-10-spectator',
  label: '10 seats, spectator view',
  group: 'Table sizes',
  build: () => {
    const v = bigTable(10, false).build();
    v.players = v.players.filter((p) => p.id !== ME);
    v.seats = v.seats.map((id) => (id === ME ? null : id));
    if (v.hand) v.hand = { ...v.hand, seats: v.hand.seats.filter((s) => s.playerId !== ME) };
    v.you = you();
    return v;
  },
};

// ───────── Your seat anywhere around the table ─────────

const NAMES = ['Maya', 'Jo', 'Priya', 'Alex', 'Sam', 'Noor', 'Tomasz', 'Lena', 'Kofi', 'Ines'];

/** Which seat counts as bottom / lower side / upper side / top for each table size. */
const HERO_SEATS: Record<number, Partial<Record<'bottom' | 'low' | 'high' | 'top', number>>> = {
  2: { bottom: 0, top: 1 },
  6: { bottom: 0, low: 1, high: 2, top: 3 },
  9: { bottom: 0, low: 2, high: 3, top: 4 },
  10: { bottom: 0, low: 2, high: 3, top: 5 },
};

type HeroState = 'turn' | 'win' | 'bust';

/**
 * A full table with you in `mySeat`: your turn on the flop, a showdown you
 * win, or busted while hosting (the Restock pill on your own seat).
 */
function heroAt(seats: number, pos: 'bottom' | 'low' | 'high' | 'top', state: HeroState): Fixture {
  const mySeat = HERO_SEATS[seats]![pos]!;
  return {
    id: `hero-${seats}-${pos}-${state}`,
    label: `${seats} seats, you at ${pos} (seat ${mySeat + 1}): ${state === 'turn' ? 'your turn' : state === 'win' ? 'you win' : 'busted, restock'}`,
    group: 'Your seat',
    build: () => {
      let k = 0;
      // Busted: the seat after yours is empty, so the host's "+ Bot" pill shows beside you.
      const emptySeat = state === 'bust' && seats > 2 ? (mySeat + 1) % seats : -1;
      const players = Array.from({ length: seats }, (_, s) => {
        if (s === mySeat) return state === 'bust' ? riley(s, 0, { status: 'busted' as const }) : riley(s);
        const name = NAMES[k++]!;
        if (s === (mySeat + 2) % seats && seats > 2) return bot(`p${s}`, `Bot ${name}`, s, 1800 + s * 37, 'hard');
        return player(`p${s}`, name, s, 1500 + s * 113);
      }).filter((p) => p.seat !== emptySeat);
      const others = players.filter((p) => p.id !== ME);
      const button = (mySeat + seats - 1) % seats;
      const sb = seats === 2 ? button : (button + 1) % seats;
      const bb = (sb + 1) % seats;
      if (state === 'bust') {
        const live = others.slice(0, Math.min(3, others.length));
        return room({
          settings: { maxSeats: seats, rebuy: 'host', rebuyAmount: 2000 },
          hostId: ME,
          players,
          you: you({ seat: mySeat, isHost: true }),
          hand: hand({
            n: 23,
            street: 'flop',
            boards: [cards('5h 5c Td')],
            buttonSeat: button,
            sbSeat: sb,
            bbSeat: bb,
            seats: live.map((p, i) =>
              seatView(p.seat!, p.id, i === 0 ? { committed: 60, bet: 80, lastAction: { type: 'bet', amount: 80, allIn: false } } : { committed: 60 }),
            ),
            pots: [{ amount: 60 * live.length, eligible: live.map((p) => p.seat!) }],
            totalPot: 60 * live.length + 80,
            toAct: live[1]?.seat ?? null,
            seq: 12,
            actionDeadline: inSec(25),
            actionTotalMs: 30_000,
            currentBet: 80,
          }),
        });
      }
      if (state === 'win') {
        const villain = others[0]!;
        const folder = others[1];
        return room({
          settings: { maxSeats: seats, autoMuck: false },
          players,
          you: you({ seat: mySeat }),
          nextHandAt: inSec(4),
          hand: hand({
            n: 30,
            stage: 'complete',
            street: 'river',
            boards: [cards('Ah Kd 9s 4c 2h')],
            buttonSeat: button,
            sbSeat: sb,
            bbSeat: bb,
            seats: [
              seatView(mySeat, ME, { committed: 640, cards: hole('As Ad'), handDesc: 'Three of a Kind, Aces', won: 1300 }),
              seatView(villain.seat!, villain.id, { committed: 640, cards: hole('Kc Kh'), handDesc: 'Three of a Kind, Kings' }),
              ...(folder ? [seatView(folder.seat!, folder.id, { committed: 20, folded: true, cards: null })] : []),
            ].sort((a, b) => a.seat - b.seat),
            pots: [{ amount: 1300, eligible: [mySeat, villain.seat!] }],
            totalPot: 1300,
            seq: 90,
            results: [
              {
                potIndex: 0,
                board: 0,
                amount: 1300,
                winners: [{ seat: mySeat, amount: 1300 }],
                handDesc: 'Three of a Kind, Aces',
                winningCards: cards('As Ad Ah Kd 9s'),
              },
            ],
          }),
        });
      }
      // Your turn on the flop, facing a bet, with a caller and a folder.
      const inHand = players;
      const bettor = others[0]!;
      const caller = others[1];
      return room({
        settings: { maxSeats: seats },
        players,
        you: you({ seat: mySeat, legal: { canCheck: false, callAmount: 120, canRaise: true, minRaiseTo: 240, maxRaiseTo: 2140, maxIsAllIn: true } }),
        hand: hand({
          n: 31,
          street: 'flop',
          boards: [cards('Qh 8d 3c')],
          buttonSeat: button,
          sbSeat: sb,
          bbSeat: bb,
          seats: inHand
            .map((p) => {
              const s = p.seat!;
              if (p.id === ME) return seatView(s, ME, { committed: 40, cards: hole('Qs Jd'), handDesc: 'Pair of Queens' });
              if (p.id === bettor.id) return seatView(s, p.id, { committed: 160, bet: 120, lastAction: { type: 'bet', amount: 120, allIn: false } });
              if (caller && p.id === caller.id) return seatView(s, p.id, { committed: 160, bet: 120, lastAction: { type: 'call', amount: 120, allIn: false } });
              return seatView(s, p.id, { committed: 40, folded: true, cards: null, lastAction: { type: 'fold', amount: 0, allIn: false } });
            }),
          pots: [{ amount: 40 * seats, eligible: [mySeat, bettor.seat!] }],
          totalPot: 40 * seats + 240,
          toAct: mySeat,
          seq: 40,
          actionDeadline: inSec(22),
          actionTotalMs: 30_000,
          currentBet: 120,
          minRaiseTo: 240,
        }),
      });
    },
  };
}

const heroFixtures: Fixture[] = [];
for (const seats of [2, 6, 9, 10]) {
  for (const pos of ['bottom', 'low', 'high', 'top'] as const) {
    if (HERO_SEATS[seats]![pos] === undefined) continue;
    for (const state of ['turn', 'win', 'bust'] as const) heroFixtures.push(heroAt(seats, pos, state));
  }
}

export const FIXTURES: Fixture[] = [
  lobbyHost,
  lobbyHostAlone,
  lobbyGuest,
  seatRequests,
  seatRequestGuest,
  preflopFacingRaise,
  yourTurnCheck,
  headsUp,
  bigTable(10, true),
  preActions,
  opponentTimer,
  sidePots,
  allInRunout,
  ritVote,
  twoBoards,
  splitPot,
  showdownSidePots,
  wonNoShowdown(false),
  wonNoShowdown(true),
  paused,
  pausedGuest,
  stopAfterHand,
  waiting,
  bustedPlayer,
  bustedHost,
  bustedHostLive,
  bustedElimination,
  bustedTwo,
  bustedTen,
  spectator(false),
  spectator(true),
  gameOver(true),
  gameOver(false),
  bigTable(6, false),
  bigTable(10, false),
  tenSpectator,
  omahaTurn,
  omahaShowdown,
  omahaShowCards,
  bigOPreflop,
  faceUpFlop,
  redRiver(false),
  redRiver(true),
  doubleBoard(false),
  doubleBoard(true),
  shortDeck,
  bigTable(10, false, 'omaha'),
  bigTable(9, true, 'bigO'),
  crazyPineappleChoice,
  irishChoice,
  irishChoiceDone,
  faceUpChoice,
  hollywoodChoice,
  ...heroFixtures,
];
