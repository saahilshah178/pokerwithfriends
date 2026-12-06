/**
 * The host's choice of games at the room level: which game each hand is
 * dealt as, the run of N hands, choice phases end to end through client
 * messages, bots, timers, hidden information and old snapshots.
 */
import { describe, expect, it } from 'vitest';
import type { Card } from '../cards';
import { createDeck, type StoredHandRecord } from '../engine';
import type { GameEvent, RoomView } from '../protocol';
import { DISCONNECTED_FALLBACK_MS } from './constants';
import { botChoiceContext, botContext } from './flow';
import { restoreRoom } from './index';
import type { RoomState } from './state';
import {
  actorConn,
  chooseMessage,
  chooserConns,
  connsOf,
  Harness,
  hiddenInRecord,
  HOST_TOKEN,
  leakedInRecordMessage,
  playUntil,
  setupTable,
} from './testkit';
import type { RoomSnapshot } from './types';

function eventsSince(h: Harness, conn: string, from: number): GameEvent[] {
  return h
    .messages(conn)
    .slice(from)
    .flatMap((m) => (m.type === 'state' ? m.events : []));
}

function noticesSince(h: Harness, conn: string, from: number): string[] {
  return eventsSince(h, conn, from).flatMap((e) => (e.t === 'notice' ? [e.text] : []));
}

const inChoice = (h: Harness) => () => h.state.hand?.state.waiting.kind === 'choice';
const handLiveNo = (h: Harness, n: number) => () => h.state.hand?.state.n === n && h.state.hand.state.waiting.kind !== 'complete';
const mySeat = (v: RoomView) => v.hand!.seats.find((x) => x.seat === v.you.seat)!;

/** The variants of the hands dealt until `hands` are complete. */
function dealtVariants(h: Harness, conns: string[], hands: number): string[] {
  const seen: string[] = [];
  playUntil(h, conns, () => {
    const st = h.state.hand?.state;
    if (st && seen.length < st.n) seen.push(st.variant);
    return h.state.handCount >= hands;
  });
  return seen;
}

describe('which game is dealt', () => {
  it('deals the games in turn, starting with the first, and says so in handStart', () => {
    const conns = connsOf(1);
    const h = setupTable({ others: 1, settings: { variants: ['omaha', 'irish', 'holdem'], turnTimeSec: 0 } });
    expect(h.view('p1').variant).toEqual({ next: 'omaha', handsLeft: null });
    h.host({ cmd: 'start' });
    const mark = h.messages('p1').length;
    expect(dealtVariants(h, conns, 4)).toEqual(['omaha', 'irish', 'holdem', 'omaha']);
    const starts = eventsSince(h, 'p1', mark).filter((e) => e.t === 'handStart');
    expect(starts.map((e) => (e.t === 'handStart' ? e.variant : null))).toEqual(['omaha', 'irish', 'holdem', 'omaha']);
    expect(h.view('p1').variant).toEqual({ next: 'irish', handsLeft: null });
  });

  it('uses the short deck, the bet limit and the redraw fee of the level being dealt', () => {
    const conns = connsOf(1);
    const h = setupTable({
      others: 1,
      start: true,
      settings: { variants: ['shortDeck', 'hollywood'], betLimit: 'potLimit', redrawFeeBB: 3, smallBlind: 10, bigBlind: 25 },
    });
    playUntil(h, conns, handLiveNo(h, 1));
    const st = h.state.hand!.state;
    expect(st.variant).toBe('shortDeck');
    expect(st.deck).toHaveLength(36);
    expect(h.view('h').hand).toMatchObject({ variant: 'shortDeck', betLimit: 'potLimit' });
    playUntil(h, conns, handLiveNo(h, 2));
    expect(h.state.hand!.state.options).toMatchObject({ betLimit: 'potLimit', redrawFee: 75 });
    expect(h.view('h').you.mustChoose).toEqual({ kind: 'redraw', count: 0, cost: 75 });
  });

  it('deals Texas Hold’em for one hand when the game cannot seat everyone, and the run goes on', () => {
    const h = setupTable({ others: 0, settings: { maxSeats: 10, variants: ['bigO', 'omaha'], turnTimeSec: 0 } });
    for (let i = 0; i < 9; i++) h.host({ cmd: 'addBot', level: 'easy' });
    h.host({ cmd: 'start' });
    const mark = h.messages('h').length;
    playUntil(h, ['h'], handLiveNo(h, 1));
    expect(h.state.hand!.state.variant).toBe('holdem');
    expect(h.state.hand!.state.seats).toHaveLength(10);
    expect(noticesSince(h, 'h', mark)).toEqual(['Big O needs nine players or fewer, so this hand is Texas Hold’em.']);
    expect(h.view('h').variant.next).toBe('omaha');
    playUntil(h, ['h'], handLiveNo(h, 2));
    expect(h.state.hand!.state.variant).toBe('omaha');
    // With nine dealt in, Big O is dealt.
    h.host({ cmd: 'kick', playerId: h.state.players.find((p) => p.isBot)!.id });
    playUntil(h, ['h'], handLiveNo(h, 3));
    expect(h.state.hand!.state.seats).toHaveLength(9);
    expect(h.state.hand!.state.variant).toBe('bigO');
    expect(h.state.hand!.state.seats[0]!.cards).toHaveLength(5);
  });
});

