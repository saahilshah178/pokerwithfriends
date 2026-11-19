/**
 * Protocol 2: no renames, rabbit/show pauses, host restocks, notices instead
 * of the game log, optional stats and hand history, and old snapshots.
 */
import { describe, expect, it } from 'vitest';
import type { GameEvent } from '../protocol';
import { RABBIT_VIEW_MS, SHOW_VIEW_MS } from './constants';
import { restoreRoom } from './index';
import type { RoomState } from './state';
import { actorConn, connsOf, Harness, HOST_TOKEN, setupTable, untilActor } from './testkit';
import type { RoomSnapshot } from './types';

/** Check/call (or shove) for whoever acts, or fire the next alarm, until `pred` holds. */
function playUntil(h: Harness, conns: string[], pred: () => boolean, shove = false): void {
  for (let i = 0; i < 20_000; i++) {
    if (pred()) return;
    const c = actorConn(h, conns);
    if (c) {
      const legal = h.view(c).you.legal!;
      if (shove && legal.canRaise) h.actFor(c, 'raise', legal.maxRaiseTo);
      else h.actFor(c, legal.canCheck ? 'check' : 'call');
    } else {
      const next = h.room.nextAlarmAt();
      if (next === null) throw new Error('stuck: nothing pending');
      h.now = Math.max(h.now, next);
      h.alarm();
    }
  }
  throw new Error('playUntil: condition never met');
}

const rec = (h: Harness, conn: string) => h.state.players.find((p) => p.id === h.playerId(conn))!;
const pv = (h: Harness, id: string) => h.view('h').players.find((p) => p.id === id)!;
const handDone = (h: Harness) => () => h.state.hand !== null && h.state.hand.state.waiting.kind === 'complete';

function eventsSince(h: Harness, conn: string, from: number): GameEvent[] {
  return h
    .messages(conn)
    .slice(from)
    .flatMap((m) => (m.type === 'state' ? m.events : []));
}

function noticesSince(h: Harness, conn: string, from: number): string[] {
  return eventsSince(h, conn, from).flatMap((e) => (e.t === 'notice' ? [e.text] : []));
}

/** Heads-up with p1 on `stack` chips; plays until p1 or the host has none left between hands. Returns the loser's conn. */
function bustSomeone(h: Harness, conns: string[]): string {
  playUntil(h, conns, () => handDone(h)() && conns.some((c) => rec(h, c).stack === 0), true);
  return conns.find((c) => rec(h, c).stack === 0)!;
}

/** Fold the first decision of a new hand: the hand ends before the river, so a rabbit hunt is possible. */
function foldedHand(h: Harness, conns: string[]): void {
  const a = untilActor(h, conns);
  h.actFor(a, 'fold');
  expect(handDone(h)()).toBe(true);
}

// ───────── 1. names ─────────

describe('names never change after the first hello', () => {
  it('a hello from a known device keeps the name; a new device gets a cleaned, unique one', () => {
    const h = setupTable({ others: 1 });
    const id = h.playerId('p1');
    h.connect('p1b', 'token-p1-xyz', 'Someone Else');
    h.drop('p1');
    h.drop('p1b');
    h.connect('p1c', 'token-p1-xyz', 'Host');
    expect(pv(h, id).name).toBe('P1');
    h.connect('new', 'token-new-xyz', '  Host \n');
    expect(pv(h, h.playerId('new')).name).toBe('Host 2');
    h.send('p1c', { type: 'setName', name: 'X' });
    expect(h.errors('p1c').at(-1)?.code).toBe('bad_request');
    expect(pv(h, id).name).toBe('P1');
  });
});

// ───────── 2. rabbit hunt and show push the next deal back ─────────

