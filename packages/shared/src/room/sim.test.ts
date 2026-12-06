import { describe, expect, it } from 'vitest';
import { seededRandomInt, startHand, stackedDeck, type StoredHandRecord } from '../engine';
import type { RoomSettings } from '../protocol';
import { botContext } from './flow';
import { restoreRoom } from './index';
import { VARIANT_IDS, type VariantId } from '../variants';
import {
  HOST_TOKEN,
  Harness,
  actorConn,
  chooseMessage,
  chooserConns,
  hiddenInRecord,
  leakedInRecordMessage,
  restockBusted,
  scanForLeaks,
} from './testkit';
import type { Outgoing } from './types';

describe('bot context', () => {
  it('describes the table from the bot seat (seatsFromButton counts clockwise to the button)', () => {
    const seats = [0, 2, 4, 6, 8];
    const deck = stackedDeck(seats, 4, {});
    const { state } = startHand({
      n: 1,
      players: seats.map((seat) => ({ seat, playerId: `p${seat}`, stack: 1000 })),
      buttonSeat: 4,
      blinds: { sb: 5, bb: 10, ante: 0, anteType: 'classic' },
      deck,
      options: { runItTwice: 'off', autoMuck: true, sevenDeuceBounty: 0 },
    });
    // Button 4, SB 6, BB 8, UTG 0 acts first.
    expect(state.waiting).toEqual({ kind: 'action', seat: 0 });
    const ctx = botContext(state, 0, 'hard')!;
    expect(ctx).toMatchObject({
      level: 'hard',
      street: 'preflop',
      board: [],
      pot: 15,
      currentBet: 10,
      myBet: 0,
      stack: 1000,
      bigBlind: 10,
      playersInHand: 5,
      playersWithChips: 5,
      playersBehind: 4,
      tableSize: 5,
      seatsFromButton: 2, // UTG = tableSize - 3
      raisesThisRound: 0,
      wasAggressor: false,
    });
    expect(ctx.hole).toEqual(state.seats.find((s) => s.seat === 0)!.cards);
    expect(botContext(state, 2, 'easy')).toBeNull(); // not its turn
  });
});

describe('bots', () => {
  it('a table of bots plus scripted humans plays many hands of every game to completion', () => {
    const h = new Harness({
      seed: 7,
      settings: { turnTimeSec: 15, nextHandDelaySec: 2, runItTwice: 'ask', sevenDeuceBounty: 20, rebuy: 'host', variants: [...VARIANT_IDS] },
    });
    h.connect('h', HOST_TOKEN, 'Host');
    h.connect('p1', 'token-p1-xyz', 'P1');
    h.send('h', { type: 'sit', seat: 0 });
    h.send('p1', { type: 'sit', seat: 5 });
    for (const level of ['easy', 'medium', 'hard', 'easy', 'hard']) h.host({ cmd: 'addBot', level });
    h.host({ cmd: 'start' });
    const rnd = seededRandomInt(3);
    for (let i = 0; i < 100_000 && h.state.handCount < 150; i++) {
      const c = actorConn(h, ['h', 'p1']);
      if (c) {
        const legal = h.view(c).you.legal!;
        const r = rnd(10);
        if (legal.canRaise && r === 0) h.actFor(c, 'raise', legal.minRaiseTo);
        else if (legal.canCheck) h.actFor(c, 'check');
        else if (r < 4) h.actFor(c, 'call');
        else h.actFor(c, 'fold');
        continue;
      }
      for (const x of ['h', 'p1']) {
        const you = h.view(x).you;
        if (you.mustVoteRit) h.send(x, { type: 'ritVote', agree: rnd(2) === 0 });
        if (you.mustChoose) h.send(x, chooseMessage(h, x, rnd));
      }
      // The host restocks anyone who busted, bots included (nobody rebuys by themselves).
      restockBusted(h);
      const next = h.room.nextAlarmAt();
      if (next === null) throw new Error('stalled');
      h.now = Math.max(h.now, next);
      h.alarm();
    }
    expect(h.state.handCount).toBe(150);
    const played = new Set<string>();
    for (const json of h.store.listHands(null, 150)) played.add((JSON.parse(json) as StoredHandRecord).variant);
    expect([...played].sort()).toEqual([...VARIANT_IDS].sort());
    const bots = h.state.players.filter((p) => p.isBot);
    expect(bots).toHaveLength(5);
    // Bots never use time chips or time out.
    expect(bots.every((b) => b.timeChips === h.state.settings.timeChips && b.timeouts === 0 && !b.away)).toBe(true);
    // Bots really played (and were restocked when they busted).
    for (const b of bots) expect(h.state.stats[b.id]!.hands).toBeGreaterThan(0);
    expect(bots.some((b) => h.state.stats[b.id]!.calls + h.state.stats[b.id]!.bets + h.state.stats[b.id]!.raises > 0)).toBe(true);
    expect(h.state.players.some((p) => p.rebuys > 0)).toBe(true);
  });
});

