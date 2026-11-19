import { describe, expect, it } from 'vitest';
import type { StoredHandRecord } from '../engine';
import type { GameEvent } from '../protocol';
import { RIT_VOTE_MS, RUNOUT_STREET_DELAY_MS, RUN_TWICE_EXTRA_DELAY_MS } from './constants';
import { actorConn, connsOf, hiddenInRecord, leakedInRecordMessage, setupTable, untilActor, type Harness } from './testkit';

const eventsOf = (h: Harness, c: string, from = 0): GameEvent[] =>
  h
    .messages(c)
    .slice(from)
    .flatMap((m) => (m.type === 'state' ? m.events : []));

function foldHands(h: Harness, conns: string[], count: number): void {
  const target = h.state.handCount + count;
  for (let i = 0; i < 10_000 && h.state.handCount < target; i++) {
    const c = actorConn(h, conns);
    if (c) h.actFor(c, 'fold');
    else {
      h.now = Math.max(h.now, h.room.nextAlarmAt()!);
      h.alarm();
    }
  }
}

/** Heads-up: whoever acts first shoves, the other calls. */
function shoveAndCall(h: Harness, conns: string[]): void {
  const a = untilActor(h, conns);
  h.actFor(a, 'raise', h.view(a).you.legal!.maxRaiseTo);
  const b = actorConn(h, conns)!;
  h.actFor(b, 'call');
}

describe('run it twice', () => {
  it("'ask': everyone agrees → two boards, paced runout, equity while face up", () => {
    const conns = connsOf(1);
    const h = setupTable({ others: 1, start: true, roundTrip: true, settings: { runItTwice: 'ask', nextHandDelaySec: 2 } });
    const mark = h.messages('h').length;
    shoveAndCall(h, conns);
    const v = h.view('h');
    const hand = v.hand!;
    expect(hand.stage).toBe('ritVote');
    expect(hand.ritVote).toEqual({ votes: [expect.objectContaining({ agree: null }), expect.objectContaining({ agree: null })], deadline: h.now + RIT_VOTE_MS });
    // Hands were revealed before the vote, and equity is shown.
    const ev = eventsOf(h, 'h', mark).map((e) => e.t);
    expect(ev.indexOf('show')).toBeLessThan(ev.indexOf('ritAsk'));
    expect(hand.seats.every((s) => s.cards!.every((c) => c !== null))).toBe(true);
    const eq = hand.seats.map((s) => s.equity!);
    expect(eq.every((e) => e >= 0 && e <= 1)).toBe(true);
    expect(eq[0]! + eq[1]!).toBeCloseTo(1, 5);
    expect(h.view('h').you.mustVoteRit).toBe(true);
    expect(h.view('p1').you.mustVoteRit).toBe(true);
    h.send('h', { type: 'ritVote', agree: true });
    expect(h.view('h').you.mustVoteRit).toBe(false);
    expect(h.view('h').hand!.ritVote!.deadline).toBe(hand.ritVote!.deadline); // unchanged by a vote
    const m2 = h.messages('h').length;
    h.send('p1', { type: 'ritVote', agree: true });
    expect(eventsOf(h, 'h', m2)).toContainEqual({ t: 'ritResult', twice: true });
    expect(h.view('h').hand!.boards).toEqual([[], []]);
    expect(h.room.nextAlarmAt()).toBe(h.now + RUNOUT_STREET_DELAY_MS);
    // Each advance deals one street: board 0 first, then board 1.
    const seen: string[] = [];
    let lastEquity = JSON.stringify(h.view('h').hand!.seats.map((s) => s.equity));
    for (let i = 0; i < 6; i++) {
      const m = h.messages('h').length;
      h.tick(RUNOUT_STREET_DELAY_MS);
      const st = eventsOf(h, 'h', m).find((e) => e.t === 'street');
      if (st && st.t === 'street') seen.push(`${st.board}:${st.street}`);
      const eqNow = JSON.stringify(h.view('h').hand!.seats.map((s) => s.equity));
      if (i < 5) expect(eqNow).not.toBe('[null,null]');
      lastEquity = eqNow;
    }
    expect(seen).toEqual(['0:flop', '0:turn', '0:river', '1:flop', '1:turn', '1:river']);
    void lastEquity;
    h.until(() => h.state.hand!.state.waiting.kind === 'complete');
    const done = h.view('h');
    expect(done.hand!.results!.some((r) => r.board === 1)).toBe(true);
    expect(done.hand!.seats.every((s) => s.equity === null)).toBe(true);
    expect(done.nextHandAt).toBe(h.now + 2000 + RUN_TWICE_EXTRA_DELAY_MS);
    expect(h.state.log.some((e) => e.text === 'Running it twice')).toBe(true);
    expect(h.state.log.some((e) => e.text.startsWith('Flop (second board): '))).toBe(true);
  });

  it('no answer by the deadline counts as no; a "no" decides at once', () => {
    const conns = connsOf(1);
    const h = setupTable({ others: 1, start: true, settings: { runItTwice: 'ask', showEquity: false } });
    shoveAndCall(h, conns);
    expect(h.view('h').hand!.seats.every((s) => s.equity === null)).toBe(true);
    h.send('h', { type: 'ritVote', agree: true });
    h.send('h', { type: 'ritVote', agree: true });
    expect(h.errors('h').at(-1)?.code).toBe('not_allowed');
    const m = h.messages('h').length;
    h.tick(RIT_VOTE_MS - 1);
    expect(h.view('h').hand!.stage).toBe('ritVote');
    h.tick(1);
    expect(eventsOf(h, 'h', m)).toContainEqual({ t: 'ritResult', twice: false });
    h.until(() => h.state.hand!.state.waiting.kind === 'complete');
    // Next all-in: a "no" ends the vote at once.
    // Refill both stacks between hands so the next all-in happens whoever won.
    h.host({ cmd: 'setStack', playerId: h.playerId('h'), stack: 2000 });
    h.host({ cmd: 'setStack', playerId: h.playerId('p1'), stack: 2000 });
    h.until(() => h.state.hand!.state.n === 2);
    shoveAndCall(h, conns);
    const m2 = h.messages('h').length;
    h.send('p1', { type: 'ritVote', agree: false });
    expect(eventsOf(h, 'h', m2)).toContainEqual({ t: 'ritResult', twice: false });
  });

  it('bots vote by themselves', () => {
    const h = setupTable({ others: 0, settings: { runItTwice: 'ask' } });
    h.host({ cmd: 'addBot', level: 'easy' });
    h.host({ cmd: 'start' });
    const a = untilActor(h, ['h']);
    h.actFor(a, 'raise', h.view(a).you.legal!.maxRaiseTo);
    // The placeholder/real bot may call or fold; if it calls the vote must include its answer.
    h.until(() => h.state.hand!.state.waiting.kind !== 'action' || actorConn(h, ['h']) !== null);
    const hs = h.state.hand!.state;
    if (hs.waiting.kind === 'ritVote') {
      const botSeat = hs.seats.find((s) => s.playerId !== h.playerId('h'))!.seat;
      expect(hs.ritVotes!.find((v) => v.seat === botSeat)!.agree).not.toBeNull();
    }
  });
});