describe('looking at cards after a hand', () => {
  it(`a rabbit hunt keeps the next deal at least ${RABBIT_VIEW_MS / 1000}s away`, () => {
    const conns = connsOf(1);
    const h = setupTable({ others: 1, start: true, settings: { nextHandDelaySec: 1, turnTimeSec: 0 } });
    foldedHand(h, conns);
    expect(h.state.nextHandAt).toBe(h.now + 1000);
    h.now += 400;
    const c = conns.find((x) => h.view(x).you.canRabbit)!;
    h.send(c, { type: 'rabbit' });
    expect(h.view('h').nextHandAt).toBe(h.now + RABBIT_VIEW_MS);
    expect(h.room.nextAlarmAt()).toBe(h.now + RABBIT_VIEW_MS);
    const n = h.state.hand!.state.n;
    h.tick(RABBIT_VIEW_MS - 1);
    expect(h.state.hand!.state.n).toBe(n);
    h.tick(1);
    expect(h.state.hand!.state.n).toBe(n + 1);
  });

  it('a rabbit hunt never brings the next deal forward', () => {
    const conns = connsOf(1);
    const h = setupTable({ others: 1, start: true, settings: { nextHandDelaySec: 10, turnTimeSec: 0 } });
    foldedHand(h, conns);
    const at = h.state.nextHandAt!;
    expect(at).toBe(h.now + 10_000);
    h.send(conns.find((x) => h.view(x).you.canRabbit)!, { type: 'rabbit' });
    expect(h.state.nextHandAt).toBe(at);
  });

  it(`showing cards keeps the next deal at least ${SHOW_VIEW_MS / 1000}s away, never closer`, () => {
    const conns = connsOf(1);
    const h = setupTable({ others: 1, start: true, settings: { nextHandDelaySec: 1, turnTimeSec: 0 } });
    foldedHand(h, conns);
    const shower = conns.find((x) => h.view(x).you.canShow)!;
    h.send(shower, { type: 'show', cards: 0 });
    expect(h.state.nextHandAt).toBe(h.now + SHOW_VIEW_MS);
    h.now += 2000;
    h.send(shower, { type: 'show', cards: 1 });
    expect(h.state.nextHandAt).toBe(h.now + SHOW_VIEW_MS);
    // A failed show changes nothing.
    const at = h.state.nextHandAt;
    h.now += 500;
    h.send(shower, { type: 'show', cards: 1 });
    expect(h.errors(shower).at(-1)?.code).toBe('not_allowed');
    expect(h.state.nextHandAt).toBe(at);

    // With a long delay, showing does not bring the deal forward.
    h.host({ cmd: 'updateSettings', patch: { nextHandDelaySec: 20 } });
    h.until(() => h.state.hand!.state.n === 2);
    playUntil(h, conns, handDone(h));
    const later = h.state.nextHandAt!;
    expect(later).toBe(h.now + 20_000);
    const s2 = conns.find((x) => h.view(x).you.canShow);
    if (s2) h.send(s2, { type: 'show', cards: 'both' });
    expect(h.state.nextHandAt).toBe(later);
  });

  it('the wait also holds when the game is paused and resumed right after a rabbit hunt', () => {
    const conns = connsOf(1);
    const h = setupTable({ others: 1, start: true, settings: { nextHandDelaySec: 1, turnTimeSec: 0 } });
    foldedHand(h, conns);
    h.host({ cmd: 'pause' });
    expect(h.state.nextHandAt).toBeNull();
    const rabbitAt = h.now;
    h.send(conns.find((x) => h.view(x).you.canRabbit)!, { type: 'rabbit' });
    h.now += 500;
    h.host({ cmd: 'resume' });
    expect(h.state.nextHandAt).toBe(rabbitAt + RABBIT_VIEW_MS);
  });
});

// ───────── 3. host restocks ─────────

