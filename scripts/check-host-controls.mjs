#!/usr/bin/env node
/**
 * Checks the host-control features end to end against a running room server:
 * host-only settings, starting stack, the per-turn timer, time chips, blinds
 * that keep increasing after a set number of hands, the choice of game for a
 * number of hands, host restocks, fixed names, and the stats / hand-history
 * switches.
 *
 *   node scripts/check-host-controls.mjs --server http://localhost:8787
 */
const serverArg = process.argv.indexOf('--server');
const SERVER = (serverArg > 0 ? process.argv[serverArg + 1] : 'http://localhost:8787').replace(/\/+$/, '');

const failures = [];
const check = (ok, message) => {
  console.log(`${ok ? '✓' : '✗'} ${message}`);
  if (!ok) failures.push(message);
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

class Client {
  constructor(name, code, token) {
    this.name = name;
    this.code = code;
    this.token = token ?? `check-${name}-${Math.random().toString(36).slice(2)}-${Date.now()}`;
    this.view = null;
    this.errors = [];
    this.events = [];
    this.chats = [];
    this.raw = [];
    this.notices = [];
    this.autoplay = true;
    this.acted = '';
  }

  connect() {
    return new Promise((resolve, reject) => {
      const socket = new WebSocket(`${SERVER.replace(/^http/, 'ws')}/api/rooms/${this.code}/ws`);
      this.socket = socket;
      const timer = setTimeout(() => reject(new Error(`${this.name}: no welcome`)), 10_000);
      socket.onopen = () => socket.send(JSON.stringify({ type: "hello", protocol: 3, token: this.token, name: this.name }));
      socket.onmessage = (event) => {
        const message = JSON.parse(event.data);
        if (message.type === 'welcome') {
          clearTimeout(timer);
          this.view = message.view;
          resolve();
        } else if (message.type === 'state') {
          this.view = message.view;
          this.events.push(...message.events);
          for (const e of message.events) if (e.t === 'notice') this.notices.push(e.text);
          this.onState();
        } else if (message.type === 'error') {
          this.errors.push(message.code);
        } else if (message.type === 'chat') {
          this.chats.push(message.message);
        }
        this.raw.push(event.data);
      };
    });
  }

  send(message) {
    this.socket.send(JSON.stringify(message));
  }

  get me() {
    return this.view.players.find((p) => p.id === this.view.you.playerId);
  }

  /** Passive play so hands finish quickly: check when free, otherwise call; answer any choice at random. */
  onState() {
    const { hand, you } = this.view;
    if (!this.autoplay || !hand) return;
    if (you.mustChoose && this.chosen !== `${hand.n}:${you.mustChoose.kind}`) {
      this.chosen = `${hand.n}:${you.mustChoose.kind}`;
      this.send(randomChoice(this.view));
    }
    if (!you.legal) return;
    const key = `${hand.n}:${hand.seq}`;
    if (this.acted === key) return;
    this.acted = key;
    this.send({ type: 'act', hand: hand.n, seq: hand.seq, action: you.legal.canCheck ? 'check' : 'call' });
  }
}

/** A valid `choose` message for `view.you.mustChoose`, picked at random. */
function randomChoice(view) {
  const ask = view.you.mustChoose;
  if (ask.kind === 'redraw') return { type: 'choose', hand: view.hand.n, redraw: Math.random() < 0.5 };
  const held = view.hand.seats.find((seat) => seat.seat === view.you.seat).cards.length;
  const indexes = Array.from({ length: held }, (_, i) => i).sort(() => Math.random() - 0.5);
  return { type: 'choose', hand: view.hand.n, cards: indexes.slice(0, ask.count) };
}

async function until(predicate, what, timeoutMs = 20_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return true;
    await sleep(40);
  }
  check(false, `timed out waiting for: ${what}`);
  return false;
}