// ───────────────────────────── Long randomized simulation ─────────────────────────────

const HUMANS = ['h', 'p1', 'p2', 'p3', 'p4'];
const tokenOf = (c: string) => (c === 'h' ? HOST_TOKEN : `token-${c}-sim`);

function randomVariants(rnd: (n: number) => number): VariantId[] {
  const list = VARIANT_IDS.filter(() => rnd(4) === 0);
  return list.length > 0 ? list : [VARIANT_IDS[rnd(VARIANT_IDS.length)]!];
}

function randomPatch(rnd: (n: number) => number): Partial<RoomSettings> {
  const options: (() => Partial<RoomSettings>)[] = [
    () => ({ turnTimeSec: [0, 5, 10, 30][rnd(4)]! }),
    () => ({ smallBlind: 5 + rnd(20), bigBlind: 20 + rnd(40) }),
    () => ({ ante: [0, 0, 5, 15][rnd(4)]!, anteType: rnd(2) ? 'classic' : 'bigBlind' }),
    () => ({ runItTwice: (['off', 'ask', 'always'] as const)[rnd(3)]! }),
    () => ({ rebuy: (['off', 'host'] as const)[rnd(2)]!, rebuyAmount: 100 + rnd(2000) }),
    () => ({ stats: rnd(2) === 0, handHistory: rnd(3) !== 0 }),
    () => ({ blindSchedule: { mode: (['off', 'hands', 'orbits', 'minutes'] as const)[rnd(4)]!, interval: 1 + rnd(3), multiplier: 1.5, levels: [] } }),
    () => ({ sevenDeuceBounty: rnd(2) * 25, autoMuck: rnd(2) === 0, showEquity: rnd(2) === 0 }),
    () => ({ dealAwayPlayers: rnd(2) === 0, awayAfterTimeouts: rnd(3) }),
    () => ({ maxSeats: 2 + rnd(9) }),
    () => ({ startingStack: 200 + rnd(3000), seatApproval: rnd(3) === 0 }),
    () => ({ timeChips: rnd(3), timeChipSec: 5 + rnd(20), nextHandDelaySec: 1 + rnd(4) }),
    () => ({ allowShowCards: rnd(2) === 0, rabbitHunt: rnd(2) === 0, chat: (['everyone', 'seated', 'off'] as const)[rnd(3)]!, whispers: rnd(4) !== 0 }),
    () => ({ variants: randomVariants(rnd), variantHands: rnd(3) === 0 ? 0 : 1 + rnd(5), betLimit: rnd(2) === 0 ? 'potLimit' : 'noLimit' }),
    () => ({ redrawFeeBB: rnd(4) }),
  ];
  return options[rnd(options.length)]!();
}