describe('restock', () => {
  it('only the host, only a seated busted player out of the hand, only with rebuy "host"', () => {
    const conns = connsOf(1);
    const h = setupTable({ others: 1, start: true, settings: { turnTimeSec: 0, rebuyAmount: 1500 } });
    h.connect('spec', 'token-spec-xyz', 'Spec');
    // Has chips.
    h.host({ cmd: 'restock', playerId: h.playerId('p1') });
    expect(h.errors('h').at(-1)).toMatchObject({ code: 'not_allowed' });
    // Not seated.
    h.host({ cmd: 'restock', playerId: h.playerId('spec') });
    expect(h.errors('h').at(-1)?.code).toBe('not_allowed');
    // Unknown player.
    h.host({ cmd: 'restock', playerId: 'ghost' });
    expect(h.errors('h').at(-1)?.code).toBe('bad_request');

    h.host({ cmd: 'setStack', playerId: h.playerId('p1'), stack: 20 });
    const loser = bustSomeone(h, conns);
    const other = loser === 'h' ? 'p1' : 'h';
    const id = h.playerId(loser);
    expect(pv(h, id)).toMatchObject({ status: 'busted', seat: rec(h, loser).seat, stack: 0 });
    // Nothing happens by itself: the game waits instead of ending.
    h.tick(120_000);
    expect(h.state.phase).toBe('running');
    expect(h.state.nextHandAt).toBeNull();
    expect(h.room.nextAlarmAt()).toBeNull();
    expect(h.state.result).toBeNull();
    expect(pv(h, id).place).toBeNull();

    // Guests cannot restock.
    h.send(other === 'h' ? loser : other, { type: 'host', cmd: 'restock', playerId: id });
    h.send('spec', { type: 'host', cmd: 'restock', playerId: id });
    expect(h.errors('spec').at(-1)?.code).toBe('not_host');
    expect(rec(h, loser).stack).toBe(0);

    const before = { ...rec(h, loser) };
    const mark = h.messages('spec').length;
    h.host({ cmd: 'restock', playerId: id });
    expect(rec(h, loser)).toMatchObject({ stack: 1500, buyIn: before.buyIn + 1500, rebuys: 1 });
    expect(pv(h, id)).toMatchObject({ status: 'active', rebuys: 1 });
    expect(h.view('h').ledger.find((r) => r.playerId === id)).toMatchObject({ buyIn: before.buyIn + 1500, rebuys: 1 });
    expect(h.view('h').ledger.reduce((a, r) => a + r.net, 0)).toBe(0);
    expect(noticesSince(h, 'spec', mark)).toEqual([`${rec(h, loser).name} was restocked with 1,500`]);
    // Twice is refused: they have chips now.
    h.host({ cmd: 'restock', playerId: id });
    expect(h.errors('h').at(-1)?.code).toBe('not_allowed');
    expect(rec(h, loser).rebuys).toBe(1);
    // Dealt in at once: they were dealt into the hand they busted in.
    expect(h.state.nextHandAt).not.toBeNull();
    const n = h.state.hand!.state.n;
    h.until(() => h.state.hand!.state.n === n + 1);
    expect(h.state.hand!.state.seats.map((s) => s.playerId)).toContain(id);
  });

  it('is refused for a player whose chips are all in the pot, and after the game has ended', () => {
    const conns = connsOf(2);
    const h = setupTable({ others: 2, start: true, settings: { turnTimeSec: 0 } });
    const a = untilActor(h, conns);
    h.actFor(a, 'raise', h.view(a).you.legal!.maxRaiseTo);
    expect(h.view('h').players.find((p) => p.id === h.playerId(a))!.stack).toBe(0);
    h.host({ cmd: 'restock', playerId: h.playerId(a) });
    expect(h.errors('h').at(-1)?.code).toBe('not_allowed');
    playUntil(h, conns, handDone(h));
    h.host({ cmd: 'setStack', playerId: h.playerId('p2'), stack: 0 });
    h.host({ cmd: 'endGame' });
    expect(h.state.phase).toBe('ended');
    h.host({ cmd: 'restock', playerId: h.playerId('p2') });
    expect(h.errors('h').at(-1)?.code).toBe('not_allowed');
    expect(rec(h, 'p2').stack).toBe(0);
  });

  it('is refused with rebuy "off"', () => {
    const conns = connsOf(2);
    const h = setupTable({ others: 2, start: true, settings: { turnTimeSec: 0, rebuy: 'off' } });
    h.host({ cmd: 'setStack', playerId: h.playerId('p1'), stack: 10 });
    playUntil(h, conns, () => handDone(h)() && rec(h, 'p1').stack === 0, true);
    h.host({ cmd: 'restock', playerId: h.playerId('p1') });
    expect(h.errors('h').at(-1)?.code).toBe('not_allowed');
    expect(rec(h, 'p1')).toMatchObject({ stack: 0, rebuys: 0 });
  });

  it('busted bots stay seated and are not dealt in until the host restocks them', () => {
    const h = setupTable({ others: 0, settings: { turnTimeSec: 0, rebuyAmount: 800 } });
    h.host({ cmd: 'addBot', level: 'easy' });
    h.host({ cmd: 'addBot', level: 'easy' });
    const bots = h.state.players.filter((p) => p.isBot).map((p) => p.id);
    h.host({ cmd: 'setStack', playerId: bots[0]!, stack: 10 });
    h.host({ cmd: 'start' });
    playUntil(h, ['h'], () => handDone(h)() && h.state.players.some((p) => p.isBot && p.stack === 0), true);
    const bot = h.state.players.find((p) => p.isBot && p.stack === 0)!;
    expect(pv(h, bot.id)).toMatchObject({ status: 'busted', seat: bot.seat });
    const n = h.state.hand!.state.n;
    playUntil(h, ['h'], () => h.state.hand!.state.n === n + 2 || h.state.nextHandAt === null);
    expect(h.state.players.find((p) => p.id === bot.id)!).toMatchObject({ stack: 0, rebuys: 0 });
    if (h.state.hand!.state.n > n) expect(h.state.hand!.state.seats.map((s) => s.playerId)).not.toContain(bot.id);
    playUntil(h, ['h'], handDone(h));
    h.host({ cmd: 'restock', playerId: bot.id });
    expect(h.state.players.find((p) => p.id === bot.id)!).toMatchObject({ stack: 800, rebuys: 1 });
    const m = h.state.hand!.state.n;
    playUntil(h, ['h'], () => h.state.hand!.state.n > m && h.state.hand!.state.seats.some((s) => s.playerId === bot.id));
  });

  it('switching to "host" mid-game: eliminated players can be restocked, places stay consistent', () => {
    const conns = connsOf(3);
    const h = setupTable({ others: 3, start: true, settings: { turnTimeSec: 0, rebuy: 'off' } });
    h.host({ cmd: 'setStack', playerId: h.playerId('p1'), stack: 10 });
    h.host({ cmd: 'setStack', playerId: h.playerId('p2'), stack: 10 });
    // Shove until two players are out with places 4 and 3 (or tied in one hand).
    playUntil(h, conns, () => handDone(h)() && h.state.players.filter((p) => p.place !== null).length >= 2, true);
    expect(h.state.phase).toBe('running');
    const out = h.state.players.filter((p) => p.place !== null).sort((a, b) => a.place! - b.place!);
    expect(out.map((p) => p.place)).toEqual([3, 4]);
    const [third, fourth] = out;
    h.host({ cmd: 'updateSettings', patch: { rebuy: 'host' } });
    // Restocking the 4th-placed player: the 3rd-placed one now finishes behind them.
    h.host({ cmd: 'restock', playerId: fourth!.id });
    expect(h.state.players.find((p) => p.id === fourth!.id)!.place).toBeNull();
    expect(h.state.players.find((p) => p.id === third!.id)!.place).toBe(4);
    h.host({ cmd: 'restock', playerId: third!.id });
    expect(h.state.players.every((p) => p.place === null)).toBe(true);
  });

  it('switching to "off" mid-game: busted players get places, and a single player with chips ends it', () => {
    const conns = connsOf(2);
    const h = setupTable({ others: 2, start: true, settings: { turnTimeSec: 0 } });
    playUntil(h, conns, handDone(h));
    h.host({ cmd: 'setStack', playerId: h.playerId('p2'), stack: 0 });
    expect(pv(h, h.playerId('p2')).status).toBe('busted');
    h.host({ cmd: 'updateSettings', patch: { rebuy: 'off' } });
    expect(rec(h, 'p2').place).toBe(3);
    expect(h.state.phase).toBe('running');
    h.host({ cmd: 'updateSettings', patch: { rebuy: 'host' } });
    h.host({ cmd: 'restock', playerId: h.playerId('p2') });
    expect(rec(h, 'p2')).toMatchObject({ place: null, stack: 2000 });
    // Now two busted players and one with chips: switching to 'off' ends the game.
    h.host({ cmd: 'setStack', playerId: h.playerId('p1'), stack: 0 });
    h.host({ cmd: 'setStack', playerId: h.playerId('p2'), stack: 0 });
    h.host({ cmd: 'updateSettings', patch: { rebuy: 'off' } });
    expect(h.state.phase).toBe('ended');
    expect(h.view('h').result!.standings.map((s) => s.place)).toEqual([1, 2, 3]);
    expect(h.view('h').result!.standings[0]!.playerId).toBe(h.playerId('h'));
  });
});