describe('show cards and rabbit hunt', () => {
  it('after a fold-out: show one or both cards, rabbit hunt once; the stored record follows', () => {
    const conns = connsOf(2);
    const h = setupTable({ others: 2, start: true });
    h.connect('spec', 'spectator-1', 'Spec');
    const a = untilActor(h, conns);
    h.send(a, { type: 'show', cards: 'both' });
    expect(h.errors(a).at(-1)?.code).toBe('not_allowed'); // hand still live
    h.actFor(a, 'fold');
    const b = actorConn(h, conns)!;
    h.actFor(b, 'fold');
    const v = h.view(a);
    expect(v.hand!.stage).toBe('complete');
    expect(v.you).toMatchObject({ canShow: true, canRabbit: true });
    expect(h.view('spec').you).toMatchObject({ canShow: false, canRabbit: false });
    const n = v.hand!.n;
    const holes = h.state.hand!.state.seats.find((s) => s.playerId === h.playerId(a))!.cards;

    const m = h.messages('spec').length;
    h.send(a, { type: 'show', cards: 1 });
    const seatA = v.you.seat!;
    expect(eventsOf(h, 'spec', m)).toEqual([{ t: 'show', seat: seatA, cards: [null, holes[1]] }]);
    expect(h.view('spec').hand!.seats.find((s) => s.seat === seatA)!.cards).toEqual([null, holes[1]]);
    h.send('spec', { type: 'getHand', n });
    expect(h.last('spec', 'hand')!.record.players.find((p) => p.seat === seatA)!.cards).toEqual([null, holes[1]]);
    h.send(a, { type: 'show', cards: 1 });
    expect(h.errors(a).at(-1)?.code).toBe('not_allowed');
    h.send(a, { type: 'show', cards: 'both' });
    expect(h.view('spec').hand!.seats.find((s) => s.seat === seatA)!.cards).toEqual(holes);
    expect(h.view(a).you.canShow).toBe(false);

    h.send('spec', { type: 'rabbit' });
    expect(h.errors('spec').at(-1)?.code).toBe('not_allowed');
    const m2 = h.messages('spec').length;
    h.send(b, { type: 'rabbit' });
    const rabbit = h.view('spec').hand!.rabbit!;
    expect(rabbit).toHaveLength(5);
    expect(eventsOf(h, 'spec', m2)).toEqual([{ t: 'rabbit', cards: rabbit }]);
    expect(h.state.log.at(-1)!.text).toMatch(/^Rabbit hunt: /);
    h.send(a, { type: 'rabbit' });
    expect(h.errors(a).at(-1)?.code).toBe('not_allowed');
    h.send('spec', { type: 'getHand', n });
    expect(h.last('spec', 'hand')!.record.rabbit).toEqual(rabbit);
  });

  it('respects allowShowCards and rabbitHunt settings', () => {
    const conns = connsOf(1);
    const h = setupTable({ others: 1, start: true, settings: { allowShowCards: false, rabbitHunt: false } });
    const a = untilActor(h, conns);
    h.actFor(a, 'fold');
    expect(h.view('h').you).toMatchObject({ canShow: false, canRabbit: false });
    h.send('h', { type: 'show', cards: 'both' });
    h.send('h', { type: 'rabbit' });
    expect(h.errors('h').map((e) => e.code)).toEqual(['not_allowed', 'not_allowed']);
  });
});

