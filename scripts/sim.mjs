#!/usr/bin/env node
/**
 * Plays a real game against a running room server over WebSockets, with
 * several simulated players taking random legal actions (and answering every
 * discard, exposure or redraw with a random valid choice), and checks the
 * server's output for consistency on every message.
 *
 *   node scripts/sim.mjs --server http://localhost:8787 --players 5 --hands 20 --bots 1
 *   node scripts/sim.mjs --players 3 --bots 6 --hands 60 --variants all
 *   node scripts/sim.mjs --variants omaha,irish --variant-hands 10 --bet-limit potLimit
 *
 * Options:
 *   --server URL          room server (default http://localhost:8787)
 *   --players N           simulated humans, the first one hosts (default 4)
 *   --bots N              bots the host adds (default 0)
 *   --hands N             hands to play (default 15)
 *   --variants LIST       games dealt in turn, comma-separated ids (holdem, omaha,
 *                         crazyPineapple, redRiver, irish, faceUp, hollywood, pineapple,
 *                         lazyPineapple, bigO, shortDeck, doubleBoard), or `all` for
 *                         a rotation of all twelve (default holdem)
 *   --variant-hands N     play those games for N hands, then no-limit Hold'em (default 0 = no end)
 *   --bet-limit MODE      noLimit or potLimit (default noLimit)
 *   --settings JSON       any other settings, merged last
 *   --seed N              seed of the simulated players' choices
 *   --chaos false         no random disconnects
 *   --stall MS            fail after this long without progress (default 45000)
 *   --verbose             list every server error seen
 *
 * At the end it prints how many hands of each game were played. Exits
 * non-zero if any invariant is violated, the server reports an unexpected
 * error, or the game stops making progress.
 */
const args = Object.fromEntries(
  process.argv.slice(2).reduce((pairs, arg, i, all) => {
    if (arg.startsWith('--')) pairs.push([arg.slice(2), all[i + 1]?.startsWith('--') || all[i + 1] === undefined ? 'true' : all[i + 1]]);
    return pairs;
  }, []),
);

const SERVER = (args.server ?? 'http://localhost:8787').replace(/\/+$/, '');
const PLAYERS = Number(args.players ?? 4);
const HANDS = Number(args.hands ?? 15);
const BOTS = Number(args.bots ?? 0);
const CHAOS = args.chaos !== 'false';
const STALL_MS = Number(args.stall ?? 45_000);
const ALL_VARIANTS = ['holdem', 'omaha', 'crazyPineapple', 'redRiver', 'irish', 'faceUp', 'hollywood', 'pineapple', 'lazyPineapple', 'bigO', 'shortDeck', 'doubleBoard'];
/** Hole cards dealt and cards turned face up per game, to check the views against. */
const HOLE_CARDS = { holdem: 2, omaha: 4, crazyPineapple: 3, redRiver: 2, irish: 4, faceUp: 2, hollywood: 2, pineapple: 3, lazyPineapple: 3, bigO: 5, shortDeck: 2, doubleBoard: 2 };
const EXPOSED = { faceUp: 1 };
const VARIANTS = !args.variants || args.variants === 'true' ? ['holdem'] : args.variants === 'all' ? ALL_VARIANTS : args.variants.split(',').map((v) => v.trim());
for (const v of VARIANTS) {
  if (!ALL_VARIANTS.includes(v)) {
    console.error(`Unknown game "${v}". Known: ${ALL_VARIANTS.join(', ')}, or all.`);
    process.exit(2);
  }
}
const VARIANT_HANDS = Number(args['variant-hands'] ?? 0);
const BET_LIMIT = args['bet-limit'] ?? 'noLimit';
if (BET_LIMIT !== 'noLimit' && BET_LIMIT !== 'potLimit') {
  console.error('--bet-limit must be noLimit or potLimit');
  process.exit(2);
}
const SETTINGS = args.settings ? JSON.parse(args.settings) : {};

const failures = [];
const fail = (message) => {
  failures.push(message);
  console.error(`✗ ${message}`);
};

let seed = Number(args.seed ?? 12345);
const rand = () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 0x1_0000_0000;
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
/** Wait until `test()` holds, for at most `ms`: a far-away server answers later than a local one. */
async function until(test, ms = 8000) {
  const end = Date.now() + ms;
  while (!test() && Date.now() < end) await sleep(50);
}

class Client {
  constructor(name, code) {
    this.name = name;
    this.code = code;
    this.token = `sim-${name}-${Math.random().toString(36).slice(2)}-${Date.now()}`;
    this.view = null;
    this.actedSeq = '';
    this.chosen = '';
    this.errors = [];
    this.socket = null;
    this.welcomes = 0;
    this.restocked = new Map();
    this.restocks = 0;
  }