describe('a run of N hands', () => {
  it('goes back to no-limit Hold’em right after dealing the last hand, which plays on as dealt', () => {
    const conns = connsOf(1);
    const h = setupTable({ others: 1, settings: { variants: ['omaha'], variantHands: 2, betLimit: 'potLimit', turnTimeSec: 0 } });
    expect(h.view('p1').variant).toEqual({ next: 'omaha', handsLeft: 2 });
    h.host({ cmd: 'start' });
    playUntil(h, conns, handLiveNo(h, 1));
    expect(h.view('p1').variant).toEqual({ next: 'omaha', handsLeft: 1 });
    const mark = h.messages('p1').length;
    playUntil(h, conns, handLiveNo(h, 2));
    expect(noticesSince(h, 'p1', mark)).toEqual(['Last hand of Omaha. The next hand is no-limit Texas Hold’em.']);
    const v = h.view('p1');
    expect(v.settings).toMatchObject({ variants: ['holdem'], variantHands: 0, betLimit: 'noLimit' });
    expect(v.variant).toEqual({ next: 'holdem', handsLeft: null });
    expect(v.hand).toMatchObject({ n: 2, variant: 'omaha', betLimit: 'potLimit' });
    expect(mySeat(v).cards).toHaveLength(4);
    playUntil(h, conns, handLiveNo(h, 3));
    expect(h.view('p1').hand).toMatchObject({ variant: 'holdem', betLimit: 'noLimit' });
  });

  it('a mix ends the same way', () => {
    const conns = connsOf(1);
    const h = setupTable({ others: 1, start: true, settings: { variants: ['omaha', 'irish'], variantHands: 3, turnTimeSec: 0 } });
    const mark = h.messages('h').length;
    expect(dealtVariants(h, conns, 4)).toEqual(['omaha', 'irish', 'omaha', 'holdem']);
    expect(noticesSince(h, 'h', mark)).toEqual(['Last hand of the mix. The next hand is Texas Hold’em.']);
  });

  it('restarts the count when the host changes the games or the run, and with a new game', () => {
    const conns = connsOf(1);
    const h = setupTable({ others: 1, start: true, settings: { variants: ['omaha', 'irish'], variantHands: 3, turnTimeSec: 0 } });
    playUntil(h, conns, handLiveNo(h, 2));
    expect(h.view('h').variant).toEqual({ next: 'omaha', handsLeft: 1 });

    // The same list again changes nothing.
    let mark = h.messages('h').length;
    h.host({ cmd: 'updateSettings', patch: { variants: ['omaha', 'irish'] } });
    expect(noticesSince(h, 'h', mark)).toEqual([]);
    expect(h.view('h').variant).toEqual({ next: 'omaha', handsLeft: 1 });

    mark = h.messages('h').length;
    h.host({ cmd: 'updateSettings', patch: { variants: ['irish', 'omaha'] } });
    expect(noticesSince(h, 'h', mark)).toEqual(['The host changed game Omaha, then Irish Poker → Irish Poker, then Omaha for the next 3 hands']);
    expect(h.view('h').variant).toEqual({ next: 'irish', handsLeft: 3 });
    // The live hand is not affected.
    expect(h.state.hand!.state.variant).toBe('irish');
    playUntil(h, conns, handLiveNo(h, 3));
    expect(h.state.hand!.state.variant).toBe('irish');
    expect(h.view('h').variant).toEqual({ next: 'omaha', handsLeft: 2 });

    mark = h.messages('h').length;
    h.host({ cmd: 'updateSettings', patch: { variantHands: 10 } });
    expect(noticesSince(h, 'h', mark)).toEqual(['The host changed game length 3 hands → 10 hands']);
    expect(h.view('h').variant).toEqual({ next: 'irish', handsLeft: 10 });

    playUntil(h, conns, () => h.state.handCount >= 3);
    h.host({ cmd: 'endGame' });
    playUntil(h, conns, () => h.state.phase === 'ended');
    h.host({ cmd: 'newGame' });
    expect(h.view('h').variant).toEqual({ next: 'irish', handsLeft: 10 });
    expect(h.state.settings.variants).toEqual(['irish', 'omaha']);
  });

  it('describes the other new settings in plain words', () => {
    const h = setupTable({ others: 1 });
    let mark = h.messages('h').length;
    h.host({ cmd: 'updateSettings', patch: { betLimit: 'potLimit', redrawFeeBB: 0 } });
    expect(noticesSince(h, 'h', mark)).toEqual(['The host changed betting no limit → pot limit, Hollywood redraw fee 1 big blind → free']);
    mark = h.messages('h').length;
    h.host({ cmd: 'updateSettings', patch: { variants: ['faceUp'], redrawFeeBB: 2 } });
    expect(noticesSince(h, 'h', mark)).toEqual(['The host changed game Texas Hold’em → Face-Up Hold’em, Hollywood redraw fee free → 2 big blinds']);
  });
});