function simulateRoom(seed: number, targetHands: number, seen: Set<string>): { calls: number; hands: number } {
  const rnd = seededRandomInt(seed * 7919 + 1);
  const h = new Harness({
    seed,
    roundTrip: true,
    settings: {
      turnTimeSec: 10,
      nextHandDelaySec: 1,
      startingStack: 300 + rnd(1500),
      runItTwice: (['off', 'ask', 'always'] as const)[rnd(3)],
      variants: randomVariants(rnd),
      variantHands: rnd(2) === 0 ? 0 : 1 + rnd(20),
      betLimit: rnd(2) === 0 ? 'potLimit' : 'noLimit',
    },
  });
  const humans = HUMANS.slice(0, 2 + rnd(4));
  for (const c of humans) h.connect(c, tokenOf(c), c.toUpperCase());
  humans.forEach((c, i) => h.send(c, { type: 'sit', seat: i }));
  for (let b = rnd(4); b > 0; b--) h.host({ cmd: 'addBot', level: (['easy', 'medium', 'hard'] as const)[rnd(3)] });
  h.host({ cmd: 'start' });

  let hands = 0;
  let lastGameHands = 0;
  const pickPlayer = () => {
    const ids = h.state.players.filter((p) => !p.removed).map((p) => p.id);
    return rnd(5) === 0 ? 'nobody' : ids[rnd(ids.length)];
  };
  const connected = () => humans.filter((c) => h.live.has(c));

  for (let step = 0; step < 60_000; step++) {
    // Track progress: count completed hands across games.
    if (h.state.handCount < lastGameHands) lastGameHands = 0;
    if (h.state.handCount > lastGameHands) {
      hands += h.state.handCount - lastGameHands;
      lastGameHands = h.state.handCount;
    }
    seen.add(`phase:${h.state.phase}`);
    if (h.state.hand) seen.add(`stage:${h.state.hand.state.stage}`);
    if (h.state.hand?.state.runTwice) seen.add('twice');
    if (h.state.hand) seen.add(`variant:${h.state.hand.state.variant}`);
    if (hands >= targetHands) break;

    const roll = rnd(100);
    const conns = connected();
    const c = conns.length > 0 ? conns[rnd(conns.length)]! : null;

    if (roll < 45) {
      // Whoever must act plays something legal-ish.
      const actor = actorConn(h, conns);
      if (actor) {
        const legal = h.view(actor).you.legal!;
        const r = rnd(20);
        if (r === 0) h.actFor(actor, 'check'); // possibly illegal
        else if (r === 1) h.send(actor, { type: 'act', hand: h.view(actor).hand!.n, seq: h.view(actor).hand!.seq - 1, action: 'fold' });
        else if (legal.canRaise && r < 5) h.actFor(actor, 'raise', r === 2 ? legal.maxRaiseTo : legal.minRaiseTo + rnd(Math.max(1, legal.maxRaiseTo - legal.minRaiseTo + 1)));
        else if (legal.canCheck) h.actFor(actor, 'check');
        else if (r < 15) h.actFor(actor, 'call');
        else h.actFor(actor, 'fold');
        continue;
      }
    }
    if (roll < 70) {
      // Let time pass.
      const next = h.room.nextAlarmAt();
      if (next !== null) {
        h.now = Math.max(h.now, rnd(4) === 0 ? next + rnd(5000) : next);
        h.alarm();
      } else h.tick(1000 + rnd(3000));
      continue;
    }
    if (roll < 60) {
      // Whoever has a choice to make answers it: usually validly, sometimes late, twice or with junk.
      const chooser = chooserConns(h, conns)[0];
      if (chooser) {
        const msg = chooseMessage(h, chooser, rnd) as Record<string, unknown>;
        const r = rnd(12);
        if (r === 0) h.send(chooser, { ...msg, hand: (msg.hand as number) - 1 });
        else if (r === 1) h.send(chooser, { ...msg, cards: [0, 0, 'x'], redraw: 'maybe' });
        else {
          h.send(chooser, msg);
          if (r === 2) h.send(chooser, msg);
        }
        continue;
      }
    }
    if (roll < 76 && c) {
      const you = h.view(c).you;
      if (you.mustVoteRit) h.send(c, { type: 'ritVote', agree: rnd(2) === 0 });
      else if (you.canShow && rnd(2) === 0) h.send(c, { type: 'show', cards: (['all', 0, 1] as const)[rnd(3)] });
      else if (you.canRabbit) h.send(c, { type: 'rabbit' });
      else if (you.seat === null) h.send(c, { type: 'sit', seat: rnd(10) });
      else if (rnd(3) === 0) h.send(c, { type: 'away', away: rnd(2) === 0 });
      else h.send(c, { type: 'timeChip' });
      continue;
    }
    if (roll < 80) {
      // Disconnect / reconnect, sometimes a second tab.
      const victim = humans[rnd(humans.length)]!;
      if (h.live.has(victim) && rnd(2) === 0) h.drop(victim);
      else if (!h.live.has(victim)) h.connect(victim, tokenOf(victim));
      else h.connect(`${victim}-tab${rnd(3)}`, tokenOf(victim));
      continue;
    }
    if (roll < 84 && c) {
      const r = rnd(6);
      if (r === 0) {
        // Table chat or a whisper (sometimes to a bot, nobody or oneself); scanForLeaks checks whispers reach only their two parties.
        if (rnd(2) === 0) h.send(c, { type: 'chat', text: `hi ${step}` });
        else {
          h.send(c, { type: 'chat', text: `psst secret ${step}`, to: pickPlayer() });
          if (h.state.chat.at(-1)?.text === `psst secret ${step}`) seen.add('whisper');
        }
      }
      else if (r === 1) h.send(c, { type: 'emote', emoji: '🎉' });
      else if (r === 2) h.send(c, { type: 'getHands', limit: 1 + rnd(10) });
      else if (r === 3) {
        const n = 1 + rnd(Math.max(1, h.state.handCount));
        h.send(c, { type: 'getHand', n });
      } else if (r === 4) h.send(c, { type: 'stand' });
      else h.connect(`${c}-tab${rnd(3)}`, tokenOf(c), `N${rnd(100)}`); // a rename attempt
      continue;
    }
    if (roll < 96 && h.live.has('h')) {
      // Host commands (some deliberately bad).
      const r = rnd(22);
      const s = h.state;
      switch (r) {
        case 0:
          h.host({ cmd: 'updateSettings', patch: randomPatch(rnd) });
          break;
        case 1:
          if (rnd(4) === 0) h.host({ cmd: 'pause' });
          break;
        case 2:
          h.host({ cmd: 'resume' });
          break;
        case 3:
          h.host({ cmd: 'stopAfterHand', value: rnd(2) === 0 });
          break;
        case 4:
          if (rnd(10) === 0) h.host({ cmd: 'endGame' });
          break;
        case 5:
          if (s.phase === 'ended' || rnd(15) === 0) h.host({ cmd: 'newGame' });
          break;
        case 6:
          h.host({ cmd: 'start' });
          break;
        case 7:
          h.host({ cmd: 'approveSeat', playerId: s.seatRequests[0]?.playerId ?? pickPlayer() });
          break;
        case 8:
          h.host({ cmd: 'denySeat', playerId: pickPlayer() });
          break;
        case 9:
          h.host({ cmd: 'restock', playerId: s.players.find((p) => p.seat !== null && p.stack === 0)?.id ?? pickPlayer() });
          break;
        case 10:
          if (rnd(3) === 0) h.host({ cmd: 'kick', playerId: pickPlayer() });
          break;
        case 11:
          h.host({ cmd: 'setStack', playerId: pickPlayer(), stack: rnd(4000) });
          break;
        case 12:
          h.host({ cmd: 'setAway', playerId: pickPlayer(), away: rnd(2) === 0 });
          break;
        case 13:
          h.host({ cmd: 'setTimeChips', playerId: pickPlayer(), count: rnd(5) });
          break;
        case 14:
          h.host({ cmd: 'moveSeat', playerId: pickPlayer(), seat: rnd(10) });
          break;
        case 15:
          h.host({ cmd: 'shuffleSeats' });
          break;
        case 16:
          if (rnd(2) === 0) h.host({ cmd: 'addBot', level: 'medium' });
          break;
        case 17:
          h.host({ cmd: 'setBlindLevel', level: 1 + rnd(6) });
          break;
        case 18:
          if (rnd(10) === 0) {
            const to = humans[rnd(humans.length)]!;
            h.host({ cmd: 'transferHost', playerId: h.live.has(to) ? h.playerId(to) : pickPlayer() });
            // Hand it back so the host connection keeps exercising commands.
            const newHost = humans.find((x) => h.live.has(x) && h.view(x).you.isHost);
            if (newHost && newHost !== 'h') h.send(newHost, { type: 'host', cmd: 'transferHost', playerId: h.playerId('h') });
          }
          break;
        default:
          break;
      }
      continue;
    }
    // Healing: keep the game able to move on.
    if (!h.live.has('h')) h.connect('h', HOST_TOKEN);
    const s = h.state;
    if (s.phase === 'paused') h.host({ cmd: 'resume' });
    else if (s.phase === 'ended') h.host({ cmd: 'newGame' });
    else if (s.phase === 'lobby') {
      for (const x of humans) {
        if (!h.live.has(x)) h.connect(x, tokenOf(x));
        const v = h.view(x);
        if (v.you.seat === null && !v.you.seatRequested) {
          const free = v.seats.findIndex((id) => id === null);
          if (free >= 0) h.send(x, { type: 'sit', seat: free });
        }
      }
      for (const r of h.state.seatRequests.slice()) h.host({ cmd: 'approveSeat', playerId: r.playerId });
      h.host({ cmd: 'start' });
    } else {
      for (const p of s.players) if (p.seat !== null && p.away && !p.isBot) h.host({ cmd: 'setAway', playerId: p.id, away: false });
      for (const x of humans) {
        if (!h.live.has(x)) h.connect(x, tokenOf(x));
        const you = h.view(x).you;
        if (you.seat === null && !you.seatRequested) {
          const free = h.view(x).seats.findIndex((id) => id === null);
          if (free >= 0) h.send(x, { type: 'sit', seat: free });
        }
      }
      if (h.view('h').you.isHost) restockBusted(h);
      for (const r of h.state.seatRequests.slice()) h.host({ cmd: 'approveSeat', playerId: r.playerId });
      // Elimination games with everyone busted but one: start over.
      const withChips = h.state.players.filter((p) => p.seat !== null && p.stack > 0).length;
      if (withChips < 2 && h.state.hand?.state.waiting.kind !== 'action') {
        if (h.state.phase === 'running' || h.state.phase === 'paused') h.host({ cmd: 'endGame' });
      }
    }
  }

  // Names never changed after the first hello.
  for (const c of humans) {
    if (!h.live.has(c)) h.connect(c, tokenOf(c));
    expect(h.view(c).players.find((p) => p.id === h.playerId(c))?.name).toBe(c === 'h' ? 'Host' : c.toUpperCase());
  }
  // History responses never leak (or are refused when hand history is off).
  for (const c of humans) {
    const pid = h.playerId(c);
    h.send(c, { type: 'getHands', limit: 50 });
    if (!h.state.settings.handHistory) {
      expect(h.errors(c).at(-1)?.code).toBe('not_allowed');
      continue;
    }
    for (const sum of h.last(c, 'hands')!.hands) {
      const rec = JSON.parse(h.store.getHand(sum.n)!) as StoredHandRecord;
      h.send(c, { type: 'getHand', n: sum.n });
      const msg = h.last(c, 'hand')!;
      expect(leakedInRecordMessage(JSON.stringify(msg), hiddenInRecord(rec, pid))).toEqual([]);
    }
  }
  expect(h.internalErrors).toEqual([]);
  return { calls: h.calls, hands };
}