  connect() {
    return new Promise((resolve, reject) => {
      const url = `${SERVER.replace(/^http/, 'ws')}/api/rooms/${this.code}/ws`;
      const socket = new WebSocket(url);
      this.socket = socket;
      const timer = setTimeout(() => reject(new Error(`${this.name}: no welcome within 10s`)), 10_000);
      socket.onopen = () => socket.send(JSON.stringify({ type: "hello", protocol: 3, token: this.token, name: this.name }));
      socket.onmessage = (event) => {
        if (event.data === 'pong') return;
        const message = JSON.parse(event.data);
        if ('log' in message) fail(`${this.name}: ${message.type} still carries a log`);
        if (message.type === 'welcome') {
          this.welcomes += 1;
          clearTimeout(timer);
          this.onView(message.view);
          resolve();
        } else if (message.type === 'state') {
          this.onView(message.view);
        } else if (message.type === 'error') {
          this.errors.push(message);
          if (message.fatal) fail(`${this.name}: fatal error ${message.code}: ${message.message}`);
        }
      };
      socket.onerror = () => {};
    });
  }

  send(message) {
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(message));
  }

  drop() {
    this.socket?.close();
  }

  get me() {
    return this.view?.players.find((p) => p.id === this.view.you.playerId);
  }

  onView(view) {
    this.view = view;
    checkView(this, view);
    this.play(view);
  }

  play(view) {
    const you = view.you;
    const hand = view.hand;

    // Nobody rebuys by themselves: the host restocks busted players so the game keeps going.
    if (you.isHost && view.settings.rebuy === 'host' && view.phase !== 'ended') {
      for (const p of view.players) {
        if (p.status !== 'busted' || Date.now() - (this.restocked.get(p.id) ?? 0) < 1500) continue;
        this.restocked.set(p.id, Date.now());
        this.restocks += 1;
        this.send({ type: 'host', cmd: 'restock', playerId: p.id });
      }
    }
    if (you.mustVoteRit) this.send({ type: 'ritVote', agree: rand() < 0.7 });
    if (this.me?.status === 'away' && you.seat !== null) this.send({ type: 'away', away: false });
    if (hand && you.canShow && rand() < 0.05) {
      const held = you.shownCards.length;
      this.send({ type: 'show', cards: rand() < 0.5 || held === 0 ? 'all' : Math.floor(rand() * held) });
    }
    if (hand && you.mustChoose && this.chosen !== `${hand.n}:${you.mustChoose.kind}`) {
      this.chosen = `${hand.n}:${you.mustChoose.kind}`;
      const choice = randomChoice(view);
      setTimeout(() => this.send(choice), 30 + Math.floor(rand() * 400));
    }
    if (hand && you.canRabbit && rand() < 0.1) this.send({ type: 'rabbit' });

    if (!hand || !you.legal) return;
    const key = `${hand.n}:${hand.seq}`;
    if (this.actedSeq === key) return;
    this.actedSeq = key;

    const legal = you.legal;
    const roll = rand();
    let action;
    if (legal.canRaise && roll < 0.22) {
      const span = legal.maxRaiseTo - legal.minRaiseTo;
      const amount = rand() < 0.12 ? legal.maxRaiseTo : legal.minRaiseTo + Math.floor(span * rand() * rand() * 0.5);
      action = { action: 'raise', amount };
    } else if (legal.canCheck) {
      action = { action: 'check' };
    } else if (roll < 0.78) {
      action = { action: 'call' };
    } else {
      action = { action: 'fold' };
    }
    // A short human-ish pause, so pacing timers and reconnects get exercised.
    setTimeout(() => this.send({ type: 'act', hand: hand.n, seq: hand.seq, ...action }), 30 + Math.floor(rand() * 120));
  }
}

/** A valid `choose` message for `view.you.mustChoose`, picked at random. */
function randomChoice(view) {
  const ask = view.you.mustChoose;
  if (ask.kind === 'redraw') return { type: 'choose', hand: view.hand.n, redraw: rand() < 0.4 };
  const held = view.hand.seats.find((seat) => seat.seat === view.you.seat).cards.length;
  const indexes = Array.from({ length: held }, (_, i) => i);
  for (let i = indexes.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [indexes[i], indexes[j]] = [indexes[j], indexes[i]];
  }
  return { type: 'choose', hand: view.hand.n, cards: indexes.slice(0, ask.count) };
}

