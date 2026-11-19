import { describe, expect, it } from 'vitest';
import type { GameEvent } from '../protocol';
import {
  DEAL_RESUME_DELAY_MS,
  DISCONNECTED_FALLBACK_MS,
  SHOWDOWN_DELAY_MS,
  STREET_DELAY_MS,
} from './constants';
import { actorConn, connsOf, setupTable, untilActor, type Harness } from './testkit';

function eventsSince(h: Harness, conn: string, from: number): GameEvent[] {
  return h
    .messages(conn)
    .slice(from)
    .flatMap((m) => (m.type === 'state' ? m.events : []));
}

function logSince(h: Harness, conn: string, from: number): string[] {
  return h
    .messages(conn)
    .slice(from)
    .flatMap((m) => (m.type === 'state' ? m.log.map((e) => e.text) : []));
}

/** Check or call for whoever is to act until the hand is over. */
function checkDown(h: Harness, conns: string[], untilN?: number): void {
  const n = untilN ?? h.state.hand!.state.n;
  for (let i = 0; i < 500; i++) {
    const hand = h.state.hand;
    if (hand && hand.state.n === n && hand.state.waiting.kind === 'complete') return;
    const c = actorConn(h, conns);
    if (c) h.actFor(c, h.view(c).you.legal!.canCheck ? 'check' : 'call');
    else {
      const next = h.room.nextAlarmAt();
      if (next === null) throw new Error('stuck');
      h.now = Math.max(h.now, next);
      h.alarm();
    }
  }
  throw new Error('checkDown did not finish');
}