describe('history, stats, log', () => {
  it('stats count what each player did', () => {
    const conns = connsOf(1);
    const h = setupTable({ others: 1, start: true });
    const a = untilActor(h, conns);
    h.actFor(a, 'raise', 60);
    const b = actorConn(h, conns)!;
    h.actFor(b, 'fold');
    const s = h.view('h').stats;
    expect(s[h.playerId(a)]).toEqual({ hands: 1, vpip: 1, pfr: 1, sawFlop: 0, wentToShowdown: 0, wonAtShowdown: 0, handsWon: 1, bets: 0, raises: 1, calls: 0, folds: 0, biggestPot: 40 });
    expect(s[h.playerId(b)]).toEqual({ hands: 1, vpip: 0, pfr: 0, sawFlop: 0, wentToShowdown: 0, wonAtShowdown: 0, handsWon: 0, bets: 0, raises: 0, calls: 0, folds: 1, biggestPot: 0 });
  });

  it('pages hand summaries newest first, per viewer, and never leaks hidden cards', () => {
    const conns = connsOf(2);
    const h = setupTable({ others: 2, start: true });
    h.connect('spec', 'spectator-1', 'Spec');
    // Mix of fold-outs and showdowns.
    for (let i = 0; i < 25 * 30 && h.state.handCount < 25; i++) {
      const c = actorConn(h, conns);
      if (c) {
        const legal = h.view(c).you.legal!;
        h.actFor(c, h.state.handCount % 3 === 0 ? 'fold' : legal.canCheck ? 'check' : 'call');
      } else {
        h.now = h.room.nextAlarmAt()!;
        h.alarm();
      }
    }
    expect(h.state.handCount).toBe(25);
    h.send('p1', { type: 'getHands' });
    let page = h.last('p1', 'hands')!;
    expect(page.hands.map((x) => x.n)).toEqual(Array.from({ length: 20 }, (_, i) => 25 - i));
    expect(page.more).toBe(true);
    h.send('p1', { type: 'getHands', before: 6 });
    page = h.last('p1', 'hands')!;
    expect(page.hands.map((x) => x.n)).toEqual([5, 4, 3, 2, 1]);
    expect(page.more).toBe(false);
    h.send('p1', { type: 'getHands', limit: 500 });
    expect(h.last('p1', 'hands')!.hands).toHaveLength(25);
    h.send('p1', { type: 'getHands', before: 20, limit: 3 });
    expect(h.last('p1', 'hands')!.hands.map((x) => x.n)).toEqual([19, 18, 17]);

    for (const viewer of ['h', 'p1', 'p2', 'spec']) {
      const pid = h.playerId(viewer);
      h.send(viewer, { type: 'getHands', limit: 50 });
      const sums = h.last(viewer, 'hands')!;
      for (const sum of sums.hands) {
        const rec = JSON.parse(h.store.getHand(sum.n)!) as StoredHandRecord;
        const mine = rec.players.find((p) => p.playerId === pid);
        expect(sum.yourCards).toEqual(mine ? mine.hole : null);
        h.send(viewer, { type: 'getHand', n: sum.n });
        const msg = h.last(viewer, 'hand')!;
        expect(msg.record.n).toBe(sum.n);
        expect(leakedInRecordMessage(JSON.stringify(msg), hiddenInRecord(rec, pid))).toEqual([]);
        expect(JSON.stringify(msg)).not.toContain('"hole"');
      }
      expect(leakedInRecordMessage(JSON.stringify(sums), new Set())).toEqual([]);
    }
    h.send('spec', { type: 'getHand', n: 26 });
    expect(h.errors('spec').at(-1)?.code).toBe('bad_request');
  });

  it('getLog returns the full log from the store, beyond the recent cap', () => {
    const conns = connsOf(2);
    const h = setupTable({ others: 2, start: true });
    foldHands(h, conns, 70);
    expect(h.state.log.length).toBeLessThanOrEqual(300);
    h.send('p1', { type: 'getLog' });
    const full = h.last('p1', 'fullLog')!.entries;
    expect(full.length).toBeGreaterThan(300);
    expect(full.map((e) => e.id)).toEqual([...full.map((e) => e.id)].sort((x, y) => x - y));
    expect(full.at(-1)!.id).toBe(h.state.log.at(-1)!.id);
    const texts = full.map((e) => e.text);
    expect(texts[0]).toBe('Host created the room');
    expect(texts).toContain('The host started the game');
    expect(texts.filter((t) => t.startsWith('-- Hand #')).length).toBe(70);
    // Hand entries are tagged with their hand number; no hole-card codes in text.
    expect(full.filter((e) => e.kind === 'action').every((e) => e.hand !== null)).toBe(true);
    expect(texts.some((t) => /\b[2-9TJQKA][cdhs]\b/.test(t))).toBe(false);
    expect(h.last('p1', 'welcome')!.log.length).toBeLessThanOrEqual(200);
  });

  it('chat: limits, permissions and rate limiting; emotes', () => {
    const h = setupTable({ others: 1 });
    h.connect('spec', 'spectator-1', 'Spec');
    h.send('p1', { type: 'chat', text: '  hello  ' });
    for (const c of ['h', 'p1', 'spec']) expect(h.last(c, 'chat')!.message).toMatchObject({ playerId: h.playerId('p1'), name: 'P1', text: 'hello' });
    for (let i = 0; i < 4; i++) h.send('p1', { type: 'chat', text: `m${i}` });
    h.send('p1', { type: 'chat', text: 'too many' });
    expect(h.errors('p1').at(-1)?.code).toBe('rate_limited');
    h.now += 5001;
    h.send('p1', { type: 'chat', text: 'ok again' });
    expect(h.last('h', 'chat')!.message.text).toBe('ok again');
    h.host({ cmd: 'updateSettings', patch: { chat: 'seated' } });
    h.send('spec', { type: 'chat', text: 'hi' });
    expect(h.errors('spec').at(-1)?.code).toBe('not_allowed');
    h.host({ cmd: 'updateSettings', patch: { chat: 'off' } });
    h.send('p1', { type: 'chat', text: 'hi' });
    expect(h.errors('p1').at(-1)?.code).toBe('not_allowed');
    // Chat does not trigger a state broadcast.
    h.host({ cmd: 'updateSettings', patch: { chat: 'everyone' } });
    const before = h.messages('spec').filter((m) => m.type === 'state').length;
    h.now += 6000;
    h.send('spec', { type: 'chat', text: 'x'.repeat(300) });
    expect(h.messages('spec').filter((m) => m.type === 'state').length).toBe(before);
    h.send('spec', { type: 'chat', text: 'x'.repeat(301) });
    expect(h.errors('spec').at(-1)?.code).toBe('bad_request');

    const m = h.messages('h').length;
    h.send('p1', { type: 'emote', emoji: '🔥', target: h.playerId('h') });
    expect(eventsOf(h, 'h', m)).toEqual([{ t: 'emote', playerId: h.playerId('p1'), emoji: '🔥', target: h.playerId('h') }]);
    h.send('p1', { type: 'emote', emoji: '🔥' });
    expect(h.errors('p1').at(-1)?.code).toBe('rate_limited');
    h.now += 1000;
    h.send('p1', { type: 'emote', emoji: '👍', target: 'nobody' });
    expect(eventsOf(h, 'h', m).at(-1)).toMatchObject({ emoji: '👍', target: null });
  });

  it('keeps the snapshot compact', () => {
    const conns = connsOf(2);
    const h = setupTable({ others: 2, start: true });
    for (let i = 0; i < 150; i++) {
      h.now += 1001;
      h.send(conns[i % 3]!, { type: 'chat', text: `msg ${i}` });
    }
    foldHands(h, conns, 60);
    const s = h.state;
    expect(s.chat.length).toBe(100);
    expect(s.log.length).toBeLessThanOrEqual(300);
    expect(JSON.stringify(s).length).toBeLessThan(120_000);
    expect(JSON.stringify(s)).not.toContain('"actions"');
  });
});
