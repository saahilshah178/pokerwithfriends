#!/usr/bin/env node
/**
 * Plays a real game against a running room server over WebSockets, with
 * several simulated players taking random legal actions, and checks the
 * server's output for consistency on every message.
 *
 *   node scripts/sim.mjs --server http://localhost:8787 --players 5 --hands 20 --bots 1
 *
 * Exits non-zero if any invariant is violated, the server reports an
 * unexpected error, or the game stops making progress.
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

class Client {
  constructor(name, code) {
    this.name = name;
    this.code = code;
    this.token = `sim-${name}-${Math.random().toString(36).slice(2)}-${Date.now()}`;
    this.view = null;
    this.actedSeq = '';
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
      socket.onopen = () => socket.send(JSON.stringify({ type: "hello", protocol: 2, token: this.token, name: this.name }));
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
    if (hand && you.canShow && rand() < 0.05) this.send({ type: 'show', cards: 'both' });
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

  for (const seat of hand.seats) {
    const mine = seat.seat === view.you.seat;
    if (mine) {
      if (seat.cards && !seat.folded && seat.cards.some((card) => card === null)) fail(`${where}: cannot see own cards`);
      continue;
    }
    const visible = seat.cards?.some((card) => card !== null) ?? false;
    if (visible && hand.stage === 'betting') fail(`${where}: sees seat ${seat.seat}'s cards during betting`);
  }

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
  console.log(`Server ${SERVER} · ${PLAYERS} players · ${BOTS} bots · ${HANDS} hands`);

  const hostToken = `sim-host-${Math.random().toString(36).slice(2)}-${Date.now()}`;
  const res = await fetch(`${SERVER}/api/rooms`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      token: hostToken,
      name: 'P1',
      settings: { nextHandDelaySec: 1, turnTimeSec: 10, startingStack: 1000, runItTwice: 'ask', ...SETTINGS },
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

  clients.forEach((client, i) => client.send({ type: 'sit', seat: i }));
  for (let i = 0; i < BOTS; i++) host.send({ type: 'host', cmd: 'addBot', level: ['easy', 'medium', 'hard'][i % 3] });
  await sleep(500);
  const seated = host.view.seats.filter(Boolean).length;
  if (seated !== PLAYERS + BOTS) fail(`expected ${PLAYERS + BOTS} seated, saw ${seated}`);

  // A non-host must not be able to run host commands.
  if (clients[1]) {
    clients[1].send({ type: 'host', cmd: 'start' });
    await sleep(300);
    if (clients[1].view.phase !== 'lobby') fail('a non-host started the game');
    if (!clients[1].errors.some((error) => error.code === 'not_host')) fail('a non-host command was not refused with not_host');
    clients[1].errors = [];
  }

  host.send({ type: 'host', cmd: 'start' });

  let lastProgress = Date.now();
  let lastSeen = '';
  let chaosAt = Date.now() + 4000;
  while (host.view.handCount < HANDS && failures.length === 0) {
    await sleep(100);
    const hand = host.view.hand;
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