describe('choice phases through client messages', () => {
  for (const [variant, held, count] of [
    ['crazyPineapple', 3, 1],
    ['irish', 4, 2],
    ['pineapple', 3, 1],
  ] as const) {
    it(`${variant}: everyone discards ${count} at once, in secret`, () => {
      const conns = connsOf(1);
      const h = setupTable({ others: 1, start: true, settings: { variants: [variant], turnTimeSec: 30 } });
      h.connect('spec', 'spectator-1', 'Spec');
      playUntil(h, conns, inChoice(h));
      const startedAt = h.now;
      const seats = h.state.hand!.state.seats.map((x) => x.seat);
      for (const c of [...conns, 'spec']) {
        const v = h.view(c);
        expect(v.hand!.stage).toBe('choice');
        expect(v.hand!.choice).toEqual({ kind: 'discard', count, cost: 0, pending: seats, deadline: startedAt + 30_000, totalMs: 30_000 });
        expect(v.you.mustChoose).toEqual(c === 'spec' ? null : { kind: 'discard', count, cost: 0 });
      }
      expect(h.room.nextAlarmAt()).toBe(startedAt + 30_000);

      const p1Seat = h.view('p1').you.seat!;
      const p1Cards = mySeat(h.view('p1')).cards as Card[];
      expect(p1Cards).toHaveLength(held);
      const thrown = Array.from({ length: count }, (_, k) => k);
      const hostBefore = JSON.stringify(h.view('h').hand!.seats);
      const mark = h.messages('h').length;
      h.now += 1000;
      h.send('p1', { type: 'choose', hand: h.view('p1').hand!.n, cards: thrown });
      expect(h.view('p1').you.mustChoose).toBeNull();
      // The host learns that p1 has decided, and nothing else.
      expect(eventsSince(h, 'h', mark)).toEqual([]);
      expect(h.view('h').hand!.choice!.pending).toEqual(seats.filter((x) => x !== p1Seat));
      expect(JSON.stringify(h.view('h').hand!.seats)).toBe(hostBefore);
      expect(h.view('h').hand!.choice!.deadline).toBe(startedAt + 30_000);

      h.send('h', chooseMessage(h, 'h'));
      const events = eventsSince(h, 'h', mark);
      expect(events.filter((e) => e.t === 'discard').map((e) => (e.t === 'discard' ? e.count : 0))).toEqual([count, count]);
      expect(mySeat(h.view('p1')).cards).toEqual(p1Cards.slice(count));
      expect(h.view('h').hand!.seats.find((x) => x.seat === p1Seat)!.cards).toEqual(Array(held - count).fill(null));
      expect(h.view('p1').you.shownCards).toEqual(Array(held - count).fill(false));

      playUntil(h, conns, () => h.state.handCount >= 1);
      const rec = JSON.parse(h.store.getHand(1)!) as StoredHandRecord;
      h.send('p1', { type: 'getHand', n: 1 });
      expect(h.last('p1', 'hand')!.record.players.find((p) => p.seat === p1Seat)!.discarded).toEqual(p1Cards.slice(0, count));
      h.send('h', { type: 'getHand', n: 1 });
      const hostCopy = h.last('h', 'hand')!;
      expect(hostCopy.record.players.find((p) => p.seat === p1Seat)!.discarded).toEqual([]);
      expect(leakedInRecordMessage(JSON.stringify(hostCopy), hiddenInRecord(rec, h.playerId('h')))).toEqual([]);
      expect(rec.actions.filter((a) => a.type === 'discard')).toHaveLength(2);
    });
  }

  it('Face-Up: the chosen cards are turned over together and stay up', () => {
    const conns = connsOf(2);
    const h = setupTable({ others: 2, start: true, settings: { variants: ['faceUp'], turnTimeSec: 20 } });
    playUntil(h, conns, inChoice(h));
    expect(h.view('p2').hand!.choice).toMatchObject({ kind: 'expose', count: 1, cost: 0 });
    const mark = h.messages('p2').length;
    h.send('h', { type: 'choose', hand: 1, cards: [1] });
    h.send('p1', { type: 'choose', hand: 1, cards: [0] });
    expect(eventsSince(h, 'p2', mark).filter((e) => e.t === 'show')).toEqual([]);
    h.send('p2', { type: 'choose', hand: 1, cards: [1] });
    const shows = eventsSince(h, 'p2', mark).filter((e) => e.t === 'show');
    expect(shows).toHaveLength(3);
    const seatOf = (c: string) => h.view(c).you.seat!;
    const real = (c: string) => h.state.hand!.state.seats.find((x) => x.seat === seatOf(c))!.cards;
    expect(h.view('p2').hand!.seats.find((x) => x.seat === seatOf('h'))!.cards).toEqual([null, real('h')[1]]);
    expect(h.view('p2').hand!.seats.find((x) => x.seat === seatOf('p1'))!.cards).toEqual([real('p1')[0], null]);
    expect(h.view('h').you.shownCards).toEqual([false, true]);
    expect(h.view('p1').you.shownCards).toEqual([true, false]);
    expect(h.view('h').hand!.stage).toBe('betting');
    // After the hand the face-up card cannot be shown again, the other one can.
    playUntil(h, conns, () => h.state.hand!.state.waiting.kind === 'complete');
    const folded = h.state.hand!.state.seats.find((x) => x.playerId === h.playerId('h'))!;
    if (!folded.shown.every(Boolean)) {
      h.send('h', { type: 'show', cards: 1 });
      expect(h.errors('h').at(-1)?.code).toBe('not_allowed');
    }
  });

  it('Hollywood: a redraw pays the fee into the pot, deals new cards, and is no voluntary bet', () => {
    const conns = connsOf(1);
    const h = setupTable({
      others: 1,
      start: true,
      settings: { variants: ['hollywood'], redrawFeeBB: 2, smallBlind: 10, bigBlind: 20, turnTimeSec: 0, nextHandDelaySec: 30 },
    });
    playUntil(h, conns, inChoice(h));
    const old = mySeat(h.view('h')).cards as Card[];
    expect(h.view('h').you.mustChoose).toEqual({ kind: 'redraw', count: 0, cost: 40 });
    expect(h.view('h').hand!.choice).toMatchObject({ deadline: null, totalMs: null });
    const mark = h.messages('p1').length;
    h.send('h', { type: 'choose', hand: 1, redraw: true });
    h.send('p1', { type: 'choose', hand: 1, redraw: false });
    const hostSeat = h.view('h').you.seat!;
    expect(eventsSince(h, 'p1', mark).filter((e) => e.t === 'redraw')).toEqual([{ t: 'redraw', seat: hostSeat, cost: 40 }]);
    const fresh = mySeat(h.view('h')).cards as Card[];
    expect(fresh).toHaveLength(2);
    expect(fresh.some((c) => old.includes(c))).toBe(false);
    expect(h.view('p1').hand!.totalPot).toBe(10 + 20 + 40);
    expect(mySeat(h.view('h')).committed).toBe(40 + (h.view('h').hand!.sbSeat === hostSeat ? 10 : 20));
    // The host gives up at once: the fee did not make the hand voluntary.
    playUntil(h, conns, () => actorConn(h, conns) === 'h');
    h.actFor('h', 'fold');
    playUntil(h, conns, () => h.state.handCount >= 1);
    const stats = h.view('h').stats[h.playerId('h')]!;
    expect(stats.vpip).toBe(0);
    h.send('p1', { type: 'getHand', n: 1 });
    expect(h.last('p1', 'hand')!.record.actions.find((a) => a.type === 'redraw')).toMatchObject({ seat: hostSeat, amount: 40 });
  });

  it('ignores stale answers and refuses malformed ones', () => {
    const conns = connsOf(1);
    const h = setupTable({ others: 1, start: true, settings: { variants: ['irish'], turnTimeSec: 0 } });
    h.connect('spec', 'spectator-1', 'Spec');
    playUntil(h, conns, inChoice(h));
    const n = h.view('h').hand!.n;
    const quiet = (c: string, msg: unknown) => {
      const before = h.messages(c).length;
      h.send(c, msg);
      expect(h.messages(c).length, JSON.stringify(msg)).toBe(before);
    };
    quiet('h', { type: 'choose', hand: n - 1, cards: [0, 1] });
    quiet('h', { type: 'choose', hand: n + 1, cards: [0, 1] });
    quiet('spec', { type: 'choose', hand: n, cards: [0, 1] });
    const bad = (msg: Record<string, unknown>, code: string) => {
      h.send('h', { type: 'choose', ...msg });
      expect(h.errors('h').at(-1)?.code, JSON.stringify(msg)).toBe(code);
      expect(h.view('h').you.mustChoose).not.toBeNull();
    };
    bad({ cards: [0, 1] }, 'bad_request');
    bad({ hand: '1', cards: [0, 1] }, 'bad_request');
    bad({ hand: n }, 'bad_request');
    bad({ hand: n, cards: 'all' }, 'bad_request');
    bad({ hand: n, cards: [0] }, 'bad_request');
    bad({ hand: n, cards: [0, 1, 2] }, 'bad_request');
    bad({ hand: n, cards: [1, 1] }, 'bad_request');
    bad({ hand: n, cards: [0, 1.5] }, 'bad_request');
    bad({ hand: n, cards: [0, '1'] }, 'bad_request');
    bad({ hand: n, cards: [0, 1e20] }, 'bad_request');
    bad({ hand: n, cards: [0, 4] }, 'illegal_action');
    bad({ hand: n, cards: [-1, 0] }, 'illegal_action');
    bad({ hand: n, redraw: true }, 'bad_request');
    h.send('h', { type: 'choose', hand: n, cards: [3, 2] });
    expect(h.view('h').you.mustChoose).toBeNull();
    // Deciding twice: silently ignored.
    quiet('h', { type: 'choose', hand: n, cards: [0, 1] });
    expect(h.internalErrors).toEqual([]);
  });

  it('a redraw answer must say yes or no', () => {
    const conns = connsOf(1);
    const h = setupTable({ others: 1, start: true, settings: { variants: ['hollywood'], turnTimeSec: 0 } });
    playUntil(h, conns, inChoice(h));
    for (const redraw of [undefined, 1, 'yes', null]) {
      h.send('p1', { type: 'choose', hand: 1, redraw });
      expect(h.errors('p1').at(-1)?.code).toBe('bad_request');
    }
    h.send('p1', { type: 'choose', hand: 1, redraw: false, cards: [0] });
    expect(h.view('p1').you.mustChoose).toBeNull();
  });
});