describe('long seeded simulation', () => {
  it('many chaotic rooms keep their invariants after every call and keep making progress', () => {
    let calls = 0;
    const seen = new Set<string>();
    for (let seed = 1; seed <= 12; seed++) {
      const r = simulateRoom(seed, 40, seen);
      expect(r.hands, `room ${seed} stalled after ${r.calls} calls`).toBeGreaterThanOrEqual(40);
      calls += r.calls;
    }
    expect(calls).toBeGreaterThan(5000);
    expect([...seen].filter((k) => k.startsWith('variant:')).length).toBeGreaterThan(8);
    // The chaos reached the interesting corners.
    for (const k of ['phase:lobby', 'phase:running', 'phase:paused', 'phase:ended', 'stage:ritVote', 'stage:runout', 'stage:showdown', 'stage:choice', 'twice', 'whisper']) {
      expect(seen.has(k), k).toBe(true);
    }
    // Real bot decisions (Monte Carlo equity) make this much slower than the default timeout allows.
  }, 120_000);
});

describe('harness self-checks', () => {
  it('the leak scanner catches a hidden card, and restoreRoom rejects unknown snapshots', () => {
    const h = new Harness();
    h.connect('h', HOST_TOKEN, 'Host');
    h.connect('p1', 'token-p1-xyz', 'P1');
    h.send('h', { type: 'sit', seat: 0 });
    h.send('p1', { type: 'sit', seat: 1 });
    h.host({ cmd: 'start' });
    h.until(() => h.state.hand !== null);
    const theirs = h.state.hand!.state.seats.find((s) => s.playerId === h.playerId('p1'))!.cards[0];
    const fake = { connId: 'h', message: { type: 'state', view: h.view('h'), events: [{ t: 'show', seat: 1, cards: [theirs, null] }] } };
    expect(() => scanForLeaks(h.state, [fake as unknown as Outgoing])).toThrow(/leaked/);
    const mine = { connId: 'p1', message: { ...fake.message, view: h.view('p1') } };
    expect(() => scanForLeaks(h.state, [mine as unknown as Outgoing])).not.toThrow();
    expect(() => restoreRoom({ v: 999 }, h.deps)).toThrow();
    // ...and a whisper (or its text) sent to a third party.
    h.connect('spec', 'spectator-1', 'Spec');
    h.send('p1', { type: 'chat', text: 'between us two', to: h.playerId('h') });
    const whisper = h.last('p1', 'chat')!;
    expect(() => scanForLeaks(h.state, [{ connId: 'h', message: whisper }])).not.toThrow();
    expect(() => scanForLeaks(h.state, [{ connId: 'spec', message: whisper }])).toThrow(/whisper/);
    const quoted = { type: 'error', code: 'bad_request', message: 'between us two', fatal: false } as const;
    expect(() => scanForLeaks(h.state, [{ connId: 'spec', message: quoted }])).toThrow(/leaked/);
  });
});