// ───────── 4. notices ─────────

describe('notices', () => {
  it('for settings, restock, kick, host transfer, pause, resume and end; never for ordinary play', () => {
    const conns = connsOf(2);
    const h = setupTable({ others: 2, settings: { turnTimeSec: 0 } });
    h.connect('spec', 'token-spec-xyz', 'Spec');
    let m = h.messages('spec').length;
    h.host({ cmd: 'start' });
    playUntil(h, conns, () => h.state.handCount >= 2);
    h.send('p1', { type: 'away', away: true });
    h.send('p1', { type: 'away', away: false });
    h.host({ cmd: 'setBlindLevel', level: 2 });
    expect(noticesSince(h, 'spec', m)).toEqual([]);

    m = h.messages('spec').length;
    h.host({ cmd: 'updateSettings', patch: { bigBlind: 40 } });
    expect(noticesSince(h, 'spec', m)).toEqual(['The host changed big blind 20 → 40']);
    m = h.messages('spec').length;
    h.host({ cmd: 'updateSettings', patch: { turnTimeSec: 30, chat: 'off', stats: false, handHistory: false, rabbitHunt: false } });
    expect(noticesSince(h, 'spec', m)).toEqual([
      'The host changed turn time no limit → 30s, rabbit hunting on → off, stats on → off and 2 more settings',
    ]);
    m = h.messages('spec').length;
    h.host({ cmd: 'updateSettings', patch: { rebuy: 'off', rebuyAmount: 500 } });
    expect(noticesSince(h, 'spec', m)).toEqual(['The host changed restocks by the host → off, restock amount 2,000 → 500']);
    h.host({ cmd: 'updateSettings', patch: { rebuy: 'host' } });

    playUntil(h, conns, handDone(h));
    h.host({ cmd: 'setStack', playerId: h.playerId('p2'), stack: 0 });
    m = h.messages('spec').length;
    h.host({ cmd: 'restock', playerId: h.playerId('p2') });
    expect(noticesSince(h, 'spec', m)).toEqual(['P2 was restocked with 500']);

    m = h.messages('spec').length;
    h.host({ cmd: 'pause' });
    h.host({ cmd: 'resume' });
    expect(noticesSince(h, 'spec', m)).toEqual(['The host paused the game', 'The host resumed the game']);

    untilActor(h, conns);
    m = h.messages('spec').length;
    h.host({ cmd: 'kick', playerId: h.playerId('p2') });
    expect(noticesSince(h, 'spec', m)).toEqual(['The host removed P2 from the table (after this hand)']);

    m = h.messages('spec').length;
    h.host({ cmd: 'transferHost', playerId: h.playerId('p1') });
    expect(noticesSince(h, 'spec', m)).toEqual(['P1 is now the host']);

    m = h.messages('spec').length;
    h.send('p1', { type: 'host', cmd: 'endGame' });
    expect(noticesSince(h, 'spec', m)).toEqual(['The host will end the game after this hand']);
    playUntil(h, conns, () => h.state.phase === 'ended');

    // The same notice reaches everyone.
    for (const c of ['h', 'p1']) expect(eventsSince(h, c, 0).filter((e) => e.t === 'notice').length).toBe(eventsSince(h, 'spec', 0).filter((e) => e.t === 'notice').length);
  });

  it('a host ending the game between hands gets one notice', () => {
    const h = setupTable({ others: 1, start: true });
    const m = h.messages('p1').length;
    h.host({ cmd: 'endGame' });
    expect(noticesSince(h, 'p1', m)).toEqual(['The host ended the game']);
  });
});