describe('choice timers and absent players', () => {
  it('a timeout gives every undecided player the default and counts as a timeout', () => {
    const conns = connsOf(2);
    const h = setupTable({ others: 2, start: true, settings: { variants: ['faceUp'], turnTimeSec: 10, awayAfterTimeouts: 2 } });
    playUntil(h, conns, inChoice(h));
    h.send('p2', { type: 'choose', hand: 1, cards: [0] });
    const deadline = h.view('h').hand!.choice!.deadline!;
    // A time chip pushes the shared deadline back.
    h.send('p1', { type: 'timeChip' });
    expect(h.view('h').hand!.choice).toMatchObject({ deadline: deadline + 30_000, totalMs: 40_000 });
    h.send('p2', { type: 'timeChip' });
    expect(h.errors('p2').at(-1)?.code).toBe('not_allowed');
    const mark = h.messages('p2').length;
    h.tick(39_999);
    expect(h.state.hand!.state.waiting.kind).toBe('choice');
    h.tick(1);
    expect(h.state.hand!.state.waiting.kind).not.toBe('choice');
    const shows = eventsSince(h, 'p2', mark).filter((e) => e.t === 'show');
    expect(shows).toHaveLength(3);
    const rec = (c: string) => h.state.players.find((p) => p.id === h.playerId(c))!;
    expect([rec('h').timeouts, rec('p1').timeouts, rec('p2').timeouts]).toEqual([1, 1, 0]);
    const p2Seat = h.view('p2').you.seat!;
    const exposes = h.state.hand!.state.log.filter((a) => a.type === 'expose');
    expect(exposes).toHaveLength(3);
    for (const a of exposes) expect(a.auto).toBe(a.seat !== p2Seat);
  });

  it('without a clock, only players who are offline get the fallback', () => {
    const conns = connsOf(2);
    const h = setupTable({ others: 2, start: true, settings: { variants: ['faceUp'], turnTimeSec: 0 } });
    playUntil(h, conns, inChoice(h));
    expect(h.room.nextAlarmAt()).toBeNull();
    h.drop('p1');
    const dropped = h.now;
    expect(h.room.nextAlarmAt()).toBe(dropped + DISCONNECTED_FALLBACK_MS);
    // Nobody at the table sees a clock that is not theirs.
    expect(h.view('h').hand!.choice).toMatchObject({ deadline: null, totalMs: null });
    h.send('p2', { type: 'timeChip' });
    expect(h.errors('p2').at(-1)?.code).toBe('not_allowed');
    h.tick(DISCONNECTED_FALLBACK_MS);
    const st = h.state.hand!.state;
    expect(st.waiting).toEqual({ kind: 'choice', choice: 'expose', seats: st.seats.filter((x) => x.playerId !== h.playerId('p1')).map((x) => x.seat) });
    expect(h.room.nextAlarmAt()).toBeNull();
    // Coming back in time cancels the fallback.
    h.drop('p2');
    expect(h.room.nextAlarmAt()).toBe(h.now + DISCONNECTED_FALLBACK_MS);
    h.connect('p2', 'token-p2-xyz');
    expect(h.room.nextAlarmAt()).toBeNull();
    h.send('p2', { type: 'choose', hand: 1, cards: [1] });
    h.send('h', { type: 'choose', hand: 1, cards: [0] });
    expect(h.state.hand!.state.waiting.kind).not.toBe('choice');
  });

  it('away, standing and kicked players are answered at once; bots take a moment each', () => {
    const conns = connsOf(3);
    const h = setupTable({ others: 3, start: true, settings: { variants: ['hollywood'], turnTimeSec: 0 } });
    h.host({ cmd: 'addBot', level: 'medium', seat: 6 });
    h.host({ cmd: 'addBot', level: 'hard', seat: 7 });
    playUntil(h, conns, inChoice(h));
    const st = () => h.state.hand!.state;
    const pending = () => {
      const w = st().waiting;
      return w.kind === 'choice' ? w.seats : [];
    };
    const seatOf = (c: string) => h.view(c).you.seat!;
    const bots = h.state.hand!.botChoices;
    expect(bots.map((b) => b.seat)).toEqual([6, 7]);
    expect(bots[0]!.at).toBeGreaterThanOrEqual(h.now + 600);
    expect(bots[1]!.at).toBeLessThanOrEqual(h.now + 2000);
    expect(h.room.nextAlarmAt()).toBe(Math.min(...bots.map((b) => b.at)));

    const [s1, s2, s3] = [seatOf('p1'), seatOf('p2'), seatOf('p3')];
    h.send('p1', { type: 'away', away: true });
    expect(pending()).not.toContain(s1);
    h.send('p2', { type: 'stand' });
    expect(pending()).not.toContain(s2);
    h.host({ cmd: 'kick', playerId: h.playerId('p3') });
    expect(pending()).not.toContain(s3);
    expect(chooserConns(h, conns)).toEqual(['h']);

    h.tick(2000);
    expect(st().waiting).toEqual({ kind: 'choice', choice: 'redraw', seats: [seatOf('h')] });
    expect(h.state.hand!.botChoices).toEqual([]);
    h.send('h', { type: 'choose', hand: st().n, redraw: false });
    expect(st().waiting.kind).not.toBe('choice');
    // Only the bots could have swapped: the others got "keep".
    expect(st().log.filter((a) => a.type === 'redraw').every((a) => [6, 7].includes(a.seat) && !a.auto)).toBe(true);
  });

  it('a hand does not stall when the last human leaves mid-choice', () => {
    const h = setupTable({ others: 0, start: false, settings: { variants: ['irish'], turnTimeSec: 0 } });
    h.host({ cmd: 'addBot', level: 'easy' });
    h.host({ cmd: 'start' });
    playUntil(h, ['h'], inChoice(h));
    h.drop('h');
    h.until(() => h.state.hand!.state.waiting.kind === 'complete');
    expect(h.state.handCount).toBe(1);
  });

  it('pausing during a choice lets the phase and the hand finish', () => {
    const conns = connsOf(1);
    const h = setupTable({ others: 1, start: true, settings: { variants: ['crazyPineapple'], turnTimeSec: 10 } });
    playUntil(h, conns, inChoice(h));
    h.host({ cmd: 'pause' });
    h.until(() => h.state.hand!.state.waiting.kind !== 'choice');
    playUntil(h, conns, () => h.state.handCount >= 1);
    expect(h.state.phase).toBe('paused');
    expect(h.state.hand!.state.seats.every((x) => x.cards.length === 2)).toBe(true);
  });
});