function checkView(client, view) {
  const where = `${client.name} hand ${view.hand?.n ?? '-'}`;
  if ('rebuyRequests' in view || 'canRebuy' in view.you) fail(`${where}: the view still has rebuy requests`);
  const sum = (items, pick) => items.reduce((total, item) => total + pick(item), 0);

  const net = sum(view.ledger, (row) => row.net);
  if (net !== 0) fail(`${where}: ledger nets sum to ${net}, expected 0`);
  for (const row of view.ledger) {
    if (row.net !== row.stack + row.cashOut - row.buyIn) fail(`${where}: ledger row for ${row.name} does not add up`);
    if (!Number.isInteger(row.stack) || row.stack < 0) fail(`${where}: bad ledger stack ${row.stack} for ${row.name}`);
  }
  for (const player of view.players) {
    if (!Number.isInteger(player.stack) || player.stack < 0) fail(`${where}: bad stack ${player.stack} for ${player.name}`);
  }

  const hand = view.hand;
  if (!hand) return;
  const live = hand.stage !== 'complete';
  const betsAndPots = sum(hand.pots, (pot) => pot.amount) + sum(hand.seats, (seat) => seat.bet);
  if (live && hand.totalPot !== betsAndPots) fail(`${where}: totalPot ${hand.totalPot} != pots + bets ${betsAndPots}`);

  const holeCards = HOLE_CARDS[hand.variant];
  if (!holeCards) fail(`${where}: unknown game ${hand.variant}`);
  for (const seat of hand.seats) {
    if (seat.cards && seat.cards.length > holeCards) fail(`${where}: seat ${seat.seat} holds ${seat.cards.length} cards in ${hand.variant}`);
    const mine = seat.seat === view.you.seat;
    if (mine) {
      if (seat.cards && !seat.folded && seat.cards.some((card) => card === null)) fail(`${where}: cannot see own cards`);
      if (seat.cards && view.you.shownCards.length !== seat.cards.length) fail(`${where}: shownCards does not match the cards held`);
      continue;
    }
    const visible = seat.cards?.filter((card) => card !== null).length ?? 0;
    if (visible > (EXPOSED[hand.variant] ?? 0) && (hand.stage === 'betting' || hand.stage === 'choice')) {
      fail(`${where}: sees ${visible} of seat ${seat.seat}'s cards during ${hand.stage}`);
    }
  }
  if (hand.stage === 'choice') {
    if (!hand.choice) fail(`${where}: a choice stage without a choice`);
    const pending = hand.choice?.pending.includes(view.you.seat) ?? false;
    if (pending !== (view.you.mustChoose !== null)) fail(`${where}: mustChoose disagrees with choice.pending`);
  } else if (view.you.mustChoose) fail(`${where}: mustChoose outside a choice stage`);

  if (hand.toAct !== null && hand.stage === 'betting') {
    const actor = hand.seats.find((seat) => seat.seat === hand.toAct);
    if (!actor || actor.folded || actor.allIn) fail(`${where}: toAct ${hand.toAct} is not a live player`);
  }
  if (view.you.legal) {
    if (hand.toAct !== view.you.seat) fail(`${where}: has legal actions but it is not their turn`);
    const legal = view.you.legal;
    if (legal.canRaise && legal.minRaiseTo > legal.maxRaiseTo) fail(`${where}: minRaiseTo above maxRaiseTo`);
    if (legal.callAmount < 0) fail(`${where}: negative call amount`);
  }
  if (hand.stage === 'complete' && hand.results) {
    const awarded = sum(hand.results, (result) => sum(result.winners, (winner) => winner.amount));
    const won = sum(hand.seats, (seat) => seat.won);
    if (awarded !== won) fail(`${where}: results award ${awarded} but seats won ${won}`);
  }
}

