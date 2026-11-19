import { describe, expect, it } from 'vitest';
import { actorConn, connsOf, setupTable, untilActor, type Harness } from './testkit';

/** Check/call (or go all in when `shove`) for whoever acts until `pred` holds. */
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

describe('elimination games and the end of the game', () => {
  it("rebuy 'off': places by elimination, the game ends by itself with standings", () => {
    const conns = connsOf(3);
    const h = setupTable({ others: 3, start: true, roundTrip: true, settings: { rebuy: 'off', turnTimeSec: 0 } });
    h.host({ cmd: 'setStack', playerId: h.playerId('p1'), stack: 40 });
    h.host({ cmd: 'setStack', playerId: h.playerId('p2'), stack: 300 });
    playUntil(h, conns, () => h.state.phase === 'ended', true);
    const v = h.view('h');
    expect(v.result).not.toBeNull();
    const standings = v.result!.standings;
    expect(standings).toHaveLength(4);
    expect(standings.map((s) => s.place)).toEqual([1, 2, 3, 4]);
    expect(standings[0]!.stack).toBe(v.ledger.reduce((a, r) => a + r.buyIn - r.cashOut, 0));
    expect(standings.slice(1).every((s) => s.stack === 0)).toBe(true);
    // Places on the players match the standings.
    for (const s of standings) expect(v.players.find((p) => p.id === s.playerId)!.place).toBe(s.place);
    expect(v.nextHandAt).toBeNull();
    // The game stays over.
    h.tick(60_000);
    expect(h.view('h').phase).toBe('ended');
  });

  it('endGame during a hand waits for it to finish; standings include players who stood up', () => {
    const conns = connsOf(2);
    const h = setupTable({ others: 2, start: true, settings: { turnTimeSec: 0 } });
    untilActor(h, conns);
    h.host({ cmd: 'setStack', playerId: h.playerId('p2'), stack: 1234 });
    h.host({ cmd: 'endGame' });
    expect(h.view('h').phase).toBe('running');
    playUntil(h, conns, () => h.state.phase === 'ended');
    const v = h.view('h');
    expect(v.result!.standings).toHaveLength(3);
    const stacks = v.result!.standings.map((s) => s.stack);
    expect([...stacks].sort((a, b) => b - a)).toEqual(stacks);
    expect(v.players.find((p) => p.id === h.playerId('p2'))!.stack).toBe(1234); // deferred setStack applied
    expect(v.ledger.reduce((a, r) => a + r.net, 0)).toBe(0);
    h.send('p1', { type: 'sit', seat: 7 });
    expect(h.errors('p1').at(-1)?.code).toBe('not_allowed');
  });

  it('endGame with no live hand ends at once', () => {
    const h = setupTable({ others: 1 });
    h.host({ cmd: 'endGame' });
    expect(h.errors('h').at(-1)?.code).toBe('not_allowed'); // lobby
    h.host({ cmd: 'start' });
    h.host({ cmd: 'endGame' });
    expect(h.view('h').phase).toBe('ended');
  });

  it('newGame resets everything but chat, and is refused during a hand', () => {
    const conns = connsOf(1);
    const h = setupTable({ others: 1, start: true, settings: { timeChips: 2, turnTimeSec: 0 } });
    h.send('p1', { type: 'chat', text: 'gl hf' });
    playUntil(h, conns, () => h.state.handCount >= 2);
    h.until(() => h.state.hand!.state.waiting.kind !== 'complete');
    h.host({ cmd: 'newGame' });
    expect(h.errors('h').at(-1)?.code).toBe('not_allowed');
    h.host({ cmd: 'setBlindLevel', level: 3 });
    playUntil(h, conns, () => h.state.hand!.state.waiting.kind === 'complete');
    h.host({ cmd: 'pause' });
    h.host({ cmd: 'newGame' });
    const v = h.view('h');
    expect(v).toMatchObject({ phase: 'lobby', handCount: 0, hand: null, result: null, nextHandAt: null, stats: {} });
    expect(v.blinds.level).toBe(1);
    expect(v.ledger.map((r) => [r.buyIn, r.cashOut, r.stack, r.net, r.rebuys])).toEqual([
      [2000, 0, 2000, 0, 0],
      [2000, 0, 2000, 0, 0],
    ]);
    expect(v.players.every((p) => p.timeChips === 2)).toBe(true);
    expect(h.store.listHands(null, 10)).toEqual([]);
    expect(h.state.chat.map((m) => m.text)).toEqual(['gl hf']);
    h.connect('late', 'late-token-1');
    expect(h.last('late', 'welcome')!.chat.map((m) => m.text)).toEqual(['gl hf']);
    h.host({ cmd: 'start' });
    playUntil(h, conns, () => h.state.handCount >= 1);
    expect(h.state.hand!.state.n).toBe(1);
  });
});