async function main() {
  const hostToken = `check-host-${Math.random().toString(36).slice(2)}-${Date.now()}`;
  const settings = {
    startingStack: 500,
    smallBlind: 5,
    bigBlind: 10,
    blindSchedule: { mode: 'hands', interval: 2, multiplier: 2, levels: [] },
    turnTimeSec: 6,
    timeChips: 2,
    timeChipSec: 7,
    nextHandDelaySec: 1,
    awayAfterTimeouts: 0,
  };
  const created = await fetch(`${SERVER}/api/rooms`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ token: hostToken, name: 'Host', settings }),
  });
  const { code } = await created.json();
  console.log(`Room ${code} on ${SERVER}\n`);

  const host = new Client('Host', code, hostToken);
  const guest = new Client('Guest', code);
  await host.connect();
  await guest.connect();

  // ── Host-only settings ──
  check(host.view.you.isHost && !guest.view.you.isHost, 'the creator is the host and the guest is not');
  check(host.view.settings.startingStack === 500 && host.view.settings.turnTimeSec === 6, 'settings chosen at creation are in force');
  guest.send({ type: 'host', cmd: 'updateSettings', patch: { startingStack: 999_999, bigBlind: 1000 } });
  guest.send({ type: 'host', cmd: 'setStack', playerId: guest.view.you.playerId, stack: 999_999 });
  guest.send({ type: 'host', cmd: 'setBlindLevel', level: 9 });
  await sleep(400);
  check(guest.errors.filter((e) => e === 'not_host').length === 3, 'a player changing settings, stacks or blinds is refused');
  check(host.view.settings.startingStack === 500 && host.view.settings.bigBlind === 10, 'and nothing changed');

  // ── Starting stack ──
  host.send({ type: 'sit', seat: 0 });
  guest.send({ type: 'sit', seat: 1 });
  await until(() => host.view.seats.filter(Boolean).length === 2, 'both seated');
  check(host.me.stack === 500 && guest.me.stack === 500, 'everyone sits down with the starting stack the host set (500)');
  host.send({ type: 'host', cmd: 'updateSettings', patch: { startingStack: 800 } });
  await until(() => host.me.stack === 800, 'lobby stack update');
  check(host.me.stack === 800 && guest.me.stack === 800, 'changing the starting stack before the game updates seated players (800)');
  check(host.me.timeChips === 2 && guest.me.timeChips === 2, 'each player has 2 time chips');

  // ── Turn timer and time chips ──
  host.autoplay = false;
  guest.autoplay = false;
  host.send({ type: 'host', cmd: 'start' });
  await until(() => host.view.hand?.toAct != null, 'first hand to start');
  check(host.view.blinds.level === 1 && host.view.hand.sb === 5 && host.view.hand.bb === 10, 'hand 1 is played at level 1 blinds 5/10');
  check(host.view.blinds.next?.bb === 20 && host.view.blinds.remaining?.unit === 'hands', 'the next level (10/20) and hands remaining are announced');

  const actor = host.view.hand.toAct === host.view.you.seat ? host : guest;
  const other = actor === host ? guest : host;
  const hand = () => actor.view.hand;
  const left = () => hand().actionDeadline - actor.view.serverNow;
  check(Math.abs(left() - 6000) < 1500 && hand().actionTotalMs === 6000, `the turn timer gives the host's 6 seconds (${left()}ms left)`);

  other.send({ type: 'timeChip' });
  await sleep(300);
  check(other.me.timeChips === 2 && other.errors.length > 0, 'a time chip cannot be played out of turn');

  const before = hand().actionDeadline;
  actor.send({ type: 'timeChip' });
  await until(() => actor.me.timeChips === 1, 'first time chip');
  check(hand().actionDeadline - before === 7000 && hand().actionTotalMs === 13_000, "a time chip adds the host's 7 seconds");
  actor.send({ type: 'timeChip' });
  await until(() => actor.me.timeChips === 0, 'second time chip');
  check(hand().actionDeadline - before === 14_000, 'the second time chip adds 7 more');
  const errorsBefore = actor.errors.length;
  actor.send({ type: 'timeChip' });
  await sleep(300);
  check(actor.me.timeChips === 0 && actor.errors.length > errorsBefore, 'there is no third time chip');

  // Host shortens the timer; it must apply from the next decision, not this one.
  host.send({ type: 'host', cmd: 'updateSettings', patch: { turnTimeSec: 5, timeChipSec: 9 } });
  await until(() => host.view.settings.turnTimeSec === 5, 'timer setting change');

  // Finish the hand passively, then let one decision time out.
  host.autoplay = true;
  guest.autoplay = true;
  host.onState();
  guest.onState();
  await until(() => host.view.handCount >= 1, 'hand 1 to finish');
  host.autoplay = false;
  guest.autoplay = false;
  await until(() => host.view.hand?.n === 2 && host.view.hand.toAct != null, 'hand 2 to start');
  const slow = host.view.hand.toAct === host.view.you.seat ? host : guest;
  check(slow.view.hand.actionTotalMs === 5000, 'the new 5 second timer applies from the next hand');
  host.events = [];
  await until(() => host.events.some((e) => e.t === 'action' && e.auto), 'the timer to run out', 9000);
  const auto = host.events.find((e) => e.t === 'action' && e.auto);
  check(auto && (auto.action === 'fold' || auto.action === 'check'), `running out of time auto-${auto?.action}s`);

  host.autoplay = true;
  guest.autoplay = true;
  host.onState();
  guest.onState();

  // ── Blinds keep increasing every 2 hands ──
  const seen = new Map();
  const restocked = new Map();
  const start = Date.now();
  while (host.view.handCount < 8 && Date.now() - start < 120_000 && host.view.phase === 'running') {
    const h = host.view.hand;
    if (h && !seen.has(h.n)) seen.set(h.n, `${h.sb}/${h.bb}`);
    // Nobody rebuys by themselves: the host restocks whoever busts so the game goes on.
    for (const p of host.view.players) {
      if (p.status === 'busted' && Date.now() - (restocked.get(p.id) ?? 0) > 1500) {
        restocked.set(p.id, Date.now());
        host.send({ type: 'host', cmd: 'restock', playerId: p.id });
      }
    }
    await sleep(50);
  }
  const blindsByHand = [...seen.entries()].sort((a, b) => a[0] - b[0]);
  console.log('  blinds by hand:', blindsByHand.map(([n, b]) => `#${n} ${b}`).join(', '));
  const expected = { 1: '5/10', 2: '5/10', 3: '10/20', 4: '10/20', 5: '20/40', 6: '20/40', 7: '40/80', 8: '40/80' };
  const wrong = blindsByHand.filter(([n, b]) => expected[n] && expected[n] !== b);
  check(blindsByHand.length >= 6 && wrong.length === 0, 'blinds double every 2 hands: 5/10 → 10/20 → 20/40 → 40/80');
  check(actor.me.timeChips === 0, 'used time chips are not refilled in later hands');
  check(host.view.ledger.reduce((total, row) => total + row.net, 0) === 0, 'the ledger balances to zero');

  // ── Host can jump blinds manually ──
  host.send({ type: 'host', cmd: 'setBlindLevel', level: 1 });
  await until(() => host.view.blinds.level === 1, 'manual blind level change');
  check(host.view.blinds.sb === 5 && host.view.blinds.bb === 10, 'the host can set the blind level by hand');

  // ── Another game for a number of hands, then back to no-limit Hold'em ──
  const restockAll = () => {
    for (const p of host.view.players) if (p.status === 'busted') host.send({ type: 'host', cmd: 'restock', playerId: p.id });
  };
  host.notices = [];
  host.send({ type: 'host', cmd: 'updateSettings', patch: { variants: ['omaha'], variantHands: 1, betLimit: 'potLimit' } });
  await until(() => host.view.variant.next === 'omaha', 'the game change');
  check(host.view.variant.handsLeft === 1, 'the next hand is announced as the only hand of Omaha');
  check(host.notices.some((n) => n.includes('game Texas Hold’em → Omaha for the next hand')), `everyone is told (${host.notices.join(' | ')})`);
  await until(() => (restockAll(), guest.view.hand?.variant === 'omaha'), 'an Omaha hand', 30_000);
  const omaha = guest.view.hand;
  check(omaha.betLimit === 'potLimit' && omaha.seats.find((s) => s.seat === guest.view.you.seat).cards.length === 4, 'it is dealt pot-limit with four hole cards');
  check(
    guest.view.settings.variants.join() === 'holdem' && guest.view.settings.betLimit === 'noLimit' && guest.view.variant.handsLeft === null,
    'while it is played the settings already say no-limit Hold’em',
  );
  check(host.notices.includes('Last hand of Omaha. The next hand is no-limit Texas Hold’em.'), 'and everyone is told');
  await until(() => (restockAll(), guest.view.hand?.n > omaha.n), 'the hand after', 30_000);
  check(guest.view.hand.variant === 'holdem' && guest.view.hand.betLimit === 'noLimit', 'the next hand is no-limit Hold’em');
  host.send({ type: 'host', cmd: 'updateSettings', patch: { variants: ['faceUp'], variantHands: 1 } });
  await until(() => (restockAll(), guest.view.hand?.variant === 'faceUp' && guest.view.hand.stage === 'betting'), 'a Face-Up hand to start betting', 30_000);
  const up = guest.view.hand.seats.find((s) => s.seat !== guest.view.you.seat);
  check(up.cards.filter((card) => card !== null).length === 1, 'in Face-Up Hold’em one of the other player’s cards is face up');
  await until(() => (restockAll(), guest.view.hand?.variant === 'holdem'), 'back to Hold’em', 30_000);

  // ── Restocks: only the host, only for a busted player ──
  host.send({ type: 'host', cmd: 'stopAfterHand', value: true });
  await until(() => host.view.phase === 'paused' && (!host.view.hand || host.view.hand.stage === 'complete'), 'the game to pause');
  for (const p of host.view.players) if (p.status === 'busted') host.send({ type: 'host', cmd: 'restock', playerId: p.id });
  await until(() => host.view.players.every((p) => p.status !== 'busted'), 'leftover busts restocked');
  host.send({ type: 'host', cmd: 'setStack', playerId: guest.view.you.playerId, stack: 0 });
  await until(() => guest.me.status === 'busted', 'the guest to be busted');
  check(guest.me.status === 'busted' && guest.me.seat === 1, 'a busted player keeps their seat with status busted');
  const guestErrors = guest.errors.length;
  guest.send({ type: 'host', cmd: 'restock', playerId: guest.view.you.playerId });
  await sleep(400);
  check(guest.errors.slice(guestErrors).join() === 'not_host', `a guest cannot restock (${guest.errors.slice(guestErrors).join()})`);
  check(guest.me.stack === 0, 'and gets no chips');
  const amount = host.view.settings.rebuyAmount;
  const rowBefore = host.view.ledger.find((r) => r.playerId === guest.view.you.playerId);
  host.notices = [];
  host.send({ type: 'host', cmd: 'restock', playerId: guest.view.you.playerId });
  await until(() => guest.me.stack === amount, 'the restock');
  const rowAfter = host.view.ledger.find((r) => r.playerId === guest.view.you.playerId);
  check(guest.me.status === 'active' && guest.me.rebuys === rowBefore.rebuys + 1, `the host restocks a busted player with ${amount}`);
  check(rowAfter.buyIn === rowBefore.buyIn + amount, 'the restock is added to their buy-in');
  check(host.notices.includes(`Guest was restocked with ${amount.toLocaleString('en-US')}`), `everyone is told (${host.notices.join(' | ')})`);
  check(host.view.ledger.reduce((total, row) => total + row.net, 0) === 0, 'the ledger still balances to zero');
  host.send({ type: 'host', cmd: 'restock', playerId: guest.view.you.playerId });
  await sleep(300);
  check(host.errors.at(-1) === 'not_allowed', 'a player with chips cannot be restocked');

  // ── Names cannot be changed ──
  // The only way left to try: a hello from the same device with another name.
  const renamer = new Client('Renamed', code, guest.token);
  await renamer.connect();
  await sleep(400);
  check(renamer.view.you.playerId === guest.view.you.playerId, 'a second tab is the same player');
  check(guest.me.name === 'Guest' && host.view.players.every((p) => p.name !== 'Renamed'), 'a rename attempt changes nothing');
  renamer.socket.close();

  // ── Stats and hand history can be turned off ──
  check(Object.keys(host.view.stats).length > 0, 'stats are shown by default');
  host.send({ type: 'host', cmd: 'updateSettings', patch: { stats: false, handHistory: false } });
  await until(() => host.view.settings.stats === false && host.view.settings.handHistory === false, 'stats and history off');
  check(Object.keys(guest.view.stats).length === 0, 'with stats off view.stats is empty');
  const historyErrors = guest.errors.length;
  guest.send({ type: 'getHands' });
  await sleep(400);
  check(guest.errors.slice(historyErrors).includes('not_allowed'), 'with hand history off getHands is refused');

  // ── Whispers reach only the two people involved ──
  const third = new Client('Third', code);
  await third.connect();
  const secret = `psst ${Math.random().toString(36).slice(2)}`;
  const hostId = host.view.you.playerId;
  const guestId = guest.view.you.playerId;
  guest.send({ type: 'chat', text: `hello table ${secret.slice(5)}` });
  guest.send({ type: 'chat', text: secret, to: third.view.you.playerId });
  await until(() => third.chats.some((m) => m.text === secret), 'the whisper to arrive');
  await sleep(400);
  const whisper = third.chats.find((m) => m.text === secret);
  check(whisper?.to?.playerId === third.view.you.playerId && whisper.playerId === guestId, 'a whisper reaches the player it was sent to');
  check(guest.chats.some((m) => m.text === secret), 'and is echoed to the sender');
  check(host.chats.some((m) => m.text.startsWith('hello table')), 'table chat still reaches everyone');
  check(!host.raw.some((frame) => frame.includes(secret)), 'nothing the host receives contains the whisper, not even as the host');
  const lurker = new Client('Lurker', code);
  await lurker.connect();
  check(!lurker.raw.some((frame) => frame.includes(secret)), 'someone who joins later does not get it in the chat history');
  const thirdAgain = new Client('Third', code, third.token);
  await thirdAgain.connect();
  check(thirdAgain.raw.some((frame) => frame.includes(secret)), 'the recipient still has it after reconnecting');
  const refusedBefore = guest.errors.length;
  guest.send({ type: 'chat', text: 'to myself', to: guestId });
  guest.send({ type: 'chat', text: 'to nobody', to: 'p_does_not_exist' });
  await sleep(400);
  check(guest.errors.length - refusedBefore === 2, 'whispers to yourself or to nobody are refused');
  await sleep(5200); // let the chat rate limit clear so the next refusal is about the setting
  host.send({ type: 'host', cmd: 'updateSettings', patch: { whispers: false } });
  await until(() => guest.view.settings.whispers === false, 'whispers off');
  const offBefore = guest.errors.length;
  guest.send({ type: 'chat', text: 'still there?', to: hostId });
  await sleep(400);
  check(guest.errors.slice(offBefore).includes('not_allowed') && !host.chats.some((m) => m.text === 'still there?'), 'the host can turn whispers off');
  for (const extra of [third, lurker, thirdAgain]) extra.socket.close();

  host.socket.close();
  guest.socket.close();
  console.log(failures.length === 0 ? '\n✓ all host-control checks passed' : `\n${failures.length} check(s) failed`);
  process.exit(failures.length === 0 ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