describe('a full hand, message by message', () => {
  it('deals, paces streets, shows the right things to the right people', () => {
    const conns = connsOf(2);
    const h = setupTable({ others: 2, settings: { turnTimeSec: 20, nextHandDelaySec: 3 }, roundTrip: true });
    h.host({ cmd: 'start' });
    const startAt = h.now;
    expect(h.view('h')).toMatchObject({ phase: 'running', nextHandAt: startAt + DEAL_RESUME_DELAY_MS, hand: null });
    expect(h.room.nextAlarmAt()).toBe(startAt + DEAL_RESUME_DELAY_MS);
    h.tick(DEAL_RESUME_DELAY_MS - 1);
    expect(h.state.hand).toBeNull();
    const mark = h.messages('h').length;
    h.tick(1);
    const dealtAt = h.now;
    const v = h.view('h');
    const hand = v.hand!;
    expect(hand).toMatchObject({ n: 1, stage: 'betting', street: 'preflop', sb: 10, bb: 20, ante: 0 });
    expect(v.nextHandAt).toBeNull();
    expect(eventsSince(h, 'h', mark).map((e) => e.t)).toEqual(['handStart', 'post', 'post', 'deal']);
    const logs = logSince(h, 'h', mark);
    expect(logs[0]).toMatch(/^-- Hand #1 -- Dealer: (Host|P1|P2)\. Blinds 10\/20$/);
    expect(logs.slice(1)).toEqual([expect.stringMatching(/posts the small blind of 10$/), expect.stringMatching(/posts the big blind of 20$/)]);

    // Three players: the button acts first preflop.
    expect(hand.toAct).toBe(hand.buttonSeat);
    const actor = actorConn(h, conns)!;
    expect(h.view(actor).you.seat).toBe(hand.toAct);
    expect(hand.actionDeadline).toBe(dealtAt + 20_000);
    expect(hand.actionTotalMs).toBe(20_000);
    expect(h.room.nextAlarmAt()).toBe(dealtAt + 20_000);
    for (const c of conns) {
      const view = h.view(c);
      expect(view.you.legal === null).toBe(c !== actor);
      for (const seat of view.hand!.seats) {
        if (seat.seat === view.you.seat) expect(seat.cards!.every((x) => x !== null)).toBe(true);
        else expect(seat.cards).toEqual([null, null]);
      }
    }
    expect(h.view(actor).you.legal).toEqual({ canCheck: false, callAmount: 20, canRaise: true, minRaiseTo: 40, maxRaiseTo: 2000 });

    // Wrong player, stale seq, illegal action.
    const other = conns.find((c) => c !== actor)!;
    h.send(other, { type: 'act', hand: 1, seq: hand.seq, action: 'call' });
    expect(h.errors(other).at(-1)?.code).toBe('not_your_turn');
    const before = h.messages(actor).length;
    h.send(actor, { type: 'act', hand: 1, seq: hand.seq + 5, action: 'call' });
    h.send(actor, { type: 'act', hand: 0, seq: hand.seq, action: 'call' });
    expect(h.messages(actor).length).toBe(before); // silently ignored
    h.send(actor, { type: 'act', hand: 1, seq: hand.seq, action: 'check' });
    expect(h.errors(actor).at(-1)?.code).toBe('illegal_action');
    h.send(actor, { type: 'act', hand: 1, seq: hand.seq, action: 'raise', amount: 30 });
    expect(h.errors(actor).at(-1)?.code).toBe('illegal_action');

    h.now += 1000;
    const m2 = h.messages('h').length;
    h.actFor(actor, 'raise', 60);
    expect(eventsSince(h, 'h', m2)).toEqual([{ t: 'action', seat: hand.toAct, action: 'raise', amount: 60, allIn: false, auto: false }]);
    expect(logSince(h, 'h', m2)).toEqual([expect.stringMatching(/ raises to 60$/)]);
    const next = h.view('h').hand!;
    expect(next.actionDeadline).toBe(h.now + 20_000);
    expect(next.currentBet).toBe(60);
    expect(next.totalPot).toBe(90);

    // Everyone calls: the betting round ends, then the flop comes STREET_DELAY_MS later.
    let c = actorConn(h, conns)!;
    h.actFor(c, 'call');
    c = actorConn(h, conns)!;
    const m3 = h.messages('h').length;
    h.actFor(c, 'call');
    const between = h.view('h').hand!;
    expect(between).toMatchObject({ stage: 'betting', toAct: null, actionDeadline: null, totalPot: 180 });
    expect(eventsSince(h, 'h', m3).map((e) => e.t)).toEqual(['action', 'collect']);
    expect(h.room.nextAlarmAt()).toBe(h.now + STREET_DELAY_MS);
    h.tick(STREET_DELAY_MS - 1);
    expect(h.view('h').hand!.boards[0]).toEqual([]);
    const m4 = h.messages('h').length;
    h.tick(1);
    const flop = h.view('h').hand!;
    expect(flop.street).toBe('flop');
    expect(flop.boards[0]).toHaveLength(3);
    expect(eventsSince(h, 'h', m4)).toEqual([{ t: 'street', street: 'flop', board: 0, cards: flop.boards[0] }]);
    expect(logSince(h, 'h', m4)[0]).toMatch(/^Flop: \[[0-9JQKA]+[♠♥♦♣], [0-9JQKA]+[♠♥♦♣], [0-9JQKA]+[♠♥♦♣]\]$/);
    expect(flop.seats.every((s) => s.lastAction === null && s.bet === 0)).toBe(true);

    // Check it down to the river; the showdown waits SHOWDOWN_DELAY_MS.
    for (let street = 0; street < 3; street++) {
      for (let k = 0; k < 3; k++) h.actFor(actorConn(h, conns)!, 'check');
      if (street < 2) h.tick(STREET_DELAY_MS);
    }
    expect(h.view('h').hand!.stage).toBe('showdown');
    expect(h.room.nextAlarmAt()).toBe(h.now + SHOWDOWN_DELAY_MS);
    const m5 = h.messages('h').length;
    h.tick(SHOWDOWN_DELAY_MS);
    const done = h.view('h');
    expect(done.hand!.stage).toBe('complete');
    expect(done.handCount).toBe(1);
    expect(done.nextHandAt).toBe(h.now + 3000);
    const ev = eventsSince(h, 'h', m5).map((e) => e.t);
    expect(ev).toContain('win');
    expect(ev.at(-1)).toBe('handEnd');
    const lines = logSince(h, 'h', m5);
    expect(lines.some((l) => / wins \d+ from the pot with /.test(l))).toBe(true);
    expect(lines.at(-1)).toBe('-- End of hand #1 --');
    // Shown cards are visible to everyone; the winner's results match the view.
    const res = done.hand!.results!;
    expect(res.reduce((a, r) => a + r.amount, 0)).toBe(180);
    const ledgerSum = done.ledger.reduce((a, r) => a + r.stack, 0);
    expect(ledgerSum).toBe(6000);
    expect(done.stats[h.playerId('h')]).toMatchObject({ hands: 1, vpip: 1, sawFlop: 1, wentToShowdown: 1 });
    // The next hand comes by itself.
    h.tick(3000);
    expect(h.view('h').hand!.n).toBe(2);
  });

  it('pump runs expired deadlines before a late message, so the late click is stale', () => {
    const conns = connsOf(1);
    const h = setupTable({ others: 1, settings: { turnTimeSec: 10 }, start: true });
    const actor = untilActor(h, conns);
    const hand = h.view(actor).hand!;
    h.now += 10_001; // the alarm never fired
    h.send(actor, { type: 'act', hand: hand.n, seq: hand.seq, action: 'call' });
    const auto = h.messages(actor).flatMap((m) => (m.type === 'state' ? m.events : [])).find((e) => e.t === 'action');
    expect(auto).toMatchObject({ action: 'fold', auto: true });
    expect(h.errors(actor)).toEqual([]);
  });

  it('handleAlarm is harmless early, late and twice', () => {
    const h = setupTable({ others: 1, start: true });
    const due = h.room.nextAlarmAt()!;
    h.now = due - 100;
    h.alarm();
    expect(h.state.hand).toBeNull();
    h.now = due + 5000;
    h.alarm();
    const seq = h.state.hand!.state.seq;
    h.alarm();
    h.alarm();
    expect(h.state.hand!.state.seq).toBe(seq);
  });
});

describe('timeouts, away and time chips', () => {
  it('a timeout auto-checks or folds, and enough of them make the player away', () => {
    const conns = connsOf(2);
    const h = setupTable({ others: 2, settings: { turnTimeSec: 10, awayAfterTimeouts: 2 }, start: true, roundTrip: true });
    const sleeper = h.playerId('p2');
    let timeouts = 0;
    for (let i = 0; i < 2000 && h.view('h').players.find((p) => p.id === sleeper)!.status !== 'away'; i++) {
      const c = actorConn(h, conns);
      if (c && c !== 'p2') {
        h.actFor(c, h.view(c).you.legal!.canCheck ? 'check' : 'call');
        continue;
      }
      const mark = h.messages('h').length;
      h.now = h.room.nextAlarmAt()!;
      h.alarm();
      const autos = eventsSince(h, 'h', mark).filter((e) => e.t === 'action' && e.auto);
      timeouts += autos.length;
      for (const a of autos) {
        if (a.t !== 'action') continue;
        expect(['check', 'fold']).toContain(a.action);
        expect(a.amount).toBe(0);
      }
    }
    expect(timeouts).toBe(2);
    const p2 = h.view('h').players.find((p) => p.id === sleeper)!;
    expect(p2.status).toBe('away');
    expect(h.state.log.some((e) => e.text === 'P2 is away (timed out 2 times in a row)')).toBe(true);
    expect(h.state.log.some((e) => / \(auto\)$/.test(e.text))).toBe(true);
    // Away players are not dealt in.
    checkDown(h, conns);
    h.until(() => h.state.hand!.state.n > h.state.handCount);
    expect(h.state.hand!.state.seats.map((s) => s.playerId)).not.toContain(sleeper);
    // Coming back deals them in again.
    h.send('p2', { type: 'away', away: false });
    checkDown(h, conns);
    h.until(() => h.state.hand!.state.n > h.state.handCount);
    expect(h.state.hand!.state.seats.map((s) => s.playerId)).toContain(sleeper);
  });

  it('a voluntary action resets the timeout count', () => {
    const conns = connsOf(1);
    const h = setupTable({ others: 1, settings: { turnTimeSec: 10, awayAfterTimeouts: 2 }, start: true });
    const pid = h.playerId('p1');
    const rec = () => h.state.players.find((p) => p.id === pid)!;
    let sawOne = false;
    for (let i = 0; i < 500 && h.state.handCount < 6; i++) {
      const c = actorConn(h, conns);
      if (c === 'h') h.actFor('h', h.view('h').you.legal!.canCheck ? 'check' : 'call');
      else if (c === 'p1' && rec().timeouts === 1) {
        sawOne = true;
        h.actFor('p1', h.view('p1').you.legal!.canCheck ? 'check' : 'call');
        expect(rec().timeouts).toBe(0);
      } else {
        h.now = h.room.nextAlarmAt()!;
        h.alarm();
      }
      expect(rec().away).toBe(false);
    }
    expect(sawOne).toBe(true);
  });

  it('time chips extend the deadline and total on your own turn only', () => {
    const conns = connsOf(1);
    const h = setupTable({ others: 1, settings: { turnTimeSec: 10, timeChips: 1, timeChipSec: 25 }, start: true });
    const actor = untilActor(h, conns);
    const other = actor === 'h' ? 'p1' : 'h';
    h.send(other, { type: 'timeChip' });
    expect(h.errors(other).at(-1)?.code).toBe('not_allowed');
    const before = h.view(actor).hand!;
    h.now += 4000;
    const mark = h.messages(other).length;
    h.send(actor, { type: 'timeChip' });
    const after = h.view(other).hand!;
    expect(after.actionDeadline).toBe(before.actionDeadline! + 25_000);
    expect(after.actionTotalMs).toBe(35_000);
    expect(eventsSince(h, other, mark)).toEqual([{ t: 'timeChip', seat: before.toAct }]);
    expect(h.view(other).players.find((p) => p.id === h.playerId(actor))!.timeChips).toBe(0);
    expect(h.room.nextAlarmAt()).toBe(after.actionDeadline);
    h.send(actor, { type: 'timeChip' });
    expect(h.errors(actor).at(-1)?.code).toBe('not_allowed');
    // Chips do not refill with the next hand.
    h.actFor(actor, 'fold');
    const next = untilActor(h, conns);
    expect(h.view(next).players.find((p) => p.id === h.playerId(actor))!.timeChips).toBe(0);
  });

  it('time chips need a running clock', () => {
    const conns = connsOf(1);
    const h = setupTable({ others: 1, settings: { turnTimeSec: 0 }, start: true });
    const actor = untilActor(h, conns);
    expect(h.view(actor).hand!.actionDeadline).toBeNull();
    h.send(actor, { type: 'timeChip' });
    expect(h.errors(actor).at(-1)?.code).toBe('not_allowed');
  });

  it('a disconnected player gets a 30s fallback deadline when there is no turn timer', () => {
    const conns = connsOf(2);
    const h = setupTable({ others: 2, settings: { turnTimeSec: 0 }, start: true });
    const actor = untilActor(h, conns);
    const watcher = conns.find((c) => c !== actor)!;
    expect(h.view(watcher).hand!.actionDeadline).toBeNull();
    expect(h.room.nextAlarmAt()).toBeNull();
    h.drop(actor);
    expect(h.view(watcher).hand!.actionDeadline).toBe(h.now + DISCONNECTED_FALLBACK_MS);
    expect(h.view(watcher).hand!.actionTotalMs).toBe(DISCONNECTED_FALLBACK_MS);
    // Reconnecting removes it again.
    h.now += 5000;
    h.connect(actor, actor === 'h' ? 'host-token-000' : `token-${actor}-xyz`);
    expect(h.view(watcher).hand!.actionDeadline).toBeNull();
    h.drop(actor);
    const seq = h.state.hand!.state.seq;
    h.tick(DISCONNECTED_FALLBACK_MS - 1);
    expect(h.state.hand!.state.seq).toBe(seq);
    h.tick(1);
    expect(h.state.hand!.state.seq).toBe(seq + 1);
    expect(h.state.hand!.state.log.at(-1)).toMatchObject({ auto: true });
  });

  it('an away player is auto-acted the instant action reaches them; dealAwayPlayers deals them in', () => {
    const conns = connsOf(2);
    const h = setupTable({ others: 2, settings: { dealAwayPlayers: true, turnTimeSec: 0 }, start: true });
    h.send('p2', { type: 'away', away: true });
    for (let n = 0; n < 4; n++) {
      h.until(() => h.state.hand !== null && h.state.hand.state.waiting.kind !== 'complete');
      const st = h.state.hand!.state;
      expect(st.seats.some((s) => s.playerId === h.playerId('p2'))).toBe(true);
      // p2 never has to act
      expect(h.view('p2').you.legal).toBeNull();
      checkDown(h, conns.filter((c) => c !== 'p2'));
    }
    // Only away players left present → no deal.
    h.send('h', { type: 'away', away: true });
    h.send('p1', { type: 'away', away: true });
    h.until(() => h.state.hand!.state.waiting.kind === 'complete');
    expect(h.view('h').nextHandAt).toBeNull();
  });
});

describe('standing up and kicking mid-hand', () => {
  it('stand folds when action reaches the player and frees the seat when the hand ends', () => {
    const conns = connsOf(3);
    const h = setupTable({ others: 3, settings: { turnTimeSec: 0 }, start: true });
    const actor = untilActor(h, conns);
    const leaver = conns.find((c) => c !== actor && h.view(c).hand!.seats.some((s) => s.seat === h.view(c).you.seat))!;
    const leaverId = h.playerId(leaver);
    const seat = h.view(leaver).you.seat!;
    h.send(leaver, { type: 'stand' });
    expect(h.view('h').seats[seat]).toBe(leaverId); // still seated while dealt in
    // Others play on; when it is the leaver's turn they fold automatically.
    for (let i = 0; i < 200 && h.state.hand!.state.waiting.kind !== 'complete'; i++) {
      const hs = h.state.hand!.state.seats.find((s) => s.seat === seat)!;
      if (hs.folded) break;
      const c = actorConn(h, conns.filter((x) => x !== leaver));
      if (c) h.actFor(c, h.view(c).you.legal!.canCheck ? 'check' : 'call');
      else h.tick(1000);
    }
    const folded = h.state.hand!.state.log.find((a) => a.seat === seat && a.type === 'fold');
    expect(folded?.auto).toBe(true);
    checkDown(h, conns.filter((x) => x !== leaver));
    expect(h.view('h').seats[seat]).toBeNull();
    expect(h.view(leaver).you.seat).toBeNull();
    expect(h.view('h').ledger.find((r) => r.playerId === leaverId)!.stack).toBe(h.state.players.find((p) => p.id === leaverId)!.stack);
  });

  it('standing on your turn folds immediately; standing when not dealt in leaves at once', () => {
    const conns = connsOf(2);
    const h = setupTable({ others: 2, start: true });
    const actor = untilActor(h, conns);
    const seat = h.view(actor).you.seat!;
    h.send(actor, { type: 'stand' });
    expect(h.state.hand!.state.seats.find((s) => s.seat === seat)!.folded).toBe(true);
    // Someone who sits during a hand is dealt in from the next one and can stand at once.
    h.connect('late', 'late-token-1', 'Late');
    h.send('late', { type: 'sit', seat: 7 });
    expect(h.state.hand!.state.seats.some((s) => s.seat === 7)).toBe(false);
    h.send('late', { type: 'stand' });
    expect(h.view('late').you.seat).toBeNull();
    h.send('late', { type: 'sit', seat: 7 });
    const n = h.state.hand!.state.n;
    checkDown(h, conns.filter((c) => c !== actor));
    h.until(() => h.state.hand!.state.n === n + 1);
    expect(h.state.hand!.state.seats.some((s) => s.seat === 7)).toBe(true);
  });

  it('kicking a bot mid-hand removes it at the end of the hand but keeps its ledger row', () => {
    const conns = connsOf(1);
    const h = setupTable({ others: 1, settings: { turnTimeSec: 0 }, start: false });
    h.host({ cmd: 'addBot', level: 'medium' });
    h.host({ cmd: 'start' });
    untilActor(h, conns);
    const bot = h.view('h').players.find((p) => p.isBot)!;
    h.host({ cmd: 'kick', playerId: bot.id });
    expect(h.view('h').seats[bot.seat!]).toBe(bot.id);
    checkDown(h, conns);
    const v = h.view('h');
    expect(v.players.some((p) => p.id === bot.id)).toBe(false);
    expect(v.seats.includes(bot.id)).toBe(false);
    expect(v.ledger.find((r) => r.playerId === bot.id)).toBeDefined();
    expect(v.ledger.reduce((a, r) => a + r.net, 0)).toBe(0);
    // Kicking a human between hands just stands them up.
    h.host({ cmd: 'kick', playerId: h.playerId('p1') });
    expect(h.view('p1').you.seat).toBeNull();
    expect(h.view('h').nextHandAt).toBeNull();
  });
});
