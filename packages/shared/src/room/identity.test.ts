import { describe, expect, it } from 'vitest';
import { MAX_NAME_LENGTH, PROTOCOL_VERSION } from '../protocol';
import { Harness, HOST_TOKEN, setupTable } from './testkit';

describe('hello and identity', () => {
  it('ignores everything before hello and sends nothing to a silent socket', () => {
    const h = new Harness();
    h.open('x');
    h.send('x', { type: 'sit', seat: 0 });
    h.send('x', { type: 'chat', text: 'hi' });
    h.send('x', 'garbage');
    expect(h.messages('x')).toEqual([]);
    // A silent socket gets no broadcasts either.
    h.connect('h', HOST_TOKEN, 'Host');
    h.send('h', { type: 'sit', seat: 0 });
    expect(h.messages('x')).toEqual([]);
    expect(h.state.players).toHaveLength(1);
  });

  it('wrong protocol is a fatal error that closes the socket', () => {
    const h = new Harness();
    h.connect('x', 'some-token-123', 'X', PROTOCOL_VERSION + 1);
    expect(h.messages('x')).toEqual([expect.objectContaining({ type: 'error', code: 'bad_protocol', fatal: true })]);
    expect(h.closed.has('x')).toBe(true);
    expect(h.state.conns).toHaveLength(0);
  });

  it('a bad token is a non-fatal bad_request', () => {
    const h = new Harness();
    h.connect('x', 'short', 'X');
    expect(h.errors('x')[0]).toMatchObject({ code: 'bad_request', fatal: false });
    expect(h.closed.has('x')).toBe(false);
  });

  it('new token makes a spectator; known token is the same player again (host role, seat and stack intact)', () => {
    const h = new Harness({ hostName: 'Hosty' });
    h.connect('h', HOST_TOKEN, '');
    const welcome = h.last('h', 'welcome')!;
    expect(welcome.view.you.isHost).toBe(true);
    expect(welcome.view.players.find((p) => p.id === welcome.view.you.playerId)?.name).toBe('Hosty');
    expect(welcome.log.map((e) => e.text)).toContain('Hosty created the room');

    h.connect('a', 'alice-token-1', '  Alice \n  Smith  ');
    const a = h.view('a');
    expect(a.you).toMatchObject({ isHost: false, seat: null });
    expect(a.players.find((p) => p.id === a.you.playerId)).toMatchObject({ name: 'Alice Smith', seat: null, status: 'active' });
    // Everyone else is told via state.
    expect(h.last('h', 'state')!.view.players.map((p) => p.name)).toContain('Alice Smith');

    h.send('a', { type: 'sit', seat: 3 });
    const id = h.playerId('a');
    h.drop('a');
    expect(h.view('h').players.find((p) => p.id === id)?.connected).toBe(false);
    h.connect('a2', 'alice-token-1', '');
    expect(h.view('a2').you).toMatchObject({ playerId: id, seat: 3 });
    expect(h.view('a2').players.find((p) => p.id === id)).toMatchObject({ name: 'Alice Smith', stack: 2000, connected: true });

    h.drop('h');
    h.connect('h2', HOST_TOKEN, 'Renamed');
    expect(h.view('h2').you.isHost).toBe(true);
    expect(h.view('h2').players.find((p) => p.id === h.view('h2').you.playerId)?.name).toBe('Renamed');
  });

  it('falls back to "Player" and caps long names', () => {
    const h = new Harness();
    h.connect('a', 'alice-token-1', '   ');
    expect(h.view('a').players.find((p) => p.id === h.playerId('a'))?.name).toBe('Player');
    h.send('a', { type: 'setName', name: 'x'.repeat(100) });
    expect(h.view('a').players.find((p) => p.id === h.playerId('a'))?.name).toHaveLength(MAX_NAME_LENGTH);
    h.send('a', { type: 'setName', name: '  ' });
    expect(h.errors('a').at(-1)?.code).toBe('bad_request');
  });

  it('multi-tab: connected while at least one tab is open; a message from either tab acts for the player', () => {
    const h = setupTable({ others: 1 });
    h.connect('p1b', 'token-p1-xyz', '');
    const id = h.playerId('p1');
    expect(h.playerId('p1b')).toBe(id);
    h.drop('p1');
    expect(h.view('h').players.find((p) => p.id === id)?.connected).toBe(true);
    h.send('p1b', { type: 'away', away: true });
    expect(h.view('h').players.find((p) => p.id === id)?.status).toBe('away');
    h.drop('p1b');
    expect(h.view('h').players.find((p) => p.id === id)?.connected).toBe(false);
  });

  it('never sends a token to anyone', () => {
    const h = setupTable({ others: 2, start: true });
    h.tick(5000);
    const all = JSON.stringify([...h.inbox.values()]);
    expect(all).not.toContain(HOST_TOKEN);
    expect(all).not.toContain('token-p1-xyz');
  });

  it('drops spectators who never sat once their last connection closes, keeps those with a ledger row', () => {
    const h = setupTable({ others: 1 });
    h.connect('s', 'spectator-1', 'Watcher');
    const sid = h.playerId('s');
    h.drop('s');
    expect(h.state.players.some((p) => p.id === sid)).toBe(false);
    expect(h.view('h').players.some((p) => p.id === sid)).toBe(false);

    const pid = h.playerId('p1');
    h.send('p1', { type: 'stand' });
    h.drop('p1');
    expect(h.view('h').players.some((p) => p.id === pid)).toBe(false);
    expect(h.view('h').ledger.some((r) => r.playerId === pid)).toBe(true);
    // Coming back restores the same record and stack.
    h.connect('p1', 'token-p1-xyz', '');
    expect(h.playerId('p1')).toBe(pid);
    expect(h.view('p1').players.find((p) => p.id === pid)?.stack).toBe(2000);
  });

  it('syncConnections after a restore marks forgotten connections closed', () => {
    const h = setupTable({ others: 2 });
    const p2 = h.playerId('p2');
    h.live.delete('p2');
    h.room.syncConnections([...h.live.keys()], h.now);
    const out = h.room.takeOutgoing();
    expect(out.length).toBeGreaterThan(0);
    expect(h.state.conns.map((c) => c.id).sort()).toEqual(['h', 'p1']);
    const state = out.find((o) => o.connId === 'h')!.message;
    expect(state.type === 'state' && state.view.players.find((p) => p.id === p2)?.connected).toBe(false);
  });

  it('info() and lastActiveAt()', () => {
    const h = setupTable({ others: 2 });
    expect(h.room.info()).toEqual({ exists: true, phase: 'lobby', hostName: 'Host', seated: 3, maxSeats: 9 });
    const t = h.room.lastActiveAt();
    h.now += 5000;
    h.alarm();
    expect(h.room.lastActiveAt()).toBe(t);
    h.send('p1', { type: 'getLog' });
    expect(h.room.lastActiveAt()).toBe(h.now);
  });
});