describe('bots in choice phases', () => {
  it('see only what their seat sees, and always give a valid answer', () => {
    const h = setupTable({ others: 0, settings: { variants: ['faceUp', 'hollywood', 'irish', 'pineapple', 'crazyPineapple'], turnTimeSec: 0 } });
    for (let i = 0; i < 4; i++) h.host({ cmd: 'addBot', level: (['easy', 'medium', 'hard'] as const)[i % 3] });
    h.host({ cmd: 'start' });
    let asked = 0;
    playUntil(h, ['h'], () => {
      const st = h.state.hand?.state;
      if (st?.waiting.kind === 'choice') {
        for (const seat of st.waiting.seats) {
          const ctx = botChoiceContext(st, seat, 'hard')!;
          const me = st.seats.find((x) => x.seat === seat)!;
          expect(ctx).toMatchObject({ kind: st.waiting.choice, hole: me.cards, variant: st.variant, board: st.boards[0] });
          asked++;
        }
      }
      const w = st?.waiting;
      if (st && w?.kind === 'action') {
        const ctx = botContext(st, w.seat, 'easy')!;
        const me = st.seats.find((x) => x.seat === w.seat)!;
        expect(ctx.hole).toEqual(me.cards);
        expect(ctx.holeShown).toEqual(me.shown);
        const opponents = st.seats.filter((x) => !x.folded && x !== me);
        expect(ctx.opponentsShown).toEqual(opponents.map((x) => x.cards.filter((_, k) => x.shown[k])));
      }
      return h.state.handCount >= 10;
    });
    expect(asked).toBeGreaterThan(0);
    // Bots never time out.
    expect(h.state.players.filter((p) => p.isBot).every((p) => p.timeouts === 0 && !p.away)).toBe(true);
  });

  it('bot context: discards to come, opponents’ face-up cards and redraws, previous red-river street', () => {
    const conns = connsOf(1);
    const h = setupTable({ others: 1, start: true, settings: { variants: ['crazyPineapple'], turnTimeSec: 0 } });
    playUntil(h, conns, () => h.state.hand?.state.waiting.kind === 'action');
    let st = h.state.hand!.state;
    expect(botContext(st, (st.waiting as { seat: number }).seat, 'easy')).toMatchObject({ discardsToCome: 1, variant: 'crazyPineapple', betLimit: 'noLimit' });
    playUntil(h, conns, () => h.state.hand!.state.street === 'turn' && h.state.hand!.state.waiting.kind === 'action');
    st = h.state.hand!.state;
    expect(botContext(st, (st.waiting as { seat: number }).seat, 'easy')).toMatchObject({ discardsToCome: 0 });
    expect(botContext(st, (st.waiting as { seat: number }).seat, 'easy')!.hole).toHaveLength(2);
  });
});