// ───────── 5 and 6. stats and hand history ─────────

describe('optional stats and hand history', () => {
  it('stats off empties view.stats but keeps counting', () => {
    const conns = connsOf(1);
    const h = setupTable({ others: 1, start: true, settings: { stats: false } });
    expect(h.view('p1').stats).toEqual({});
    playUntil(h, conns, () => h.state.handCount >= 3);
    expect(h.view('p1').stats).toEqual({});
    h.host({ cmd: 'updateSettings', patch: { stats: true } });
    expect(h.view('p1').stats[h.playerId('h')]!.hands).toBe(3);
  });

  it('hand history off refuses getHands/getHand and stores nothing', () => {
    const conns = connsOf(1);
    const h = setupTable({ others: 1, start: true, settings: { handHistory: false } });
    playUntil(h, conns, () => h.state.handCount >= 2);
    expect(h.store.listHands(null, 10)).toEqual([]);
    h.send('p1', { type: 'getHands' });
    expect(h.errors('p1').at(-1)?.code).toBe('not_allowed');
    h.send('p1', { type: 'getHand', n: 1 });
    expect(h.errors('p1').at(-1)?.code).toBe('not_allowed');
    expect(h.last('p1', 'hands')).toBeUndefined();
    h.host({ cmd: 'updateSettings', patch: { handHistory: true } });
    playUntil(h, conns, () => h.state.handCount >= 3);
    h.send('p1', { type: 'getHands' });
    expect(h.last('p1', 'hands')!.hands.map((x) => x.n)).toEqual([3]);
  });
});

