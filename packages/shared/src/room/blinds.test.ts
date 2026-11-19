import { describe, expect, it } from 'vitest';
import type { GameEvent } from '../protocol';
import { levelBlinds } from './state';
import { actorConn, connsOf, setupTable, type Harness } from './testkit';

/** Fold for whoever acts until `count` more hands have completed (stops waiting for the next deal). */
function playHands(h: Harness, conns: string[], count: number): void {
  const target = h.state.handCount + count;
  for (let i = 0; i < 5000 && h.state.handCount < target; i++) {
    const c = actorConn(h, conns);
    if (c) h.actFor(c, 'fold');
    else {
      const next = h.room.nextAlarmAt();
      if (next === null) throw new Error('stuck');
      h.now = Math.max(h.now, next);
      h.alarm();
    }
  }
  expect(h.state.handCount).toBe(target);
}

function dealNext(h: Harness): void {
  const n = h.state.handCount;
  h.until(() => h.state.hand !== null && h.state.hand.state.n === n + 1);
}

const allEvents = (h: Harness, c: string): GameEvent[] => h.messages(c).flatMap((m) => (m.type === 'state' ? m.events : []));

describe('blind schedules', () => {
  it("'hands': level up after `interval` completed hands, between hands, with an event and a log line", () => {
    const conns = connsOf(1);
    const h = setupTable({ others: 1, start: true, settings: { blindSchedule: { mode: 'hands', interval: 2, multiplier: 2, levels: [] } } });
    expect(h.view('h').blinds).toEqual({ level: 1, sb: 10, bb: 20, ante: 0, next: { sb: 20, bb: 40, ante: 0 }, remaining: { unit: 'hands', value: 2 }, levelEndsAt: null });
    playHands(h, conns, 1);
    expect(h.view('h').blinds.remaining).toEqual({ unit: 'hands', value: 1 });
    playHands(h, conns, 1);
    expect(h.view('h').blinds).toMatchObject({ level: 1, remaining: { unit: 'hands', value: 0 } });
    dealNext(h);
    expect(h.view('h').blinds).toMatchObject({ level: 2, sb: 20, bb: 40, remaining: { unit: 'hands', value: 2 } });
    expect(h.view('h').hand).toMatchObject({ n: 3, sb: 20, bb: 40 });
    const ev = allEvents(h, 'h');
    const up = ev.findIndex((e) => e.t === 'blindsUp');
    expect(ev[up]).toEqual({ t: 'blindsUp', level: 2, sb: 20, bb: 40, ante: 0 });
    expect(ev[up + 1]).toEqual({ t: 'handStart', n: 3 });
    expect(h.state.log.some((e) => e.kind === 'blinds' && e.text === 'Blinds are up: level 2, 20/40')).toBe(true);
  });

  it("'orbits': an orbit is as many hands as players dealt in when it began", () => {
    const conns = connsOf(2);
    const h = setupTable({ others: 2, start: true, settings: { blindSchedule: { mode: 'orbits', interval: 1, multiplier: 2, levels: [{ sb: 15, bb: 30, ante: 5 }] } } });
    dealNext(h);
    expect(h.view('h').blinds.remaining).toEqual({ unit: 'orbits', value: 1 });
    playHands(h, conns, 3);
    dealNext(h);
    expect(h.view('h').blinds).toMatchObject({ level: 2, sb: 15, bb: 30, ante: 5, next: { sb: 30, bb: 60, ante: 10 } });
    expect(h.view('h').hand).toMatchObject({ n: 4, sb: 15, bb: 30, ante: 5 });
    // A player leaving mid-orbit does not shorten it.
    playHands(h, conns, 1);
    h.send('p2', { type: 'stand' });
    playHands(h, conns.slice(0, 2), 2);
    dealNext(h);
    expect(h.view('h').blinds.level).toBe(3);
    expect(h.view('h').hand!.n).toBe(7);
  });

  it("'minutes': running game clock, frozen while paused or when no hand can be dealt", () => {
    const conns = connsOf(1);
    const h = setupTable({ others: 1, settings: { turnTimeSec: 0, blindSchedule: { mode: 'minutes', interval: 1, multiplier: 2, levels: [] } } });
    // Lobby: clock not running.
    expect(h.view('h').blinds).toMatchObject({ remaining: { unit: 'ms', value: 60_000 }, levelEndsAt: null });
    h.now += 30_000;
    h.alarm();
    h.host({ cmd: 'start' });
    const t0 = h.now;
    expect(h.view('h').blinds).toMatchObject({ remaining: { unit: 'ms', value: 60_000 }, levelEndsAt: t0 + 60_000 });
    dealNext(h); // first hand after DEAL_RESUME_DELAY_MS
    h.now = t0 + 20_000;
    h.host({ cmd: 'pause' });
    expect(h.view('h').blinds).toMatchObject({ remaining: { unit: 'ms', value: 40_000 }, levelEndsAt: null });
    h.now += 600_000;
    h.alarm();
    expect(h.view('h').blinds.remaining).toEqual({ unit: 'ms', value: 40_000 });
    h.host({ cmd: 'resume' });
    expect(h.view('h').blinds.levelEndsAt).toBe(h.now + 40_000);
    // No human connected: no hand can be dealt, the clock stops too (once the live hand is over).
    playHands(h, conns, 1);
    const left = h.view('h').blinds.remaining!.value;
    h.drop('p1');
    h.drop('h');
    h.now += 600_000;
    h.alarm();
    h.connect('h', 'host-token-000');
    expect(h.view('h').blinds.remaining!.value).toBe(left);
    h.connect('p1', 'token-p1-xyz');
    // Play on until 60s of running clock have passed; the level changes only at the next deal.
    for (let i = 0; i < 1000 && h.view('h').blinds.level === 1; i++) {
      const c = actorConn(h, conns);
      if (c) {
        h.now += 3000;
        h.actFor(c, 'fold');
      } else {
        h.now = h.room.nextAlarmAt()!;
        h.alarm();
      }
    }
    expect(h.view('h').blinds).toMatchObject({ level: 2, sb: 20, bb: 40 });
    expect(h.view('h').hand!.bb).toBe(40);
    expect(h.view('h').blinds.remaining!.value).toBeGreaterThan(50_000);
  });

  it('setBlindLevel jumps from the next hand and restarts that level', () => {
    const conns = connsOf(1);
    const h = setupTable({ others: 1, start: true, settings: { blindSchedule: { mode: 'hands', interval: 3, multiplier: 2, levels: [] } } });
    playHands(h, conns, 2);
    dealNext(h);
    h.host({ cmd: 'setBlindLevel', level: 4 });
    const v = h.view('h');
    const lvl4 = levelBlinds(h.state.settings, 3);
    expect(v.blinds).toMatchObject({ level: 4, sb: lvl4.sb, bb: lvl4.bb, remaining: { unit: 'hands', value: 3 } });
    expect(v.hand!.bb).toBe(20); // the live hand keeps its blinds
    expect(h.last('h', 'state')!.events).toContainEqual({ t: 'blindsUp', level: 4, ...lvl4 });
    playHands(h, conns, 1);
    dealNext(h);
    expect(h.view('h').hand!.bb).toBe(lvl4.bb);
    expect(h.view('h').blinds.remaining).toEqual({ unit: 'hands', value: 3 });
  });

  it('changing base blinds mid-game restarts from level 1 at the new values from the next hand', () => {
    const conns = connsOf(1);
    const h = setupTable({ others: 1, start: true, settings: { blindSchedule: { mode: 'hands', interval: 1, multiplier: 2, levels: [] } } });
    playHands(h, conns, 2);
    dealNext(h);
    expect(h.view('h').blinds.level).toBe(3);
    h.host({ cmd: 'updateSettings', patch: { smallBlind: 25, bigBlind: 50 } });
    expect(h.view('h').blinds).toMatchObject({ level: 1, sb: 25, bb: 50 });
    expect(h.view('h').hand!.bb).toBe(80);
    expect(h.last('h', 'state')!.log.at(-1)!.text).toBe('The host changed small blind 10 → 25, big blind 20 → 50');
    playHands(h, conns, 1);
    dealNext(h);
    expect(h.view('h').hand).toMatchObject({ sb: 25, bb: 50 });
  });

  it("schedule 'off' shows no next level", () => {
    const h = setupTable({ others: 1 });
    expect(h.view('h').blinds).toEqual({ level: 1, sb: 10, bb: 20, ante: 0, next: null, remaining: null, levelEndsAt: null });
  });
});