describe('show after the hand', () => {
  it('one card of four, then the rest', () => {
    const conns = connsOf(1);
    const h = setupTable({ others: 1, start: true, settings: { variants: ['omaha'], turnTimeSec: 0, nextHandDelaySec: 30 } });
    const actor = (() => {
      playUntil(h, conns, () => actorConn(h, conns) !== null);
      return actorConn(h, conns)!;
    })();
    h.actFor(actor, 'fold');
    const winner = conns.find((c) => c !== actor)!;
    const cards = mySeat(h.view(winner)).cards as Card[];
    expect(h.view(winner).you).toMatchObject({ canShow: true, shownCards: [false, false, false, false] });
    h.send(winner, { type: 'show', cards: 4 });
    expect(h.errors(winner).at(-1)?.code).toBe('bad_request');
    h.send(winner, { type: 'show', cards: 'both' });
    expect(h.errors(winner).at(-1)?.code).toBe('bad_request');
    h.send(winner, { type: 'show', cards: 2 });
    expect(h.view(winner).you.shownCards).toEqual([false, false, true, false]);
    const seat = h.view(winner).you.seat!;
    expect(h.view(actor).hand!.seats.find((x) => x.seat === seat)!.cards).toEqual([null, null, cards[2], null]);
    h.send(winner, { type: 'show', cards: 'all' });
    expect(h.view(actor).hand!.seats.find((x) => x.seat === seat)!.cards).toEqual(cards);
    expect(h.view(winner).you).toMatchObject({ canShow: false, shownCards: [true, true, true, true] });
  });
});