// ───────── 7. protocol and old snapshots ─────────

describe('protocol 2 and old rooms', () => {
  it('a protocol 1 hello gets the fatal refresh message', () => {
    const h = new Harness();
    h.connect('x', 'some-token-123', 'X', 1);
    expect(h.messages('x')).toEqual([
      { type: 'error', code: 'bad_protocol', message: 'This page is out of date. Refresh to keep playing.', fatal: true },
    ]);
    expect(h.closed.has('x')).toBe(true);
  });

  /** Turn a current snapshot into what the previous version would have saved. */
  function asVersion1(s: RoomState, rebuy: string): RoomSnapshot {
    const old = JSON.parse(JSON.stringify(s)) as Record<string, unknown> & { settings: Record<string, unknown>; players: Record<string, unknown>[] };
    old.v = 1;
    old.settings.rebuy = rebuy;
    old.settings.maxRebuys = 2;
    delete old.settings.stats;
    delete old.settings.handHistory;
    delete old.dealNotBefore;
    old.rebuyRequests = [old.players[1]!.id];
    old.log = [{ id: 1, t: 0, hand: null, kind: 'system', text: 'Host created the room' }];
    old.nextLogId = 2;
    for (const p of old.players) delete p.kicked;
    return old as unknown as RoomSnapshot;
  }

  it('a version 1 snapshot loads, is brought up to date and plays on', () => {
    for (const [oldMode, mode] of [['auto', 'host'], ['approval', 'host'], ['off', 'off']] as const) {
      const conns = connsOf(1);
      const h = setupTable({ others: 1, start: true, settings: { turnTimeSec: 0 } });
      playUntil(h, conns, () => h.state.handCount >= 1 && !handDone(h)());
      const snap = asVersion1(h.state, oldMode);
      h.room = restoreRoom(snap, h.deps);
      h.room.syncConnections([...h.live.keys()], h.now);
      h.room.takeOutgoing();
      const s = h.state;
      expect(s.v).toBe(2);
      expect(s.settings).toMatchObject({ rebuy: mode, stats: true, handHistory: true });
      expect(s.settings).not.toHaveProperty('maxRebuys');
      expect(s).not.toHaveProperty('log');
      expect(s).not.toHaveProperty('rebuyRequests');
      expect(s.dealNotBefore).toBe(0);
      expect(s.players.every((p) => p.kicked === false)).toBe(true);
      playUntil(h, conns, () => h.state.handCount >= 3);
      h.connect('again', HOST_TOKEN);
      expect(h.view('again').you.isHost).toBe(true);
      expect(h.last('again', 'welcome')).not.toHaveProperty('log');
    }
  });

  it('unknown or future snapshot versions are rejected', () => {
    const h = new Harness();
    const snap = h.room.snapshot();
    for (const v of [0, 3, 999, '2', null]) expect(() => restoreRoom({ ...snap, v } as unknown as RoomSnapshot, h.deps)).toThrow();
    expect(() => restoreRoom(JSON.parse(JSON.stringify(snap)) as RoomSnapshot, h.deps)).not.toThrow();
  });
});
