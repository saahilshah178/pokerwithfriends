/**
 * Behaviour added after the independent review: the waiting-for-big-blind
 * flag, host approval for removed players, locked standings and unique names.
 */
import { describe, expect, it } from 'vitest';
import { actorConn, connsOf, setupTable, type Harness } from './testkit';

/** Check or call for whoever is on turn, or fire the next alarm, until `pred` holds. */
function playUntil(h: Harness, conns: string[], pred: () => boolean, max = 20_000): void {
  for (let i = 0; i < max; i++) {
    if (pred()) return;
    const c = actorConn(h, conns);
    if (c) {
      h.actFor(c, h.view(c).you.legal!.canCheck ? 'check' : 'call');
    } else {
      const next = h.room.nextAlarmAt();
      if (next === null) throw new Error('stuck: nothing pending');
      h.now = Math.max(h.now, next);
      h.alarm();
    }
  }
  throw new Error('playUntil: gave up');
}

const player = (h: Harness, conn: string, viewer = 'h') =>
  h.view(viewer).players.find((p) => p.id === h.playerId(conn))!;

describe('waiting for the big blind', () => {
  it('flags a mid-game joiner until they are dealt in, and nobody during an ordinary game', () => {
    const h = setupTable({ others: 3, start: true, settings: { nextHandDelaySec: 1 } });
    const conns = connsOf(3);
    playUntil(h, conns, () => h.state.handCount >= 2);
    for (const c of conns) expect(player(h, c).waitingForBigBlind, `${c} is a regular`).toBe(false);

    h.connect('late', 'token-late-xyz', 'Late');
    h.send('late', { type: 'sit', seat: 6 });
    const all = [...conns, 'late'];
    const dealtIn = () => h.state.hand!.state.seats.some((s) => s.playerId === h.playerId('late'));

    // From sitting down until their first hand, the flag says exactly whether the next deal skips them.
    let sawWaiting = false;
    let lastHand = h.state.handCount;
    let flagBeforeDeal = player(h, 'late').waitingForBigBlind;
    for (let guard = 0; guard < 20_000 && !dealtIn(); guard++) {
      playUntil(h, all, () => h.state.hand!.state.n > lastHand || dealtIn());
      if (dealtIn()) break;
      // A new hand started without them: the flag must have announced it.
      expect(flagBeforeDeal, 'skipped without being told').toBe(true);
      sawWaiting = true;
      lastHand = h.state.hand!.state.n;
      playUntil(h, all, () => h.state.handCount >= lastHand);
      flagBeforeDeal = player(h, 'late').waitingForBigBlind;
    }
    expect(dealtIn()).toBe(true);
    expect(flagBeforeDeal, 'dealt in while still flagged as waiting').toBe(false);
    expect(h.state.hand!.state.bbSeat, 'comes in on the big blind').toBe(6);
    expect(sawWaiting || h.state.hand!.state.bbSeat === 6).toBe(true);
    expect(player(h, 'late').waitingForBigBlind).toBe(false);
    expect(h.internalErrors).toEqual([]);
  });

  it('is never set in the lobby or once the game has ended', () => {
    const h = setupTable({ others: 2 });
    for (const p of h.view('h').players) expect(p.waitingForBigBlind).toBe(false);
    h.host({ cmd: 'start' });
    playUntil(h, connsOf(2), () => h.state.handCount >= 1);
    h.host({ cmd: 'endGame' });
    playUntil(h, connsOf(2), () => h.state.phase === 'ended');
    for (const p of h.view('h').players) expect(p.waitingForBigBlind).toBe(false);
  });
});

describe('a player removed by the host', () => {
  it('needs the host to approve before sitting again, even with seat approval off', () => {
    const h = setupTable({ others: 2 });
    const id = h.playerId('p1');
    expect(h.state.settings.seatApproval).toBe(false);

    h.host({ cmd: 'kick', playerId: id });
    expect(player(h, 'p1').seat).toBeNull();

    h.send('p1', { type: 'sit', seat: 1 });
    expect(player(h, 'p1').seat, 'sat straight back down').toBeNull();
    expect(h.view('p1').you.seatRequested).toBe(true);
    expect(h.view('h').seatRequests).toEqual([{ playerId: id, name: 'P1', seat: 1 }]);

    h.host({ cmd: 'approveSeat', playerId: id });
    expect(player(h, 'p1').seat).toBe(1);
    expect(player(h, 'p1').stack, 'keeps the chips they had').toBe(h.state.settings.startingStack);

    // Once let back in they are an ordinary player again: standing and sitting needs no approval.
    h.send('p1', { type: 'stand' });
    h.send('p1', { type: 'sit', seat: 4 });
    expect(player(h, 'p1').seat).toBe(4);
    expect(h.internalErrors).toEqual([]);
  });

  it('who simply stands up can sit again freely', () => {
    const h = setupTable({ others: 1 });
    h.send('p1', { type: 'stand' });
    h.send('p1', { type: 'sit', seat: 3 });
    expect(player(h, 'p1').seat).toBe(3);
  });
});