describe('snapshots', () => {
  it('a room restored after every call plays choice phases with bots and humans to the end', () => {
    const h = new Harness({ seed: 5, roundTrip: true, settings: { variants: ['hollywood', 'faceUp', 'irish'], turnTimeSec: 10, redrawFeeBB: 1 } });
    h.connect('h', HOST_TOKEN, 'Host');
    h.connect('p1', 'token-p1-xyz', 'P1');
    h.send('h', { type: 'sit', seat: 0 });
    h.send('p1', { type: 'sit', seat: 1 });
    h.host({ cmd: 'addBot', level: 'easy' });
    h.host({ cmd: 'addBot', level: 'medium' });
    h.host({ cmd: 'start' });
    // The host answers; p1 never does and times out (then plays on as away).
    playUntil(h, ['h'], () => h.state.handCount >= 6);
    expect(h.state.players.find((p) => p.id === h.playerId('p1'))!.away).toBe(true);
  });

  it('restoring in the middle of a choice keeps every timer', () => {
    const h = setupTable({ others: 1, start: true, settings: { variants: ['faceUp'], turnTimeSec: 15 } });
    h.host({ cmd: 'addBot', level: 'easy' });
    playUntil(h, connsOf(1), inChoice(h));
    const before = h.room.nextAlarmAt();
    const snap = JSON.parse(JSON.stringify(h.room.snapshot())) as RoomSnapshot;
    h.room = restoreRoom(snap, h.deps);
    h.room.syncConnections([...h.live.keys()], h.now);
    h.room.takeOutgoing();
    expect(h.room.nextAlarmAt()).toBe(before);
    h.tick(15_000);
    expect(h.state.hand!.state.waiting.kind).not.toBe('choice');
  });

  it('a version 2 snapshot with a live hand, and old hand records, load and play on', () => {
    const deck = createDeck('full');
    const holes: Card[] = ['As', '7c', 'Kd', '2h'];
    const ordered = [...holes, ...deck.filter((c) => !holes.includes(c))];
    const snapshot = {
      v: 2,
      code: 'TEST42',
      createdAt: 1_000_000,
      lastActiveAt: 1_000_000,
      settings: {
        maxSeats: 9, startingStack: 2000, smallBlind: 10, bigBlind: 20, ante: 0, anteType: 'classic',
        blindSchedule: { mode: 'off', interval: 10, multiplier: 1.5, levels: [] },
        turnTimeSec: 30, timeChips: 2, timeChipSec: 30, awayAfterTimeouts: 2, nextHandDelaySec: 4,
        seatApproval: false, rebuy: 'host', rebuyAmount: 2000, runItTwice: 'off', rabbitHunt: true, sevenDeuceBounty: 0,
        autoMuck: true, allowShowCards: true, showEquity: true, dealAwayPlayers: false, stats: true, handHistory: true,
        chat: 'everyone', whispers: true, chipValue: 0, currency: '$',
      },
      phase: 'running',
      stopAfterHand: false,
      endAfterHand: false,
      hostId: 'phost',
      players: [
        { id: 'phost', token: HOST_TOKEN, name: 'Host', isBot: false, botLevel: null, seat: 0, stack: 2000, away: false, timeChips: 2, rebuys: 0, place: null, boughtIn: true, buyIn: 2000, cashOut: 0, removed: false, kicked: false, leaving: null, pendingStack: null, timeouts: 0, chatTimes: [], lastEmoteAt: 0 },
        { id: 'pone', token: 'token-p1-xyz', name: 'P1', isBot: false, botLevel: null, seat: 1, stack: 2000, away: false, timeChips: 2, rebuys: 0, place: null, boughtIn: true, buyIn: 2000, cashOut: 0, removed: false, kicked: false, leaving: null, pendingStack: null, timeouts: 0, chatTimes: [], lastEmoteAt: 0 },
      ],
      conns: [],
      seatRequests: [],
      hand: {
        state: {
          v: 1,
          n: 2,
          blinds: { sb: 10, bb: 20, ante: 0, anteType: 'classic' },
          options: { runItTwice: 'off', autoMuck: true, sevenDeuceBounty: 0 },
          buttonSeat: 0,
          sbSeat: 0,
          bbSeat: 1,
          deck: ordered,
          deckPos: 4,
          seats: [
            { seat: 0, playerId: 'phost', startStack: 2000, stack: 1990, bet: 10, committed: 10, ante: 0, folded: false, allIn: false, mucked: false, cards: ['As', 'Kd'], shown: [false, false], acted: false, actedLevel: 0, lastAction: { type: 'sb', amount: 10, allIn: false }, won: 0, bounty: 0 },
            { seat: 1, playerId: 'pone', startStack: 2000, stack: 1980, bet: 20, committed: 20, ante: 0, folded: false, allIn: false, mucked: false, cards: ['7c', '2h'], shown: [false, false], acted: false, actedLevel: 0, lastAction: { type: 'bb', amount: 20, allIn: false }, won: 0, bounty: 0 },
          ],
          stage: 'betting',
          street: 'preflop',
          boards: [[]],
          pots: [],
          currentBet: 20,
          lastFullRaise: 20,
          lastAggressor: null,
          waiting: { kind: 'action', seat: 0 },
          seq: 0,
          runout: false,
          runTwice: false,
          ritVotes: null,
          results: null,
          rabbit: null,
          log: [
            { street: 'preflop', seat: 0, type: 'sb', amount: 10, to: 10, allIn: false, auto: false },
            { street: 'preflop', seat: 1, type: 'bb', amount: 20, to: 20, allIn: false, auto: false },
          ],
        },
        startedAt: 1_000_000,
        endedAt: null,
        level: 1,
        names: { phost: 'Host', pone: 'P1' },
        deadline: 1_030_000,
        totalMs: 30_000,
        fallback: false,
        botAt: null,
        advanceAt: null,
        ritDeadline: null,
        equity: null,
        equityKey: null,
      },
      handCount: 1,
      nextHandAt: null,
      dealNotBefore: 0,
      buttonSeat: 0,
      blinds: { level: 0, hands: 1, orbits: 0, orbit: { size: 2, done: 1 }, clockMs: 0, clockSince: 1_000_000, skipHand: null },
      stats: {},
      result: null,
      chat: [],
      nextChatId: 1,
    };
    const oldRecord = {
      n: 1, startedAt: 990_000, endedAt: 995_000, level: 1, sb: 10, bb: 20, ante: 0, buttonSeat: 1, sbSeat: 1, bbSeat: 0,
      players: [
        { seat: 0, playerId: 'phost', name: 'Host', startStack: 2000, endStack: 2010, cards: null, hole: ['Qs', 'Qh'], shown: [false, false], won: 30, bounty: 0 },
        { seat: 1, playerId: 'pone', name: 'P1', startStack: 2000, endStack: 1990, cards: null, hole: ['9c', '4d'], shown: [false, false], won: 0, bounty: 0 },
      ],
      actions: [
        { street: 'preflop', seat: 1, type: 'sb', amount: 10, to: 10, allIn: false, auto: false },
        { street: 'preflop', seat: 0, type: 'bb', amount: 20, to: 20, allIn: false, auto: false },
        { street: 'preflop', seat: 1, type: 'fold', amount: 0, to: 10, allIn: false, auto: false },
      ],
      boards: [[]], rabbit: null, totalPot: 30,
      results: [{ potIndex: 0, board: 0, amount: 30, winners: [{ seat: 0, amount: 30 }], handDesc: null, winningCards: [] }],
    };

    const h = new Harness({ now: 1_005_000 });
    h.store.putHand(1, JSON.stringify(oldRecord));
    h.room = restoreRoom(snapshot as unknown as RoomSnapshot, h.deps);
    h.room.syncConnections([], h.now);
    h.room.takeOutgoing();
    const s = h.state as RoomState;
    expect(s.v).toBe(3);
    expect(s.settings).toMatchObject({ variants: ['holdem'], variantHands: 0, betLimit: 'noLimit', redrawFeeBB: 1 });
    expect(s.variantDealt).toBe(0);
    expect(s.hand!.state).toMatchObject({ v: 2, variant: 'holdem', options: { betLimit: 'noLimit', redrawFee: 0 } });
    expect(s.hand!.botChoices).toEqual([]);

    h.connect('h', HOST_TOKEN);
    h.connect('p1', 'token-p1-xyz');
    const v = h.view('h');
    expect(v.variant).toEqual({ next: 'holdem', handsLeft: null });
    expect(v.hand).toMatchObject({ n: 2, variant: 'holdem', betLimit: 'noLimit', choice: null });
    expect(v.you).toMatchObject({ mustChoose: null, shownCards: [false, false] });
    expect(mySeat(v).cards).toEqual(['As', 'Kd']);
    playUntil(h, ['h', 'p1'], () => h.state.handCount >= 3);

    h.send('p1', { type: 'getHands', limit: 5 });
    const list = h.last('p1', 'hands')!.hands;
    expect(list.map((x) => [x.n, x.variant])).toEqual([[3, 'holdem'], [2, 'holdem'], [1, 'holdem']]);
    expect(list.at(-1)!.yourCards).toEqual(['9c', '4d']);
    h.send('p1', { type: 'getHand', n: 1 });
    const record = h.last('p1', 'hand')!.record;
    expect(record.variant).toBe('holdem');
    expect(record.players).toEqual([
      { seat: 0, playerId: 'phost', name: 'Host', startStack: 2000, endStack: 2010, cards: null, discarded: [] },
      { seat: 1, playerId: 'pone', name: 'P1', startStack: 2000, endStack: 1990, cards: ['9c', '4d'], discarded: [] },
    ]);
  });
});