describe('seats', () => {
  it('sit validates the seat and gives the starting stack and time chips once', () => {
    const h = setupTable({ others: 1, sit: false, settings: { startingStack: 1500, timeChips: 3 } });
    h.send('p1', { type: 'sit', seat: 9 });
    h.send('p1', { type: 'sit', seat: -1 });
    h.send('p1', { type: 'sit', seat: 1.5 });
    expect(h.errors('p1').map((e) => e.code)).toEqual(['bad_request', 'bad_request', 'bad_request']);
    h.send('h', { type: 'sit', seat: 2 });
    h.send('p1', { type: 'sit', seat: 2 });
    expect(h.errors('p1').at(-1)?.code).toBe('seat_taken');
    h.send('p1', { type: 'sit', seat: 4 });
    h.send('p1', { type: 'sit', seat: 5 });
    expect(h.errors('p1').at(-1)?.code).toBe('not_allowed');
    const me = () => h.view('p1').players.find((p) => p.id === h.playerId('p1'))!;
    expect(me()).toMatchObject({ seat: 4, stack: 1500, timeChips: 3 });
    expect(h.view('p1').ledger.find((r) => r.playerId === h.playerId('p1'))).toMatchObject({ buyIn: 1500, stack: 1500, net: 0 });
    h.send('p1', { type: 'stand' });
    h.send('p1', { type: 'sit', seat: 6 });
    expect(me()).toMatchObject({ seat: 6, stack: 1500 });
    expect(h.view('p1').ledger.find((r) => r.playerId === h.playerId('p1'))?.buyIn).toBe(1500);
    expect(h.last('p1', 'state')!.log.at(-1)?.text).toBe('P1 sat down in seat 7 with 1,500');
  });

  it('seat approval: requests, cancel, approve, deny, and requests for a taken seat are dropped', () => {
    const h = setupTable({ others: 3, sit: false, settings: { seatApproval: true } });
    h.send('h', { type: 'sit', seat: 0 }); // host sits directly
    expect(h.view('h').seats[0]).toBe(h.playerId('h'));
    h.send('p1', { type: 'sit', seat: 1 });
    h.send('p2', { type: 'sit', seat: 2 });
    h.send('p3', { type: 'sit', seat: 2 });
    let v = h.view('h');
    expect(v.seats[1]).toBeNull();
    expect(v.seatRequests.map((r) => [r.name, r.seat])).toEqual([
      ['P1', 1],
      ['P2', 2],
      ['P3', 2],
    ]);
    expect(h.view('p1').you.seatRequested).toBe(true);
    h.send('p1', { type: 'sit', seat: 5 }); // one request per player
    expect(h.view('h').seatRequests.filter((r) => r.playerId === h.playerId('p1'))).toEqual([
      { playerId: h.playerId('p1'), name: 'P1', seat: 5 },
    ]);
    h.send('p1', { type: 'cancelSit' });
    expect(h.view('p1').you.seatRequested).toBe(false);
    h.send('p1', { type: 'host', cmd: 'approveSeat', playerId: h.playerId('p2') });
    expect(h.errors('p1').at(-1)?.code).toBe('not_host');
    h.host({ cmd: 'approveSeat', playerId: h.playerId('p2') });
    v = h.view('h');
    expect(v.seats[2]).toBe(h.playerId('p2'));
    expect(v.seatRequests).toEqual([]); // P3's request for seat 2 was dropped
    h.send('p3', { type: 'sit', seat: 4 });
    h.host({ cmd: 'denySeat', playerId: h.playerId('p3') });
    expect(h.view('p3').you).toMatchObject({ seat: null, seatRequested: false });
    expect(h.last('h', 'state')!.log.at(-1)?.text).toBe("The host declined P3's seat request");
  });

  it('host-only commands are refused for everyone else', () => {
    const h = setupTable({ others: 1 });
    const cmds = [
      { cmd: 'start' },
      { cmd: 'pause' },
      { cmd: 'updateSettings', patch: { bigBlind: 100 } },
      { cmd: 'addBot', level: 'easy' },
      { cmd: 'kick', playerId: h.playerId('h') },
      { cmd: 'transferHost', playerId: h.playerId('p1') },
      { cmd: 'newGame' },
      { cmd: 'setStack', playerId: h.playerId('p1'), stack: 1 },
    ];
    for (const c of cmds) h.send('p1', { type: 'host', ...c });
    expect(h.errors('p1').map((e) => e.code)).toEqual(cmds.map(() => 'not_host'));
    expect(h.state.phase).toBe('lobby');
    expect(h.state.settings.bigBlind).toBe(20);
  });

  it('transferHost moves the role to a human, never a bot', () => {
    const h = setupTable({ others: 1 });
    h.host({ cmd: 'addBot', level: 'hard' });
    const bot = h.view('h').players.find((p) => p.isBot)!;
    h.host({ cmd: 'transferHost', playerId: bot.id });
    expect(h.errors('h').at(-1)?.code).toBe('not_allowed');
    h.host({ cmd: 'transferHost', playerId: h.playerId('p1') });
    expect(h.view('p1').you.isHost).toBe(true);
    expect(h.view('h').you.isHost).toBe(false);
    h.drop('p1');
    expect(h.view('h').hostId).toBe(h.playerId('p1')); // a disconnected host stays host
  });

  it('addBot: names from BOT_NAMES not in use, given seat or first empty, room_full when full', () => {
    const h = setupTable({ others: 0, settings: { maxSeats: 4 } });
    h.host({ cmd: 'addBot', level: 'easy' });
    h.host({ cmd: 'addBot', level: 'medium', seat: 3, name: 'Robo' });
    h.host({ cmd: 'addBot', level: 'hard' });
    h.host({ cmd: 'addBot', level: 'hard' });
    expect(h.errors('h').at(-1)?.code).toBe('room_full');
    h.host({ cmd: 'addBot', level: 'insane' });
    expect(h.errors('h').at(-1)?.code).toBe('bad_request');
    const v = h.view('h');
    const bots = v.players.filter((p) => p.isBot).sort((a, b) => a.seat! - b.seat!);
    expect(bots.map((b) => [b.name, b.seat, b.botLevel, b.stack])).toEqual([
      ['Ace Bot', 1, 'easy', 2000],
      ['Bluff Bot', 2, 'hard', 2000],
      ['Robo', 3, 'medium', 2000],
    ]);
    expect(v.ledger).toHaveLength(4);
  });
});