describe('final standings', () => {
  it('cannot be changed by editing stacks after the game has ended', () => {
    const h = setupTable({ others: 1, start: true });
    playUntil(h, connsOf(1), () => h.state.handCount >= 1);
    h.host({ cmd: 'endGame' });
    playUntil(h, connsOf(1), () => h.state.phase === 'ended');
    const id = h.playerId('p1');
    const stacks = () => JSON.stringify(h.state.players.map((p) => [p.id, p.stack, p.buyIn, p.cashOut]));
    const before = stacks();
    h.clearInbox();
    h.host({ cmd: 'setStack', playerId: id, stack: 123_456 });
    expect(h.errors('h').map((e) => e.code)).toEqual(['not_allowed']);
    expect(stacks()).toBe(before);
  });
});

describe('names', () => {
  it('are made unique at a table', () => {
    const h = setupTable({ others: 1 });
    h.connect('twin', 'token-twin-xyz', 'p1');
    expect(player(h, 'twin').name).toBe('p1 2');
    h.connect('triplet', 'token-triplet-xyz', 'P1');
    expect(player(h, 'triplet').name).toBe('P1 3');

    // setName no longer exists, and a hello with another name changes nothing.
    h.send('twin', { type: 'setName', name: 'Host' });
    expect(h.errors('twin').at(-1)?.code).toBe('bad_request');
    h.connect('twin2', 'token-twin-xyz', 'Host');
    expect(player(h, 'twin').name).toBe('p1 2');

    // Reconnecting with your own name does not rename you.
    h.connect('p1b', 'token-p1-xyz', 'P1');
    expect(player(h, 'p1').name).toBe('P1');

    h.host({ cmd: 'addBot', level: 'easy', name: 'Host' });
    expect(h.view('h').players.filter((p) => p.isBot).map((p) => p.name)).toEqual(['Host 2']);
  });

  it('stay within the length limit when a number is added', () => {
    const h = setupTable({ others: 0 });
    const long = 'Bartholomew the Bold';
    expect(long.length).toBe(20);
    h.connect('a', 'token-aaaa-xyz', long);
    h.connect('b', 'token-bbbb-xyz', long);
    expect(player(h, 'a').name).toBe(long);
    expect(player(h, 'b').name).toBe('Bartholomew the Bo 2');
    expect(player(h, 'b').name.length).toBeLessThanOrEqual(20);
  });
});

describe('views say what is about to happen', () => {
  it('marks a player who stands up or is removed mid-hand as leaving until the hand ends', () => {
    const h = setupTable({ others: 2, start: true });
    const conns = connsOf(2);
    playUntil(h, conns, () => h.state.hand !== null && actorConn(h, conns) !== null);
    const actor = actorConn(h, conns)!;
    const bystander = conns.find((c) => c !== actor)!;
    h.send(bystander, { type: 'stand' });
    expect(player(h, bystander, actor).leaving).toBe(true);
    expect(player(h, bystander, actor).seat, 'keeps the seat while the hand is live').not.toBeNull();
    expect(player(h, actor, actor).leaving).toBe(false);
    const hand = h.state.hand!.state.n;
    playUntil(h, conns, () => h.state.handCount >= hand);
    expect(player(h, bystander, actor).seat).toBeNull();
    expect(player(h, bystander, actor).leaving).toBe(false);
  });

  it('exposes a pending end of game', () => {
    const h = setupTable({ others: 1, start: true });
    const conns = connsOf(1);
    playUntil(h, conns, () => actorConn(h, conns) !== null);
    expect(h.view('p1').endAfterHand).toBe(false);
    h.host({ cmd: 'endGame' });
    expect(h.view('p1').endAfterHand).toBe(true);
    expect(h.view('p1').phase).toBe('running');
    playUntil(h, conns, () => h.state.phase === 'ended');
    expect(h.view('p1').endAfterHand).toBe(false);
  });

  it('tells a player which of their own cards the table has seen', () => {
    const h = setupTable({ others: 1, start: true, settings: { nextHandDelaySec: 30 } });
    const conns = connsOf(1);
    // Someone folds preflop, so nothing is shown at showdown.
    playUntil(h, conns, () => actorConn(h, conns) !== null);
    const folder = actorConn(h, conns)!;
    h.actFor(folder, 'fold');
    const winner = conns.find((c) => c !== folder)!;
    expect(h.view(winner).you.canShow).toBe(true);
    expect(h.view(winner).you.shownCards).toEqual([false, false]);
    h.send(winner, { type: 'show', cards: 1 });
    expect(h.view(winner).you.shownCards).toEqual([false, true]);
    expect(h.view(folder).you.shownCards).toEqual([false, false]);
    h.send(winner, { type: 'show', cards: 'both' });
    expect(h.view(winner).you.shownCards).toEqual([true, true]);
    expect(h.view(winner).you.canShow).toBe(false);
    expect(h.internalErrors).toEqual([]);
  });
});