async function main() {
  console.log(`Server ${SERVER} · ${PLAYERS} players · ${BOTS} bots · ${HANDS} hands · ${VARIANTS.join(', ')} · ${BET_LIMIT}`);

  const hostToken = `sim-host-${Math.random().toString(36).slice(2)}-${Date.now()}`;
  const res = await fetch(`${SERVER}/api/rooms`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      token: hostToken,
      name: 'P1',
      settings: {
        nextHandDelaySec: 1,
        turnTimeSec: 10,
        startingStack: 1000,
        runItTwice: 'ask',
        variants: VARIANTS,
        variantHands: VARIANT_HANDS,
        betLimit: BET_LIMIT,
        ...SETTINGS,
      },
    }),
  });
  if (!res.ok) throw new Error(`create room failed: ${res.status} ${await res.text()}`);
  const { code } = await res.json();
  console.log(`Room ${code}`);

  const info = await (await fetch(`${SERVER}/api/rooms/${code}`)).json();
  if (!info.exists) fail('room info says the new room does not exist');
  const missing = await (await fetch(`${SERVER}/api/rooms/ZZZZZZ`)).json();
  if (missing.exists) fail('room info says a made-up room exists');

  const clients = [];
  for (let i = 0; i < PLAYERS; i++) {
    const client = new Client(`P${i + 1}`, code);
    if (i === 0) client.token = hostToken;
    clients.push(client);
    await client.connect();
  }
  const host = clients[0];
  if (!host.view.you.isHost) fail('creator is not the host');

  // The sockets race each other: the people sit down before the bots take the free seats.
  const seatedNow = () => host.view.seats.filter(Boolean).length;
  clients.forEach((client, i) => client.send({ type: 'sit', seat: i }));
  await until(() => seatedNow() === PLAYERS);
  for (let i = 0; i < BOTS; i++) host.send({ type: 'host', cmd: 'addBot', level: ['easy', 'medium', 'hard'][i % 3] });
  await until(() => seatedNow() === PLAYERS + BOTS);
  const seated = seatedNow();
  if (seated !== PLAYERS + BOTS) fail(`expected ${PLAYERS + BOTS} seated, saw ${seated}`);

  // A non-host must not be able to run host commands.
  if (clients[1]) {
    clients[1].send({ type: 'host', cmd: 'start' });
    await until(() => clients[1].errors.some((error) => error.code === 'not_host'));
    if (clients[1].view.phase !== 'lobby') fail('a non-host started the game');
    if (!clients[1].errors.some((error) => error.code === 'not_host')) fail('a non-host command was not refused with not_host');
    clients[1].errors = [];
  }

  host.send({ type: 'host', cmd: 'start' });

  let lastProgress = Date.now();
  let lastSeen = '';
  let chaosAt = Date.now() + 4000;
  const games = new Map();
  while (host.view.handCount < HANDS && failures.length === 0) {
    await sleep(100);
    const hand = host.view.hand;
    if (hand && !games.has(hand.n)) games.set(hand.n, hand.variant);
    const marker = `${host.view.phase}:${host.view.handCount}:${hand?.n}:${hand?.seq}:${hand?.stage}:${hand?.boards.flat().length}`;
    if (marker !== lastSeen) {
      lastSeen = marker;
      lastProgress = Date.now();
    } else if (Date.now() - lastProgress > STALL_MS) {
      fail(`no progress for ${STALL_MS / 1000}s at ${marker} (toAct seat ${hand?.toAct})`);
      break;
    }
    if (host.view.phase === 'ended') break;

    if (CHAOS && clients.length > 2 && Date.now() > chaosAt) {
      chaosAt = Date.now() + 3000 + Math.floor(rand() * 4000);
      const victim = clients[1 + Math.floor(rand() * (clients.length - 1))];
      victim.drop();
      setTimeout(() => victim.connect().catch((error) => fail(String(error))), 200 + Math.floor(rand() * 1500));
    }
  }

  await sleep(300);
  const unexpected = clients.flatMap((client) =>
    client.errors
      // Racing a timeout or a reconnect can legitimately produce these.
      .filter((error) => !['not_your_turn', 'illegal_action', 'not_allowed'].includes(error.code))
      .map((error) => `${client.name}: ${error.code} ${error.message}`),
  );
  for (const message of new Set(unexpected)) fail(`unexpected server error → ${message}`);

  const tolerated = clients.reduce((total, client) => total + client.errors.length, 0) - unexpected.length;
  const byKind = {};
  for (const client of clients) {
    for (const error of client.errors) byKind[`${error.code}: ${error.message}`] = (byKind[`${error.code}: ${error.message}`] ?? 0) + 1;
  }
  if (args.verbose) console.log('Server errors seen:', byKind);
  console.log(
    `Played ${host.view.handCount} hands, phase ${host.view.phase}, level ${host.view.blinds.level} (${host.view.blinds.sb}/${host.view.blinds.bb}), tolerated race errors: ${tolerated}`,
  );
  console.log(`Restocks sent by the host: ${host.restocks}`);
  const perGame = {};
  for (const [n, variant] of games) if (n <= host.view.handCount) perGame[variant] = (perGame[variant] ?? 0) + 1;
  console.log('Hands per game:', Object.entries(perGame).map(([variant, count]) => `${variant} ${count}`).join(', '));
  const total = host.view.ledger.reduce((sum, row) => sum + row.stack, 0);
  const funded = host.view.ledger.reduce((sum, row) => sum + row.buyIn - row.cashOut, 0);
  if (total !== funded) fail(`chips not conserved: ${total} on the table, ${funded} bought in`);
  console.log('Stacks:', host.view.ledger.map((row) => `${row.name} ${row.stack} (${row.net >= 0 ? '+' : ''}${row.net})`).join(', '));

  for (const client of clients) client.drop();
  if (failures.length > 0) {
    console.error(`\n${failures.length} failure(s)`);
    process.exit(1);
  }
  console.log('✓ simulation passed');
  process.exit(0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