describe('garbage input', () => {
  const garbage: unknown[] = [
    null,
    undefined,
    0,
    -1,
    NaN,
    'x',
    '',
    [],
    [1, 2],
    {},
    { type: 1 },
    { type: null },
    { type: 'nope' },
    { type: '__proto__' },
    { type: 'constructor' },
    { type: 'toString' },
    { type: 'sit' },
    { type: 'sit', seat: '1' },
    { type: 'sit', seat: 1e308 },
    { type: 'sit', seat: { valueOf: 1 } },
    { type: 'away' },
    { type: 'away', away: 'yes' },
    { type: 'act' },
    { type: 'act', hand: 1, seq: 0 },
    { type: 'act', hand: 1, seq: 0, action: 'raise' },
    { type: 'act', hand: 'a', seq: [], action: 'fold' },
    { type: 'act', hand: 1, seq: 0, action: 'raise', amount: Infinity },
    { type: 'show', cards: 2 },
    { type: 'show', cards: 'both' },
    { type: 'ritVote', agree: 1 },
    { type: 'chat', text: 5 },
    { type: 'chat', text: '' },
    { type: 'chat', text: 'x'.repeat(10_000) },
    { type: 'emote', emoji: '' },
    { type: 'emote', emoji: '🎉'.repeat(20) },
    { type: 'emote', emoji: '👍', target: 5 },
    { type: 'getHands', limit: -5 },
    { type: 'getHands', before: 'x' },
    { type: 'getHands', limit: 1e9 },
    { type: 'getHand' },
    { type: 'getHand', n: 999 },
    { type: 'setName' },
    { type: 'setName', name: ['a'] },
    { type: 'timeChip' },
    { type: 'rabbit' },
    { type: 'rebuy' },
    { type: 'cancelSit' },
    { type: 'stand' },
    { type: 'host' },
    { type: 'host', cmd: 'nope' },
    { type: 'host', cmd: 'updateSettings' },
    { type: 'host', cmd: 'updateSettings', patch: [] },
    { type: 'host', cmd: 'updateSettings', patch: { maxSeats: 'ten', bigBlind: -5, blindSchedule: { levels: 'x' }, __proto__: { x: 1 } } },
    { type: 'host', cmd: 'updateSettings', patch: { blindSchedule: { mode: 'minutes', interval: 1e9, multiplier: 1e9, levels: [null, 1, { bb: 'x' }] } } },
    { type: 'host', cmd: 'setStack', playerId: 'nobody', stack: 5 },
    { type: 'host', cmd: 'setStack', playerId: 5, stack: -5 },
    { type: 'host', cmd: 'setTimeChips', playerId: null, count: 1e9 },
    { type: 'host', cmd: 'moveSeat', playerId: {}, seat: 99 },
    { type: 'host', cmd: 'addBot', level: ['easy'], seat: 'x' },
    { type: 'host', cmd: 'addBot', level: 'easy', name: 7 },
    { type: 'host', cmd: 'setBlindLevel', level: 0 },
    { type: 'host', cmd: 'setBlindLevel', level: 1e12 },
    { type: 'host', cmd: 'stopAfterHand', value: 'yes' },
    { type: 'host', cmd: 'kick' },
    { type: 'host', cmd: 'approveSeat', playerId: 'ghost' },
    { type: 'host', cmd: 'approveRebuy', playerId: 'ghost' },
    { type: 'host', cmd: 'transferHost', playerId: 'ghost' },
    { type: 'hello', protocol: PROTOCOL_VERSION, token: 12345678 },
  ];

  it('never throws, answers with non-fatal errors to the sender only, and keeps invariants', () => {
    for (const roundTrip of [false, true]) {
      const h = setupTable({ others: 1, roundTrip });
      h.host({ cmd: 'start' });
      h.tick(3000);
      for (const conn of ['h', 'p1']) {
        for (const g of garbage) {
          const before = h.messages('p1').length;
          h.send(conn, g);
          if (conn === 'h') {
            const newForP1 = h.messages('p1').slice(before);
            expect(newForP1.filter((m) => m.type === 'error')).toEqual([]);
          }
        }
      }
      expect(h.internalErrors).toEqual([]);
      expect([...h.inbox.values()].flat().filter((m) => m.type === 'error' && m.fatal)).toEqual([]);
      expect(h.state.conns).toHaveLength(2);
      // Still playable.
      h.tick(120_000);
      expect(h.state.handCount).toBeGreaterThan(0);
    }
  });

  it('random JSON-shaped garbage from a seeded fuzzer never throws', () => {
    const h = setupTable({ others: 2, start: true });
    let seed = 99;
    const rnd = (n: number) => {
      seed = (seed * 1103515245 + 12345) >>> 0;
      return seed % n;
    };
    const types = ['hello', 'setName', 'sit', 'cancelSit', 'stand', 'away', 'rebuy', 'act', 'timeChip', 'show', 'ritVote', 'rabbit', 'chat', 'emote', 'getHands', 'getHand', 'getLog', 'host'];
    const cmds = ['updateSettings', 'start', 'pause', 'resume', 'stopAfterHand', 'endGame', 'newGame', 'approveSeat', 'denySeat', 'approveRebuy', 'denyRebuy', 'kick', 'setStack', 'setAway', 'setTimeChips', 'moveSeat', 'shuffleSeats', 'transferHost', 'addBot', 'setBlindLevel'];
    const values = (): unknown => {
      const k = rnd(12);
      return [null, true, false, 0, -1, 3, 1.5, 1e20, 'both', 'x', [], { a: 1 }][k];
    };
    const keys = ['seat', 'away', 'hand', 'seq', 'action', 'amount', 'cards', 'agree', 'text', 'emoji', 'target', 'before', 'limit', 'n', 'name', 'playerId', 'stack', 'count', 'level', 'value', 'patch', 'protocol', 'token'];
    for (let i = 0; i < 3000; i++) {
      const msg: Record<string, unknown> = { type: types[rnd(types.length)] };
      if (msg.type === 'host') msg.cmd = cmds[rnd(cmds.length)];
      for (let k = rnd(4); k > 0; k--) msg[keys[rnd(keys.length)]!] = values();
      if (msg.type === 'hello') msg.token = 'token-p1-xyz';
      h.send(['h', 'p1', 'p2'][rnd(3)]!, msg);
      if (i % 50 === 0) h.tick(2000);
    }
    expect(h.internalErrors).toEqual([]);
  });
});