describe('pause, resume, stopAfterHand', () => {
  it('pause lets the live hand finish and deals no more until resume', () => {
    const conns = connsOf(1);
    const h = setupTable({ others: 1, start: true, settings: { turnTimeSec: 0 } });
    untilActor(h, conns);
    h.host({ cmd: 'pause' });
    expect(h.view('h').phase).toBe('paused');
    playUntil(h, conns, () => h.state.hand!.state.waiting.kind === 'complete');
    expect(h.view('h').nextHandAt).toBeNull();
    expect(h.room.nextAlarmAt()).toBeNull();
    h.host({ cmd: 'pause' });
    expect(h.errors('h').at(-1)?.code).toBe('not_allowed');
    h.host({ cmd: 'resume' });
    expect(h.view('h').phase).toBe('running');
    expect(h.view('h').nextHandAt).not.toBeNull();
    h.until(() => h.state.handCount === 1 && h.state.hand!.state.n === 2);
  });

  it('stopAfterHand pauses at the end of the current hand, or at once between hands', () => {
    const conns = connsOf(1);
    const h = setupTable({ others: 1, start: true, settings: { turnTimeSec: 0 } });
    untilActor(h, conns);
    h.host({ cmd: 'stopAfterHand', value: true });
    expect(h.view('h')).toMatchObject({ phase: 'running', stopAfterHand: true });
    h.host({ cmd: 'stopAfterHand', value: false });
    expect(h.view('h').stopAfterHand).toBe(false);
    h.host({ cmd: 'stopAfterHand', value: true });
    playUntil(h, conns, () => h.state.hand!.state.waiting.kind === 'complete');
    expect(h.view('h')).toMatchObject({ phase: 'paused', stopAfterHand: false, nextHandAt: null });
    h.host({ cmd: 'resume' });
    h.host({ cmd: 'stopAfterHand', value: true });
    expect(h.view('h')).toMatchObject({ phase: 'paused', stopAfterHand: false });
  });

  it('start needs the lobby and two seated players with chips', () => {
    const h = setupTable({ others: 1, sit: false });
    h.send('h', { type: 'sit', seat: 0 });
    h.host({ cmd: 'start' });
    expect(h.errors('h').at(-1)?.code).toBe('not_allowed');
    h.send('p1', { type: 'sit', seat: 1 });
    h.host({ cmd: 'start' });
    expect(h.view('h').phase).toBe('running');
    h.host({ cmd: 'start' });
    expect(h.errors('h').at(-1)?.code).toBe('not_allowed');
  });

  it('no hand is dealt while no human is connected, and dealing resumes on reconnect', () => {
    const conns = connsOf(0);
    const h = setupTable({ others: 0 });
    h.host({ cmd: 'addBot', level: 'easy' });
    h.host({ cmd: 'addBot', level: 'easy' });
    h.host({ cmd: 'start' });
    playUntil(h, conns, () => h.state.handCount >= 1);
    h.drop('h');
    h.until(() => h.state.hand!.state.waiting.kind === 'complete');
    expect(h.view('h').nextHandAt).not.toBeNull(); // last view the host saw
    expect(h.state.nextHandAt).toBeNull();
    expect(h.room.nextAlarmAt()).toBeNull();
    h.connect('h', 'host-token-000');
    expect(h.view('h').nextHandAt).toBe(h.now + 1500);
  });
});

describe('settings', () => {
  it('in the lobby a new starting stack or time chips updates everyone seated', () => {
    const h = setupTable({ others: 2 });
    h.host({ cmd: 'addBot', level: 'easy' });
    h.host({ cmd: 'updateSettings', patch: { startingStack: 5000, timeChips: 4 } });
    const v = h.view('h');
    expect(v.settings).toMatchObject({ startingStack: 5000, rebuyAmount: 5000, timeChips: 4 });
    expect(v.players.every((p) => p.stack === 5000 && p.timeChips === 4)).toBe(true);
    expect(v.ledger.every((r) => r.buyIn === 5000 && r.net === 0)).toBe(true);
    expect(h.last('h', 'state')!.events).toContainEqual({
      t: 'notice',
      text: 'The host changed starting stack 2,000 → 5,000, time chips 2 → 4, restock amount 2,000 → 5,000',
    });
    // rebuyAmount only follows when it was equal and not itself in the patch.
    h.host({ cmd: 'updateSettings', patch: { startingStack: 3000, rebuyAmount: 100 } });
    expect(h.view('h').settings).toMatchObject({ startingStack: 3000, rebuyAmount: 100 });
    h.host({ cmd: 'updateSettings', patch: { startingStack: 4000 } });
    expect(h.view('h').settings.rebuyAmount).toBe(100);
  });

  it('maxSeats cannot drop below an occupied seat; other fields still apply', () => {
    const h = setupTable({ others: 2 });
    h.send('p2', { type: 'stand' });
    h.send('p2', { type: 'sit', seat: 6 });
    h.host({ cmd: 'updateSettings', patch: { maxSeats: 4, bigBlind: 50 } });
    expect(h.errors('h').at(-1)?.code).toBe('not_allowed');
    expect(h.view('h').settings).toMatchObject({ maxSeats: 9, bigBlind: 50 });
    h.host({ cmd: 'updateSettings', patch: { maxSeats: 7 } });
    expect(h.view('h').seats).toHaveLength(7);
  });

  it('mid-game changes apply to the next hand, never the live one', () => {
    const conns = connsOf(1);
    const h = setupTable({ others: 1, start: true, settings: { turnTimeSec: 30 } });
    const actor = untilActor(h, conns);
    const deadline = h.view('h').hand!.actionDeadline;
    h.host({ cmd: 'updateSettings', patch: { turnTimeSec: 10, sevenDeuceBounty: 50, startingStack: 9999, autoMuck: false } });
    expect(h.view('h').hand!.actionDeadline).toBe(deadline);
    expect(h.state.hand!.state.options).toMatchObject({ sevenDeuceBounty: 0, autoMuck: true });
    // Seated stacks are not touched once the game has started.
    expect(h.view('h').ledger.every((r) => r.buyIn === 2000)).toBe(true);
    h.actFor(actor, 'call');
    const next = actorConn(h, conns)!;
    expect(h.view(next).hand!.actionDeadline).toBe(h.now + 10_000);
    playUntil(h, conns, () => h.state.hand!.state.n === 2 && h.state.hand!.state.waiting.kind !== 'complete');
    expect(h.state.hand!.state.options).toMatchObject({ sevenDeuceBounty: 50, autoMuck: false });
  });
});
