/**
 * Independent review: attacks the room through `RoomApi` only (messages in,
 * messages out, alarms), against the product rules and the protocol's promises.
 */
import { describe, expect, it } from 'vitest';
import { seededRandomInt, type StoredHandRecord } from '../engine';
import type { RoomView } from '../protocol';
import { DISCONNECTED_FALLBACK_MS, RIT_VOTE_MS } from './constants';
import {
  actorConn,
  connsOf,
  HOST_TOKEN,
  hiddenInRecord,
  leakedInRecordMessage,
  setupTable,
  untilActor,
  type Harness,
} from './testkit';

// ───────── helpers ─────────

type Policy = 'fold' | 'check' | 'shove';

/** Act for whoever is on turn (by `policy`) or fire the next alarm, until `pred` holds. */
function playUntil(h: Harness, conns: string[], pred: () => boolean, policy: Policy = 'check', max = 20_000): void {
  for (let i = 0; i < max; i++) {
    if (pred()) return;
    const c = actorConn(h, conns);
    if (c) {
      const legal = h.view(c).you.legal!;
      if (policy === 'fold') h.actFor(c, legal.canCheck ? 'check' : 'fold');
      else if (policy === 'shove' && legal.canRaise) h.actFor(c, 'raise', legal.maxRaiseTo);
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

const handDone = (h: Harness) => () => h.state.hand !== null && h.state.hand.state.waiting.kind === 'complete';
const dealtNo = (h: Harness, n: number) => () => h.state.hand !== null && h.state.hand.state.n >= n;
const pid = (h: Harness, conn: string) => h.playerId(conn);
const ended = (h: Harness): boolean => h.state.phase === 'ended';
const rec = (h: Harness, conn: string) => h.state.players.find((p) => p.id === pid(h, conn))!;

/** Everything that matters about the game, without the activity clock. */
function gameState(h: Harness): string {
  const { lastActiveAt: _a, ...rest } = h.state;
  return JSON.stringify(rest);
}

/**
 * After every call: either an alarm is pending (strictly in the future: everything
 * due has run) or the room is intentionally waiting for a person.
 */
function assertLive(h: Harness): void {
  const s = h.state;
  const next = h.room.nextAlarmAt();
  if (next !== null) {
    expect(next).toBeGreaterThan(h.now);
    return;
  }
  const hand = s.hand;
  if (hand && hand.state.waiting.kind !== 'complete') {
    const w = hand.state.waiting;
    expect(w.kind).toBe('action');
    if (w.kind !== 'action') return;
    const hs = hand.state.seats.find((x) => x.seat === w.seat)!;
    const p = s.players.find((q) => q.id === hs.playerId)!;
    // Only a connected human who is still playing may hold the table without a clock.
    expect(p.isBot).toBe(false);
    expect(p.away || p.leaving !== null || p.removed).toBe(false);
    expect(s.conns.some((c) => c.playerId === p.id)).toBe(true);
    // (The turn timer may have been switched on during this decision: it applies from the next one.)
    return;
  }
  if (s.phase !== 'running') return;
  const ready = s.players.filter(
    (p) => !p.removed && p.seat !== null && p.stack > 0 && p.leaving === null && (!p.away || s.settings.dealAwayPlayers),
  );
  const dealable = ready.length >= 2 && ready.some((p) => !p.away) && s.conns.length > 0;
  expect(dealable).toBe(false);
}

function ledgerBalances(v: RoomView): void {
  expect(v.ledger.reduce((a, r) => a + r.net, 0)).toBe(0);
  for (const r of v.ledger) expect(r.net).toBe(r.stack + r.cashOut - r.buyIn);
}

// ───────── information and identity ─────────

describe('review: cheating and information leaks', () => {
  const hostCommands: Record<string, unknown>[] = [
    { cmd: 'updateSettings', patch: { startingStack: 99999 } },
    { cmd: 'updateSettings', patch: JSON.parse('{"__proto__":{"rebuy":"off"},"constructor":{"prototype":{"x":1}}}') },
    { cmd: 'start' },
    { cmd: 'pause' },
    { cmd: 'resume' },
    { cmd: 'stopAfterHand', value: true },
    { cmd: 'endGame' },
    { cmd: 'newGame' },
    { cmd: 'approveSeat', playerId: 'x' },
    { cmd: 'denySeat', playerId: 'x' },
    { cmd: 'approveRebuy', playerId: 'x' },
    { cmd: 'denyRebuy', playerId: 'x' },
    { cmd: 'kick', playerId: 'self' },
    { cmd: 'setStack', playerId: 'self', stack: 1e9 },
    { cmd: 'setAway', playerId: 'self', away: true },
    { cmd: 'setTimeChips', playerId: 'self', count: 20 },
    { cmd: 'moveSeat', playerId: 'self', seat: 5 },
    { cmd: 'shuffleSeats' },
    { cmd: 'transferHost', playerId: 'self' },
    { cmd: 'addBot', level: 'hard' },
    { cmd: 'setBlindLevel', level: 50 },
  ];

  it('no host command works for a seated player, a spectator or a second tab of a non-host', () => {
    for (const phase of ['lobby', 'running'] as const) {
      const h = setupTable({ others: 1, start: phase === 'running', settings: { seatApproval: true, rebuy: 'approval' } });
      h.connect('spec', 'spectator-token-1', 'Spec');
      h.connect('p1b', 'token-p1-xyz'); // second tab of p1
      h.send('spec', { type: 'sit', seat: 4 }); // a pending seat request someone could try to approve
      for (const conn of ['p1', 'spec', 'p1b']) {
        for (const raw of hostCommands) {
          const cmd = JSON.parse(JSON.stringify(raw).replace(/"self"/g, JSON.stringify(pid(h, conn)))) as Record<string, unknown>;
          const before = gameState(h);
          h.send(conn, { type: 'host', ...cmd });
          expect(h.errors(conn).at(-1)?.code).toBe('not_host');
          expect(gameState(h)).toBe(before);
          // the same through odd envelopes
          h.send(conn, { type: 'host', cmd: cmd.cmd, ...cmd, isHost: true, hostId: pid(h, conn) });
          expect(gameState(h)).toBe(before);
        }
      }
      expect(({} as Record<string, unknown>).rebuy).toBeUndefined();
    }
  });

  it('prototype keys and junk values in a host settings patch change nothing they should not', () => {
    const h = setupTable({ others: 1 });
    const before = h.view('h').settings;
    const patch = JSON.parse(
      '{"__proto__":{"maxSeats":2},"constructor":{"name":"x"},"hasOwnProperty":1,"maxSeats":"10","startingStack":null,' +
        '"bigBlind":-5,"smallBlind":1e308,"turnTimeSec":"NaN","timeChips":1.5e300,"blindSchedule":{"__proto__":{"mode":"hands"},"levels":"x"}}',
    ) as Record<string, unknown>;
    h.host({ cmd: 'updateSettings', patch });
    const after = h.view('h').settings;
    expect(Object.keys(after).sort()).toEqual(Object.keys(before).sort());
    expect(after.maxSeats).toBe(before.maxSeats);
    expect(after.startingStack).toBe(before.startingStack);
    expect(after.blindSchedule.mode).toBe(before.blindSchedule.mode);
    expect(after.bigBlind).toBe(1); // clamped, still a valid blind
    expect(after.smallBlind).toBeLessThanOrEqual(after.bigBlind);
    expect(after.timeChips).toBe(20);
    expect(({} as Record<string, unknown>).maxSeats).toBeUndefined();
  });

  it('acting for someone else, twice, with a stale seq, in another hand, or after a reconnect does nothing', () => {
    const conns = connsOf(2);
    const h = setupTable({ others: 2, start: true, settings: { turnTimeSec: 0 } });
    const actor = untilActor(h, conns);
    const other = conns.find((c) => c !== actor)!;
    const hand = h.view(actor).hand!;
    h.connect('spec', 'spectator-token-1');
    const before = gameState(h);
    // Someone else uses the actor's hand/seq.
    h.send(other, { type: 'act', hand: hand.n, seq: hand.seq, action: 'fold' });
    expect(h.errors(other).at(-1)?.code).toBe('not_your_turn');
    // A spectator.
    h.send('spec', { type: 'act', hand: hand.n, seq: hand.seq, action: 'fold' });
    expect(h.errors('spec').at(-1)?.code).toBe('not_your_turn');
    // Wrong hand number or seq, or junk.
    for (const m of [
      { hand: hand.n + 1, seq: hand.seq },
      { hand: hand.n, seq: hand.seq + 1 },
      { hand: hand.n, seq: hand.seq - 1 },
      { hand: String(hand.n), seq: hand.seq },
      { hand: hand.n, seq: 1e300 },
    ]) h.send(actor, { type: 'act', action: 'fold', ...m });
    expect(gameState(h)).toBe(before);
    // A real action, then the same message again (double click, replay from another tab, replay after reconnect).
    const msg = { type: 'act', hand: hand.n, seq: hand.seq, action: 'call' };
    h.send(actor, msg);
    const afterOne = h.state.hand!.state.seq;
    h.send(actor, msg);
    h.drop(actor);
    h.connect(actor, actor === 'h' ? HOST_TOKEN : `token-${actor}-xyz`);
    h.send(actor, msg);
    expect(h.state.hand!.state.seq).toBe(afterOne);
    expect(h.state.hand!.state.log.filter((a) => a.type === 'call').length).toBe(1);
  });

  it('a public id is not a token: hello with someone\'s id is a new spectator', () => {
    const h = setupTable({ others: 1, start: true });
    for (const victim of ['h', 'p1']) {
      const id = pid(h, victim);
      h.connect(`thief-${victim}`, id, 'Thief');
      const v = h.view(`thief-${victim}`);
      expect(v.you.playerId).not.toBe(id);
      expect(v.you.isHost).toBe(false);
      expect(v.you.seat).toBeNull();
    }
    expect(h.state.players.filter((p) => p.id === pid(h, 'h'))).toHaveLength(1);
  });

  it('nobody sees hidden cards through views, events, logs, hand history or errors, whoever they are', () => {
    const conns = connsOf(3);
    const h = setupTable({ others: 3, start: true, settings: { turnTimeSec: 0, runItTwice: 'ask', rabbitHunt: true, autoMuck: true } });
    h.connect('spec', 'spectator-token-1');
    h.connect('p1b', 'token-p1-xyz');
    const viewers = [...conns, 'spec', 'p1b'];
    const rng = seededRandomInt(5);
    for (let k = 0; k < 40; k++) {
      // Somebody pokes at history mid-hand (records of finished hands only).
      const asker = viewers[rng(viewers.length)]!;
      h.send(asker, { type: 'getHand', n: h.state.handCount + 1 });
      h.send(asker, { type: 'getLog' });
      const pol: Policy = (['fold', 'check', 'shove'] as const)[rng(3)]!;
      playUntil(h, conns, () => h.state.hand !== null && h.state.hand.state.waiting.kind === 'complete' && h.state.hand.state.n === k + 1, pol);
      for (const v of viewers) {
        h.send(v, { type: 'rabbit' });
        h.send(v, { type: 'getHand', n: k + 1 });
        h.send(v, { type: 'getHands' });
        const record = JSON.parse(h.store.getHand(k + 1)!) as StoredHandRecord;
        const viewer = pid(h, v);
        const hidden = hiddenInRecord(record, viewer);
        expect(leakedInRecordMessage(JSON.stringify(h.last(v, 'hand')), hidden)).toEqual([]);
        for (const summary of h.last(v, 'hands')!.hands) {
          const r = JSON.parse(h.store.getHand(summary.n)!) as StoredHandRecord;
          expect(leakedInRecordMessage(JSON.stringify(summary), hiddenInRecord(r, viewer))).toEqual([]);
        }
      }
      // Rebuy anyone who busted so the game goes on.
      for (const c of conns) h.send(c, { type: 'rebuy' });
      h.until(dealtNo(h, k + 2));
    }
  });
});

// ───────── chips ─────────

describe('review: chips and the ledger', () => {
  it('two rebuy messages in auto mode credit once; approve twice credits once', () => {
    const conns = connsOf(1);
    const h = setupTable({ others: 1, start: true, settings: { rebuy: 'auto', turnTimeSec: 0, rebuyAmount: 700 } });
    h.host({ cmd: 'setStack', playerId: pid(h, 'p1'), stack: 20 });
    playUntil(h, conns, () => rec(h, 'p1').stack === 0 || rec(h, 'h').stack === 0);
    const loser = rec(h, 'p1').stack === 0 ? 'p1' : 'h';
    h.send(loser, { type: 'rebuy' });
    h.send(loser, { type: 'rebuy' });
    expect(rec(h, loser)).toMatchObject({ stack: 700, rebuys: 1 });
    ledgerBalances(h.view('h'));
  });

  it('a rebuy request vanishes when the player stands; approving it then does nothing', () => {
    const conns = connsOf(1);
    const h = setupTable({ others: 1, start: true, settings: { rebuy: 'approval', turnTimeSec: 0 } });
    h.host({ cmd: 'setStack', playerId: pid(h, 'p1'), stack: 20 });
    playUntil(h, conns, () => rec(h, 'p1').stack === 0, 'shove');
    h.send('p1', { type: 'rebuy' });
    expect(h.view('h').rebuyRequests).toEqual([pid(h, 'p1')]);
    h.send('p1', { type: 'stand' });
    expect(h.view('h').rebuyRequests).toEqual([]);
    h.host({ cmd: 'approveRebuy', playerId: pid(h, 'p1') });
    expect(h.errors('h').at(-1)?.code).toBe('not_allowed');
    expect(rec(h, 'p1').stack).toBe(0);
  });

  it('approving a rebuy respects the rebuy settings in force at approval time', () => {
    for (const change of [{ maxRebuys: 1 }, { rebuy: 'off' }] as const) {
      const conns = connsOf(1);
      const h = setupTable({ others: 1, start: true, settings: { rebuy: 'approval', turnTimeSec: 0, maxRebuys: 0 } });
      // p1 has already rebought once.
      h.host({ cmd: 'setStack', playerId: pid(h, 'p1'), stack: 20 });
      playUntil(h, conns, () => rec(h, 'p1').stack === 0, 'shove');
      h.send('p1', { type: 'rebuy' });
      h.host({ cmd: 'approveRebuy', playerId: pid(h, 'p1') });
      expect(rec(h, 'p1').rebuys).toBe(1);
      h.host({ cmd: 'setStack', playerId: pid(h, 'p1'), stack: 20 });
      playUntil(h, conns, () => rec(h, 'p1').stack === 0 && !h.state.hand!.state.seats.some((x) => x.playerId === pid(h, 'p1') && h.state.hand!.state.waiting.kind !== 'complete'), 'shove');
      h.send('p1', { type: 'rebuy' });
      expect(h.view('h').rebuyRequests).toEqual([pid(h, 'p1')]);
      h.host({ cmd: 'updateSettings', patch: change });
      expect(h.view('p1').you.canRebuy).toBe(false);
      h.host({ cmd: 'approveRebuy', playerId: pid(h, 'p1') });
      expect(h.errors('h').at(-1)?.code).toBe('not_allowed');
      expect(rec(h, 'p1')).toMatchObject({ stack: 0, rebuys: 1 });
    }
  });

  it('setStack during a hand waits for the end, survives a kick, and keeps the ledger balanced', () => {
    const conns = connsOf(2);
    const h = setupTable({ others: 2, start: true, settings: { turnTimeSec: 0 }, roundTrip: true });
    untilActor(h, conns);
    h.host({ cmd: 'setStack', playerId: pid(h, 'p2'), stack: 5555 });
    h.host({ cmd: 'kick', playerId: pid(h, 'p2') });
    expect(rec(h, 'p2').stack).toBe(2000);
    playUntil(h, conns, handDone(h));
    expect(rec(h, 'p2')).toMatchObject({ stack: 5555, seat: null });
    const v = h.view('h');
    ledgerBalances(v);
    expect(v.ledger.find((r) => r.playerId === pid(h, 'p2'))).toMatchObject({ buyIn: 5555, stack: 5555 });
  });

  it('a bot kicked mid-hand keeps its ledger row; chips stay conserved', () => {
    const conns = connsOf(0);
    const h = setupTable({ others: 0, start: false, settings: { turnTimeSec: 0 }, roundTrip: true });
    h.host({ cmd: 'addBot', level: 'easy' });
    h.host({ cmd: 'addBot', level: 'hard' });
    h.host({ cmd: 'start' });
    h.until(() => h.state.hand !== null);
    const bot = h.state.players.find((p) => p.isBot)!;
    h.host({ cmd: 'kick', playerId: bot.id });
    playUntil(h, conns, handDone(h));
    const v = h.view('h');
    expect(v.players.some((p) => p.id === bot.id)).toBe(false);
    expect(v.ledger.some((r) => r.playerId === bot.id)).toBe(true);
    ledgerBalances(v);
  });

  it('in the lobby a startingStack change reaches players who sat, stood and sit again', () => {
    const h = setupTable({ others: 2, settings: { timeChips: 2 } });
    h.send('p2', { type: 'stand' });
    h.host({ cmd: 'updateSettings', patch: { startingStack: 5000, timeChips: 5 } });
    h.send('p2', { type: 'sit', seat: 2 });
    const v = h.view('h');
    for (const p of v.players.filter((q) => q.seat !== null)) expect(p).toMatchObject({ stack: 5000, timeChips: 5 });
    for (const r of v.ledger) expect(r).toMatchObject({ buyIn: 5000, stack: 5000, net: 0 });
  });
});

// ───────── fairness of the deal ─────────

interface Deal {
  n: number;
  button: number;
  sb: number | null;
  bb: number;
  dealt: string[];
  byseat: Record<number, string>;
}

function currentDeal(h: Harness): Deal {
  const st = h.state.hand!.state;
  return {
    n: st.n,
    button: st.buttonSeat,
    sb: st.sbSeat,
    bb: st.bbSeat,
    dealt: st.seats.map((x) => x.playerId),
    byseat: Object.fromEntries(st.seats.map((x) => [x.seat, x.playerId])),
  };
}

/** No player posts the big blind in two consecutive hands they were dealt into, and the button moves every hand. */
function checkRotation(deals: Deal[]): void {
  for (let i = 1; i < deals.length; i++) {
    const a = deals[i - 1]!;
    const b = deals[i]!;
    if (b.n !== a.n + 1) continue;
    const bbA = a.byseat[a.bb]!;
    const bbB = b.byseat[b.bb]!;
    expect(bbB, `hand ${b.n}: big blind twice in a row`).not.toBe(bbA);
    if (a.byseat[a.button] !== undefined && b.dealt.includes(a.byseat[a.button]!)) {
      expect(b.byseat[b.button], `hand ${b.n}: button did not move`).not.toBe(a.byseat[a.button]);
    }
  }
}

describe('review: button and blinds', () => {
  it('sitting out right before the big blind does not dodge it, and nobody else pays it twice', () => {
    const conns = connsOf(3);
    const h = setupTable({ others: 3, start: true, settings: { turnTimeSec: 0 } });
    const deals: Deal[] = [];
    const posted = new Map<string, number>();
    let dealtP1 = 0;
    for (let k = 1; k <= 24; k++) {
      h.until(dealtNo(h, k));
      const d = currentDeal(h);
      deals.push(d);
      posted.set(d.byseat[d.bb]!, (posted.get(d.byseat[d.bb]!) ?? 0) + 1);
      if (d.dealt.includes(pid(h, 'p1'))) dealtP1++;
      playUntil(h, conns, handDone(h), 'fold');
      // p1 (seat 1) sits out whenever the next hand would make them the big blind with everyone in.
      const seats = [0, 1, 2, 3];
      const nextButton = seats.find((x) => x > d.button) ?? 0;
      const nextBb = seats[(seats.indexOf(nextButton) + 2) % 4];
      h.send('p1', { type: 'away', away: nextBb === 1 });
    }
    checkRotation(deals);
    // Whenever p1 comes back into a hand after missing one, it is on the big blind.
    for (let i = 1; i < deals.length; i++) {
      const p1 = pid(h, 'p1');
      if (deals[i]!.dealt.includes(p1) && !deals[i - 1]!.dealt.includes(p1)) expect(deals[i]!.byseat[deals[i]!.bb]).toBe(p1);
    }
    expect(dealtP1).toBeGreaterThan(0);
    for (const c of ['h', 'p2', 'p3']) expect(posted.get(pid(h, c)) ?? 0).toBeLessThanOrEqual(9);
  });

  it('a player back from a break waits for the big blind and then posts it', () => {
    const conns = connsOf(4);
    const h = setupTable({ others: 4, start: true, settings: { turnTimeSec: 0 } });
    h.until(dealtNo(h, 1));
    playUntil(h, conns, handDone(h), 'fold');
    h.send('p2', { type: 'away', away: true });
    playUntil(h, conns, () => h.state.hand!.state.n === 3 && handDone(h)(), 'fold');
    h.send('p2', { type: 'away', away: false });
    const deals: Deal[] = [];
    for (let k = 4; k <= 12; k++) {
      h.until(dealtNo(h, k));
      deals.push(currentDeal(h));
      playUntil(h, conns, handDone(h), 'fold');
    }
    const first = deals.find((d) => d.dealt.includes(pid(h, 'p2')))!;
    expect(first).toBeDefined();
    expect(first.byseat[first.bb]).toBe(pid(h, 'p2'));
    checkRotation(deals);
  });

  it('heads-up after a bust: last hand\'s big blind does not post it again; and back to three', () => {
    for (let seed = 1; seed <= 6; seed++) {
      const conns = connsOf(2);
      const h = setupTable({ seed, others: 2, start: true, settings: { turnTimeSec: 0, rebuy: 'auto' } });
      h.until(dealtNo(h, 1));
      const d1 = currentDeal(h);
      // The button player stands up after hand 1, leaving the two blinds heads-up.
      const buttonConn = conns.find((c) => pid(h, c) === d1.byseat[d1.button])!;
      h.send(buttonConn, { type: 'stand' });
      playUntil(h, conns, handDone(h), 'fold');
      h.until(dealtNo(h, 2));
      const d2 = currentDeal(h);
      expect(d2.dealt).toHaveLength(2);
      checkRotation([d1, d2]);
      playUntil(h, conns, handDone(h), 'fold');
      h.until(dealtNo(h, 3));
      const d3 = currentDeal(h);
      checkRotation([d2, d3]);
      h.send(buttonConn, { type: 'sit', seat: d1.button });
      const deals = [d3];
      for (let k = 4; k <= 9; k++) {
        playUntil(h, conns, handDone(h), 'fold');
        h.until(dealtNo(h, k));
        deals.push(currentDeal(h));
      }
      checkRotation(deals);
      expect(deals.at(-1)!.dealt).toHaveLength(3);
    }
  });

  it('random churn (away, stand, re-sit, busts, bots) never has anyone post the big blind twice in a row', () => {
    for (const dealAway of [false, true]) {
      const conns = connsOf(4);
      const h = setupTable({ seed: dealAway ? 3 : 4, others: 4, start: false, settings: { turnTimeSec: 0, rebuy: 'auto', dealAwayPlayers: dealAway } });
      h.host({ cmd: 'addBot', level: 'medium', seat: 6 });
      h.host({ cmd: 'start' });
      const rng = seededRandomInt(dealAway ? 11 : 12);
      const deals: Deal[] = [];
      for (let k = 1; k <= 60; k++) {
        h.until(dealtNo(h, k));
        deals.push(currentDeal(h));
        playUntil(h, conns, handDone(h), (['fold', 'check', 'shove'] as const)[rng(3)]);
        for (const c of conns) {
          h.send(c, { type: 'rebuy' });
          const r = rng(20);
          if (r === 0) h.send(c, { type: 'away', away: true });
          else if (r < 4) h.send(c, { type: 'away', away: false });
          else if (r === 4 && c !== 'h') h.send(c, { type: 'stand' });
          else if (r === 5) h.send(c, { type: 'sit', seat: rng(9) });
        }
        h.send('h', { type: 'away', away: false });
        h.send('p1', { type: 'away', away: false });
        h.send('h', { type: 'sit', seat: 0 });
        h.send('p1', { type: 'sit', seat: 1 });
      }
      checkRotation(deals);
    }
  });
});

// ───────── timers and liveness ─────────

describe('review: timers and getting stuck', () => {
  it('a time chip in the last millisecond counts; at the deadline it is too late', () => {
    const conns = connsOf(1);
    const h = setupTable({ others: 1, start: true, settings: { turnTimeSec: 10, timeChips: 2, timeChipSec: 15 } });
    const actor = untilActor(h, conns);
    const v = h.view(actor).hand!;
    const deadline = v.actionDeadline!;
    expect(v.actionTotalMs).toBe(10_000);
    h.now = deadline - 1;
    h.send(actor, { type: 'timeChip' });
    expect(h.view(actor).hand!).toMatchObject({ actionDeadline: deadline + 15_000, actionTotalMs: 25_000 });
    expect(rec(h, actor).timeChips).toBe(1);
    h.now = deadline + 15_000;
    const seqBefore = h.state.hand!.state.seq;
    h.send(actor, { type: 'timeChip' });
    expect(h.errors(actor).at(-1)?.code).toBe('not_allowed');
    expect(h.state.hand!.state.seq).toBe(seqBefore + 1); // the timeout was applied first
    expect(rec(h, actor).timeChips).toBe(1);
  });

  it('turn timer changes apply from the next decision only', () => {
    const conns = connsOf(2);
    const h = setupTable({ others: 2, start: true, settings: { turnTimeSec: 20 } });
    const a = untilActor(h, conns);
    const d = h.view(a).hand!.actionDeadline!;
    h.host({ cmd: 'updateSettings', patch: { turnTimeSec: 0 } });
    expect(h.view(a).hand!.actionDeadline).toBe(d);
    h.actFor(a, 'call');
    const b = actorConn(h, conns)!;
    expect(h.view(b).hand!.actionDeadline).toBeNull();
    h.host({ cmd: 'updateSettings', patch: { turnTimeSec: 7 } });
    expect(h.view(b).hand!.actionDeadline).toBeNull();
    h.actFor(b, 'call');
    const c = actorConn(h, conns);
    if (c) expect(h.view(c).hand!.actionTotalMs).toBe(7000);
  });

  it('time chips are never refilled by rebuys, standing or re-sitting; only newGame or the host', () => {
    const conns = connsOf(1);
    const h = setupTable({ others: 1, start: true, settings: { turnTimeSec: 10, timeChips: 1, rebuy: 'auto' } });
    const a = untilActor(h, conns);
    h.send(a, { type: 'timeChip' });
    expect(rec(h, a).timeChips).toBe(0);
    h.host({ cmd: 'setStack', playerId: pid(h, a), stack: 0 });
    playUntil(h, conns, handDone(h));
    h.host({ cmd: 'pause' });
    if (rec(h, a).stack === 0) h.send(a, { type: 'rebuy' });
    h.send(a, { type: 'stand' });
    h.send(a, { type: 'sit', seat: 5 });
    expect(rec(h, a).timeChips).toBe(0);
    h.host({ cmd: 'newGame' });
    expect(rec(h, a).timeChips).toBe(1);
  });

  it('a very late alarm forces one decision at a time and never rushes into extra hands', () => {
    const conns = connsOf(2);
    const h = setupTable({ others: 2, start: true, settings: { turnTimeSec: 10 } });
    untilActor(h, conns);
    const n = h.state.hand!.state.n;
    h.now += 10 * 60_000;
    h.alarm();
    h.alarm();
    assertLive(h);
    // One timeout per call at most for humans, so the hand is still going or just finished; no new deal at once.
    expect(h.state.hand!.state.n).toBe(n);
    expect(h.room.nextAlarmAt()!).toBeGreaterThan(h.now);
  });

  it('everyone disconnects mid-hand: the hand finishes by fallback, no new deals, dealing resumes on return', () => {
    const conns = connsOf(2);
    const h = setupTable({ others: 2, start: true, settings: { turnTimeSec: 0 }, roundTrip: true });
    untilActor(h, conns);
    for (const c of conns) h.drop(c);
    assertLive(h);
    expect(h.room.nextAlarmAt()).toBe(h.now + DISCONNECTED_FALLBACK_MS);
    h.until(handDone(h));
    expect(h.room.nextAlarmAt()).toBeNull();
    const handsBefore = h.state.handCount;
    h.tick(60 * 60_000);
    expect(h.state.handCount).toBe(handsBefore);
    h.connect('p1', 'token-p1-xyz');
    assertLive(h);
    expect(h.view('p1').nextHandAt).not.toBeNull();
  });

  it('the only human leaving a bot table: bots finish the hand and stop; nothing runs with nobody watching', () => {
    const h = setupTable({ others: 0, start: false, settings: { turnTimeSec: 0 } });
    h.host({ cmd: 'addBot', level: 'easy' });
    h.host({ cmd: 'addBot', level: 'medium' });
    h.send('h', { type: 'stand' });
    h.host({ cmd: 'start' });
    h.until(() => h.state.hand !== null);
    h.drop('h');
    assertLive(h);
    h.until(handDone(h));
    expect(h.room.nextAlarmAt()).toBeNull();
    h.connect('h', HOST_TOKEN);
    assertLive(h);
    h.until(dealtNo(h, 2));
  });

  it('a run-it-twice voter who stands up votes no at once; one who disconnects times out', () => {
    for (const leave of ['stand', 'drop'] as const) {
      for (let seed = 1; seed < 40; seed++) {
        const conns = connsOf(1);
        const h = setupTable({ seed, others: 1, start: true, settings: { turnTimeSec: 0, runItTwice: 'ask' }, roundTrip: true });
        playUntil(h, conns, () => h.state.hand?.state.waiting.kind === 'ritVote' || handDone(h)(), 'shove');
        if (h.state.hand!.state.waiting.kind !== 'ritVote') continue;
        if (leave === 'stand') {
          h.send('p1', { type: 'stand' });
          expect(h.state.hand!.state.waiting.kind).not.toBe('ritVote');
        } else {
          h.drop('p1');
          assertLive(h);
          expect(h.room.nextAlarmAt()).toBeLessThanOrEqual(h.now + RIT_VOTE_MS);
          h.until(() => h.state.hand!.state.waiting.kind !== 'ritVote');
        }
        h.until(handDone(h));
        break;
      }
    }
  });

  it('the acting player kicked, standing or made away with the timer off: the table moves on at once', () => {
    for (const how of ['kick', 'stand', 'setAway', 'away'] as const) {
      const conns = connsOf(2);
      const h = setupTable({ others: 2, start: true, settings: { turnTimeSec: 0 }, roundTrip: true });
      const a = untilActor(h, conns);
      const seq = h.state.hand!.state.seq;
      if (how === 'kick') h.host({ cmd: 'kick', playerId: pid(h, a) });
      else if (how === 'setAway') h.host({ cmd: 'setAway', playerId: pid(h, a), away: true });
      else if (how === 'stand') h.send(a, { type: 'stand' });
      else h.send(a, { type: 'away', away: true });
      expect(h.state.hand!.state.seq).toBeGreaterThan(seq);
      assertLive(h);
      playUntil(h, conns, handDone(h));
      assertLive(h);
    }
  });

  it('endGame and newGame from every phase leave a consistent room that can play again', () => {
    for (const at of ['lobby', 'between', 'live', 'paused', 'ended'] as const) {
      const conns = connsOf(1);
      const h = setupTable({ others: 1, start: at !== 'lobby', settings: { turnTimeSec: 0 }, roundTrip: true });
      if (at === 'between') playUntil(h, conns, () => h.state.handCount === 1);
      if (at === 'live' || at === 'paused') untilActor(h, conns);
      if (at === 'paused') h.host({ cmd: 'pause' });
      if (at === 'ended') h.host({ cmd: 'endGame' });
      h.host({ cmd: 'endGame' });
      assertLive(h);
      if (at === 'live' || at === 'paused') {
        h.host({ cmd: 'newGame' });
        expect(h.errors('h').at(-1)?.code).toBe('not_allowed');
        playUntil(h, conns, () => h.state.phase === 'ended');
      }
      if (at !== 'lobby') expect(h.state.phase).toBe('ended');
      h.host({ cmd: 'newGame' });
      ledgerBalances(h.view('h'));
      expect(h.view('h').ledger.every((r) => r.buyIn === 2000 && r.stack === 2000)).toBe(true);
      h.host({ cmd: 'start' });
      playUntil(h, conns, () => h.state.handCount >= 2);
      assertLive(h);
    }
  });

  it('chaos with snapshot round-trips: always an alarm or a person to wait for; invariants hold', () => {
    const conns = connsOf(3);
    const h = setupTable({
      seed: 21,
      others: 3,
      start: false,
      roundTrip: true,
      settings: { turnTimeSec: 0, runItTwice: 'ask', rebuy: 'approval', blindSchedule: { mode: 'minutes', interval: 1, multiplier: 1.5, levels: [] } },
    });
    h.host({ cmd: 'addBot', level: 'easy', seat: 5 });
    h.host({ cmd: 'start' });
    const rng = seededRandomInt(99);
    const online = new Set(conns);
    let deals = 0;
    let lastDeal = '';
    for (let i = 0; i < 4000; i++) {
      const r = rng(100);
      const c = conns[rng(conns.length)]!;
      if (!online.has(c)) {
        if (r < 30) {
          h.connect(c, c === 'h' ? HOST_TOKEN : `token-${c}-xyz`);
          online.add(c);
        }
      } else if (r < 40) {
        const a = actorConn(h, [...online]);
        if (a) {
          const legal = h.view(a).you.legal!;
          const pick = rng(4);
          if (pick === 0) h.actFor(a, 'fold');
          else if (pick === 1 && legal.canRaise) h.actFor(a, 'raise', legal.minRaiseTo + rng(Math.max(1, legal.maxRaiseTo - legal.minRaiseTo + 1)));
          else h.actFor(a, legal.canCheck ? 'check' : 'call');
          expect(h.errors(a).filter((e) => e.code === 'illegal_action' || e.code === 'not_your_turn')).toEqual([]);
        }
      } else if (r < 45) {
        h.drop(c);
        online.delete(c);
      } else if (r < 50) h.send(c, { type: 'away', away: rng(2) === 0 });
      else if (r < 53) h.send(c, { type: 'stand' });
      else if (r < 60) h.send(c, { type: 'sit', seat: rng(6) });
      else if (r < 63) h.send(c, { type: 'rebuy' });
      else if (r < 66) h.send(c, { type: 'ritVote', agree: rng(2) === 0 });
      else if (r < 67 && online.has('h')) h.host({ cmd: (['pause', 'resume'] as const)[rng(2)] });
      else if (r < 69 && online.has('h')) {
        const id = h.state.rebuyRequests[0];
        if (id) h.host({ cmd: 'approveRebuy', playerId: id });
      } else if (r < 70 && online.has('h')) h.host({ cmd: 'setAway', playerId: pid(h, c), away: rng(2) === 0 });
      else if (r < 71 && online.has('h')) h.host({ cmd: 'kick', playerId: pid(h, c) });
      else if (r < 72 && online.has('h')) h.host({ cmd: 'updateSettings', patch: { turnTimeSec: [0, 5, 30][rng(3)] } });
      else if (r < 73 && online.has('h')) h.host({ cmd: 'setBlindLevel', level: 1 + rng(4) });
      else if (r < 74 && online.has('h')) h.host({ cmd: 'setStack', playerId: pid(h, c), stack: rng(3) * 500 });
      else if (r < 75 && online.has('h')) h.host({ cmd: 'moveSeat', playerId: pid(h, c), seat: rng(7) });
      else if (r < 76 && online.has('h')) {
        const bot = h.state.players.find((p) => p.isBot && !p.removed);
        if (bot && rng(2) === 0) h.host({ cmd: 'kick', playerId: bot.id });
        else h.host({ cmd: 'addBot', level: 'medium' });
      } else if (r < 77 && online.has('h')) {
        const patches = [
          { rebuy: 'auto' },
          { rebuy: 'approval', maxRebuys: rng(3) },
          { rebuy: 'off' },
          { dealAwayPlayers: rng(2) === 0 },
          { runItTwice: 'always' },
          { smallBlind: 5 + rng(3) * 5, bigBlind: 20 + rng(3) * 10 },
          { blindSchedule: { mode: ['off', 'hands', 'orbits', 'minutes'][rng(4)], interval: 1 + rng(3), multiplier: 1.5, levels: [] } },
        ];
        h.host({ cmd: 'updateSettings', patch: patches[rng(patches.length)] });
      } else if (r < 78 && online.has('h')) {
        const cmd = (['endGame', 'newGame', 'start', 'stopAfterHand'] as const)[rng(4)];
        h.host(cmd === 'stopAfterHand' ? { cmd, value: true } : { cmd });
      } else {
        const next = h.room.nextAlarmAt();
        if (next !== null) {
          h.now = Math.max(h.now, next);
          h.alarm();
        } else h.now += 1000;
      }
      assertLive(h);
      const hand = h.state.hand?.state;
      if (hand && `${hand.n}@${h.state.hand!.startedAt}` !== lastDeal) {
        lastDeal = `${hand.n}@${h.state.hand!.startedAt}`;
        deals++;
      }
    }
    expect(deals).toBeGreaterThan(10);
  });
});

// ───────── blind schedule ─────────

describe('review: blind schedule', () => {
  it("'hands': the announced countdown matches when the level really changes, and levels only change between hands", () => {
    const conns = connsOf(2);
    const h = setupTable({ others: 2, start: true, settings: { turnTimeSec: 0, blindSchedule: { mode: 'hands', interval: 3, multiplier: 2, levels: [] } } });
    let announced: RoomView['blinds'] | null = null;
    for (let k = 1; k <= 10; k++) {
      h.until(dealtNo(h, k));
      const st = h.state.hand!.state;
      if (announced) {
        if (announced.remaining!.value === 0) expect(st.blinds.bb).toBe(announced.next!.bb);
        else expect(st.blinds.bb).toBe(announced.bb);
      }
      const bbDuring = st.blinds.bb;
      if (k === 2) h.host({ cmd: 'updateSettings', patch: { blindSchedule: { mode: 'hands', interval: 2, multiplier: 2, levels: [] } } });
      if (k === 5) h.host({ cmd: 'setBlindLevel', level: 1 }); // mid-hand jump: from the next hand
      if (k === 8) h.host({ cmd: 'updateSettings', patch: { smallBlind: 15, bigBlind: 30 } });
      playUntil(h, conns, handDone(h), 'fold');
      expect(h.state.hand!.state.blinds.bb).toBe(bbDuring);
      announced = h.view('h').blinds;
    }
  });

  it("'minutes': the clock stops while paused and while nobody is connected; levelEndsAt tells the truth", () => {
    const conns = connsOf(1);
    const h = setupTable({ others: 1, start: true, settings: { turnTimeSec: 5, blindSchedule: { mode: 'minutes', interval: 2, multiplier: 2, levels: [] } } });
    h.until(dealtNo(h, 1));
    const b = h.view('h').blinds;
    expect(b.levelEndsAt).not.toBeNull();
    const endsAt = b.levelEndsAt!;
    playUntil(h, conns, handDone(h), 'fold');
    h.host({ cmd: 'pause' });
    expect(h.view('h').blinds.levelEndsAt).toBeNull();
    const left = h.view('h').blinds.remaining!.value;
    h.tick(10 * 60_000);
    expect(h.view('h').blinds.remaining!.value).toBe(left);
    h.host({ cmd: 'resume' });
    const resumedEnds = h.view('h').blinds.levelEndsAt!;
    expect(resumedEnds).toBe(h.now + left);
    expect(resumedEnds).toBeGreaterThan(endsAt);
    for (const c of conns) h.drop(c);
    h.tick(30 * 60_000);
    h.connect('h', HOST_TOKEN);
    h.connect('p1', 'token-p1-xyz');
    // Nothing was dealt while nobody watched, and the level is still 1.
    expect(h.view('h').blinds.level).toBe(1);
    // Play through the level end: the level goes up at the first deal after levelEndsAt, never mid-hand.
    const target = h.view('h').blinds.levelEndsAt!;
    playUntil(h, conns, () => h.now >= target && h.state.hand !== null && h.state.hand.state.waiting.kind === 'complete', 'check');
    h.until(() => h.state.hand!.state.waiting.kind !== 'complete');
    expect(h.state.hand!.state.blinds.bb).toBe(40);
  });
});

// ───────── host role ─────────

describe('review: host role', () => {
  it('after a transfer the old host has no powers and there is exactly one host', () => {
    const h = setupTable({ others: 1, start: true });
    h.connect('spec', 'spectator-token-1');
    h.host({ cmd: 'transferHost', playerId: pid(h, 'spec') });
    expect(h.view('spec').you.isHost).toBe(true);
    expect(h.view('h').you.isHost).toBe(false);
    h.host({ cmd: 'pause' });
    expect(h.errors('h').at(-1)?.code).toBe('not_host');
    h.host({ cmd: 'transferHost', playerId: pid(h, 'h') });
    expect(h.view('spec').you.isHost).toBe(true);
    // The new host leaves: they stay the host and keep their record.
    h.drop('spec');
    expect(h.view('h').hostId).toBe(h.state.hostId);
    expect(h.view('h').players.some((p) => p.id === h.state.hostId)).toBe(true);
    h.connect('spec', 'spectator-token-1');
    h.host({ cmd: 'pause' }, 'spec');
    expect(h.view('h').phase).toBe('paused');
  });
});

// ───────── elimination ─────────

describe('review: elimination games', () => {
  it('places stay consistent with simultaneous bust-outs (bigger starting stack places better) and with the ledger', () => {
    let simultaneous = 0;
    for (let seed = 1; seed <= 12; seed++) {
      const conns = connsOf(4);
      const h = setupTable({ seed, others: 4, start: false, settings: { rebuy: 'off', turnTimeSec: 0 } });
      [300, 500, 700, 900, 1100].forEach((stack, i) => h.host({ cmd: 'setStack', playerId: pid(h, conns[i]!), stack }));
      h.host({ cmd: 'start' });
      while (h.state.phase !== 'ended') {
        const before = new Map(h.state.players.map((p) => [p.id, p.stack]));
        playUntil(h, conns, () => h.state.phase === 'ended' || handDone(h)(), 'shove');
        const st = h.state.hand!.state;
        const out = st.seats.filter((x) => h.state.players.find((p) => p.id === x.playerId)!.stack === 0 && before.get(x.playerId)! > 0);
        if (out.length > 1) {
          simultaneous++;
          const byStart = [...out].sort((a, b) => b.startStack - a.startStack || a.seat - b.seat);
          const places = byStart.map((x) => h.state.players.find((p) => p.id === x.playerId)!.place!);
          expect(places).toEqual([...places].sort((a, b) => a - b));
        }
        if (!ended(h)) h.until(() => h.state.phase === 'ended' || !handDone(h)());
      }
      const v = h.view('h');
      const standings = v.result!.standings;
      expect(standings.map((s) => s.place)).toEqual([1, 2, 3, 4, 5]);
      for (const s of standings) {
        const row = v.ledger.find((r) => r.playerId === s.playerId)!;
        expect(s.stack).toBe(row.stack);
        expect(s.net).toBe(row.net);
        expect(v.players.find((p) => p.id === s.playerId)!.place).toBe(s.place);
      }
      ledgerBalances(v);
    }
    expect(simultaneous).toBeGreaterThan(0);
  });
});

describe('review: elimination with a late joiner', () => {
  it('places stay distinct and in elimination order when someone joins after a bust-out', () => {
    const conns = [...connsOf(3), 'late'];
    const h = setupTable({ others: 3, start: false, settings: { rebuy: 'off', turnTimeSec: 0 } });
    h.host({ cmd: 'setStack', playerId: pid(h, 'p1'), stack: 10 });
    h.host({ cmd: 'start' });
    playUntil(h, conns.slice(0, 4), () => rec(h, 'p1').place !== null, 'fold');
    expect(rec(h, 'p1').place).toBe(4);
    h.connect('late', 'late-token-123');
    h.send('late', { type: 'sit', seat: 5 });
    const order: string[] = [pid(h, 'p1')];
    while (h.state.phase !== 'ended') {
      playUntil(h, conns, () => h.state.phase === 'ended' || handDone(h)(), 'shove');
      for (const p of h.state.players) if (p.place !== null && !order.includes(p.id) && !ended(h)) order.push(p.id);
      const places = h.state.players.filter((p) => p.place !== null).map((p) => p.place);
      expect(new Set(places).size).toBe(places.length);
      if (!ended(h)) h.until(() => h.state.phase === 'ended' || !handDone(h)());
    }
    const standings = h.view('h').result!.standings;
    const losers = standings.filter((s) => s.stack === 0).map((s) => s.playerId);
    // Out later = better place.
    expect(losers.reverse().slice(0, order.length)).toEqual(order.slice(0, losers.length));
    expect(standings.find((s) => s.playerId === pid(h, 'p1'))!.place).toBe(5);
  });
});

describe('review: dealing away players', () => {
  it.each([1, 2, 3, 4, 5, 6])('with dealAwayPlayers on, a hand is never dealt only to away players while someone present waits (seed %i)', (seed) => {
    const conns = connsOf(2);
    const h = setupTable({ seed, others: 2, start: true, settings: { turnTimeSec: 0, dealAwayPlayers: true } });
    h.until(dealtNo(h, 1));
    h.send('p2', { type: 'stand' });
    playUntil(h, conns, handDone(h), 'fold');
    h.until(dealtNo(h, 2));
    playUntil(h, conns, handDone(h), 'fold');
    h.send('h', { type: 'away', away: true });
    h.send('p1', { type: 'away', away: true });
    h.send('p2', { type: 'sit', seat: 2 });
    for (let k = 3; k <= 7; k++) {
      h.until(dealtNo(h, k));
      const st = h.state.hand!.state;
      const present = st.seats.filter((x) => !h.state.players.find((p) => p.id === x.playerId)!.away);
      expect(present.length).toBeGreaterThan(0);
      playUntil(h, conns, handDone(h), 'fold');
    }
  });
});

// ───────── snapshot ─────────

describe('review: snapshot safety', () => {
  it('stays bounded over a long game with chat, emotes, bots, sit/stand churn and rebuys', () => {
    const conns = connsOf(2);
    const h = setupTable({ others: 2, start: false, check: false, settings: { turnTimeSec: 0, rebuy: 'auto', nextHandDelaySec: 1 } });
    h.host({ cmd: 'addBot', level: 'easy' });
    h.host({ cmd: 'addBot', level: 'hard' });
    h.host({ cmd: 'start' });
    const size = () => JSON.stringify(h.room.snapshot()).length;
    let at100 = 0;
    for (let k = 1; k <= 150; k++) {
      playUntil(h, conns, () => h.state.hand !== null && h.state.hand.state.n === k && handDone(h)(), 'shove');
      for (const c of conns) {
        h.send(c, { type: 'rebuy' });
        h.send(c, { type: 'chat', text: `hand ${k} `.repeat(30) });
        h.send(c, { type: 'emote', emoji: '🔥' });
      }
      h.connect(`drive-by-${k}`, `drive-by-token-${k}`);
      h.drop(`drive-by-${k}`);
      if (k === 50) at100 = size();
      h.now += 2000;
    }
    expect(size()).toBeLessThan(at100 * 1.3);
    expect(size()).toBeLessThan(400_000);
  });
});

// ───────── views ─────────

describe('review: view consistency', () => {
  it('you.legal is only for the actor and everything it allows is accepted; can* flags match the server', () => {
    const conns = connsOf(3);
    const h = setupTable({ seed: 8, others: 3, start: true, settings: { turnTimeSec: 0, rebuy: 'auto' } });
    h.connect('spec', 'spectator-token-1');
    const rng = seededRandomInt(3);
    for (let i = 0; i < 600; i++) {
      const withLegal = [...conns, 'spec'].filter((c) => h.view(c).you.legal !== null);
      expect(withLegal.length).toBeLessThanOrEqual(1);
      const a = withLegal[0];
      if (a) {
        const v = h.view(a);
        expect(v.hand!.toAct).toBe(v.you.seat);
        const legal = v.you.legal!;
        const options: [string, number?][] = [['fold']];
        if (legal.canCheck) options.push(['check']);
        else options.push(['call']);
        if (legal.canRaise) options.push(['raise', legal.minRaiseTo], ['raise', legal.maxRaiseTo]);
        const [action, amount] = options[rng(options.length)]!;
        const errs = h.errors(a).length;
        h.actFor(a, action as 'fold', amount);
        expect(h.errors(a).length).toBe(errs);
      } else {
        for (const c of conns) {
          const you = h.view(c).you;
          const errs = h.errors(c).length;
          if (you.canRebuy) {
            h.send(c, { type: 'rebuy' });
            expect(h.errors(c).length).toBe(errs);
          }
          if (you.canShow && rng(3) === 0) {
            h.send(c, { type: 'show', cards: 'both' });
            expect(h.errors(c).length).toBe(errs);
          }
          if (!you.canShow && h.state.hand?.state.waiting.kind === 'complete') {
            h.send(c, { type: 'show', cards: 0 });
            expect(h.errors(c).length).toBe(errs + 1);
          }
        }
        const next = h.room.nextAlarmAt();
        if (next === null) break;
        h.now = Math.max(h.now, next);
        h.alarm();
      }
      // players / seats / requests agree with each other; stacks plus bets agree with the ledger.
      const v = h.view('spec');
      for (const [seat, id] of v.seats.entries()) if (id) expect(v.players.find((p) => p.id === id)!.seat).toBe(seat);
      for (const p of v.players) if (p.seat !== null) expect(v.seats[p.seat]).toBe(p.id);
      for (const id of v.rebuyRequests) expect(v.players.some((p) => p.id === id)).toBe(true);
      for (const r of v.ledger) {
        const p = v.players.find((q) => q.id === r.playerId);
        const hs = v.hand && v.hand.stage !== 'complete' ? v.hand.seats.find((x) => x.playerId === r.playerId) : undefined;
        if (p) expect(p.stack + (hs ? hs.committed : 0)).toBe(r.stack);
      }
    }
  });
});

