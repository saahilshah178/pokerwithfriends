import { describe, expect, it } from 'vitest';
import type { Card } from '../cards';
import type { GameEvent } from '../protocol';
import { createDeck, seededRandomInt, shuffleDeck, type RandomInt } from './deck';
import {
  advance,
  applyAction,
  chipsInMiddle,
  declineRunItTwice,
  forceAction,
  handViewFor,
  legalActionsFor,
  rabbitHunt,
  showCards,
  startHand,
  voteRunItTwice,
  type HandState,
  type PlayerAction,
  type StepResult,
} from './hand';
import { buildHandRecord, summarizeHand, viewHandRecord } from './record';

const ALL_CARDS = createDeck();

function check(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}

function isWhole(n: number) {
  return Number.isInteger(n) && n >= 0;
}

function pick<T>(rnd: RandomInt, arr: readonly T[]): T {
  return arr[rnd(arr.length)]!;
}

function invariants(s: HandState, initialTotal: number, ctx: string) {
  for (const p of s.seats) {
    for (const k of ['stack', 'bet', 'committed', 'ante', 'won'] as const) {
      check(isWhole(p[k]), `${ctx}: seat ${p.seat} ${k}=${p[k]}`);
    }
    check(Number.isInteger(p.bounty), `${ctx}: bounty`);
    check(p.allIn === (p.stack === 0) || s.waiting.kind === 'complete', `${ctx}: allIn flag mismatch seat ${p.seat}`);
  }
  for (const pot of s.pots) check(isWhole(pot.amount) && pot.amount > 0, `${ctx}: pot amount ${pot.amount}`);
  const stacks = s.seats.reduce((a, p) => a + p.stack, 0);
  check(stacks + chipsInMiddle(s) === initialTotal, `${ctx}: chips not conserved ${stacks}+${chipsInMiddle(s)} != ${initialTotal}`);
  if (s.waiting.kind !== 'complete') {
    const committed = s.seats.reduce((a, p) => a + p.committed, 0);
    check(chipsInMiddle(s) === committed, `${ctx}: middle ${chipsInMiddle(s)} != committed ${committed}`);
  }
  if (s.waiting.kind === 'action') {
    const seat = s.waiting.seat;
    const p = s.seats.find((q) => q.seat === seat)!;
    check(!p.folded && !p.allIn && p.stack > 0, `${ctx}: actor cannot act`);
  }
}

/** Visible cards in every per-viewer view must be the viewer's own or ones revealed by events. */
function checkViews(s: HandState, revealed: Set<Card>, ctx: string) {
  const viewers: (number | null)[] = [null, ...s.seats.map((p) => p.seat)];
  const boardCards = new Set<Card>([...s.boards.flat(), ...(s.rabbit ?? [])]);
  for (const viewer of viewers) {
    const v = handViewFor(s, viewer);
    const own = new Set<Card>(viewer === null ? [] : s.seats.find((p) => p.seat === viewer)!.cards);
    const visible: (Card | null)[] = [
      ...v.boards.flat(),
      ...(v.rabbit ?? []),
      ...v.seats.flatMap((sv) => sv.cards ?? []),
      ...(v.results ?? []).flatMap((r) => r.winningCards),
    ];
    for (const c of visible) {
      if (c === null) continue;
      check(own.has(c) || revealed.has(c) || boardCards.has(c), `${ctx}: viewer ${viewer} can see hidden card ${c}`);
    }
    for (const sv of v.seats) {
      const both = sv.cards !== null && sv.cards[0] !== null && sv.cards[1] !== null;
      check((sv.handDesc !== null) === both, `${ctx}: handDesc visibility seat ${sv.seat}`);
      if (sv.seat === viewer) check(both, `${ctx}: viewer does not see own cards`);
      const st = s.seats.find((p) => p.seat === sv.seat)!;
      if (sv.seat !== viewer && st.folded && !st.shown[0] && !st.shown[1]) check(sv.cards === null, `${ctx}: folded cards not null`);
    }
    check(v.toAct === (s.waiting.kind === 'action' ? s.waiting.seat : null), `${ctx}: toAct`);
  }
}

function randomAction(rnd: RandomInt, s: HandState, seat: number): PlayerAction {
  const legal = legalActionsFor(s, seat)!;
  const r = rnd(100);
  if (r < 12 && !legal.canCheck) return { type: 'fold' };
  if (r < 14) return { type: 'fold' };
  if (r < 70 || !legal.canRaise) return legal.canCheck ? { type: 'check' } : { type: 'call' };
  const k = rnd(4);
  const amount =
    k === 0 ? legal.minRaiseTo : k === 1 ? legal.maxRaiseTo : legal.minRaiseTo + rnd(legal.maxRaiseTo - legal.minRaiseTo + 1);
  return { type: 'raise', amount };
}

function illegalActions(rnd: RandomInt, s: HandState, seat: number): { seat: number; action: PlayerAction }[] {
  const legal = legalActionsFor(s, seat)!;
  const out: { seat: number; action: PlayerAction }[] = [];
  const other = s.seats.find((p) => p.seat !== seat)!.seat;
  out.push({ seat: other, action: { type: 'fold' } });
  out.push({ seat: 99, action: { type: 'check' } });
  if (!legal.canCheck) out.push({ seat, action: { type: 'check' } });
  else out.push({ seat, action: { type: 'call' } });
  if (legal.canRaise) {
    out.push({ seat, action: { type: 'raise', amount: legal.maxRaiseTo + 1 + rnd(5) } });
    out.push({ seat, action: { type: 'raise', amount: legal.minRaiseTo + 0.5 } });
    if (legal.minRaiseTo > s.currentBet + 1) out.push({ seat, action: { type: 'raise', amount: legal.minRaiseTo - 1 } });
  } else {
    out.push({ seat, action: { type: 'raise', amount: s.currentBet + 1000 } });
  }
  out.push({ seat, action: { type: 'raise', amount: Number.NaN } });
  out.push({ seat, action: { type: 'bogus' } as unknown as PlayerAction });
  return out;
}

function legalActionList(s: HandState, seat: number): PlayerAction[] {
  const legal = legalActionsFor(s, seat)!;
  const out: PlayerAction[] = [{ type: 'fold' }, legal.canCheck ? { type: 'check' } : { type: 'call' }];
  if (legal.canRaise) {
    out.push({ type: 'raise', amount: legal.minRaiseTo }, { type: 'raise', amount: legal.maxRaiseTo });
    if (legal.maxRaiseTo > legal.minRaiseTo) out.push({ type: 'raise', amount: Math.floor((legal.minRaiseTo + legal.maxRaiseTo) / 2) });
  }
  return out;
}

function playRandomHand(seed: number) {
  const rnd = seededRandomInt(seed);
  const nPlayers = 2 + rnd(9);
  const seatPool = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
  const seats: number[] = [];
  while (seats.length < nPlayers) seats.push(seatPool.splice(rnd(seatPool.length), 1)[0]!);
  const bb = pick(rnd, [2, 10, 20, 100]);
  const sb = rnd(3) === 0 ? rnd(bb + 1) : Math.floor(bb / 2);
  const ante = rnd(3) === 0 ? rnd(bb + 1) : 0;
  const players = seats.map((seat) => {
    const kind = rnd(4);
    const stack = kind === 0 ? 1 + rnd(bb * 2) : kind === 1 ? 1 + rnd(bb * 20) : bb * 20 + rnd(bb * 200);
    return { seat, playerId: `p${seat}`, stack };
  });
  const initialTotal = players.reduce((a, p) => a + p.stack, 0);
  const start = startHand({
    n: seed,
    players,
    buttonSeat: pick(rnd, seats),
    blinds: { sb, bb, ante, anteType: rnd(2) ? 'classic' : 'bigBlind' },
    deck: shuffleDeck(rnd),
    options: {
      runItTwice: pick(rnd, ['off', 'ask', 'always'] as const),
      autoMuck: rnd(2) === 0,
      sevenDeuceBounty: rnd(4) === 0 ? rnd(bb * 3) : 0,
    },
  });
  let state = start.state;
  let mirror: HandState = JSON.parse(JSON.stringify(state));
  const events: GameEvent[] = [...start.events];
  const revealed = new Set<Card>();
  const absorb = (evs: GameEvent[]) => {
    for (const e of evs) if (e.t === 'show') for (const c of e.cards) if (c) revealed.add(c);
  };
  absorb(start.events);

  const step = (f: (s: HandState) => StepResult, ctx: string) => {
    const before = JSON.stringify(state);
    const r = f(state);
    check(JSON.stringify(state) === before, `${ctx}: input state mutated`);
    check(r.ok, `${ctx}: rejected: ${r.ok ? '' : r.error}`);
    // JSON round trip of the state changes nothing about the outcome.
    const r2 = f(mirror);
    check(r2.ok && JSON.stringify(r2.state) === JSON.stringify(r.state), `${ctx}: JSON round-trip diverged`);
    check(JSON.stringify(r2.ok && r2.events) === JSON.stringify(r.events), `${ctx}: JSON round-trip events diverged`);
    state = r.state;
    mirror = JSON.parse(JSON.stringify(state));
    events.push(...r.events);
    absorb(r.events);
  };

  let steps = 0;
  while (state.waiting.kind !== 'complete') {
    const ctx = `seed ${seed} step ${steps}`;
    check(++steps < 500, `${ctx}: hand did not terminate`);
    invariants(state, initialTotal, ctx);
    checkViews(state, revealed, ctx);
    const w = state.waiting;
    if (w.kind === 'action') {
      for (const p of state.seats) {
        if (p.seat !== w.seat) check(legalActionsFor(state, p.seat) === null, `${ctx}: legal for non-actor`);
      }
      const legal = legalActionsFor(state, w.seat);
      check(legal !== null, `${ctx}: no legal actions for actor`);
      check(legal.canCheck || legal.callAmount > 0, `${ctx}: neither check nor call possible`);
      if (legal.canRaise) check(legal.minRaiseTo <= legal.maxRaiseTo && legal.minRaiseTo > state.currentBet, `${ctx}: bad raise range`);
      check(advance(state).ok === false, `${ctx}: advance accepted while waiting for action`);
      for (const a of legalActionList(state, w.seat)) {
        const r = applyAction(state, w.seat, a);
        check(r.ok, `${ctx}: legal action ${JSON.stringify(a)} rejected: ${r.ok ? '' : r.error}`);
      }
      const before = JSON.stringify(state);
      for (const { seat, action } of illegalActions(rnd, state, w.seat)) {
        const r = applyAction(state, seat, action);
        check(!r.ok, `${ctx}: illegal action accepted ${seat} ${JSON.stringify(action)}`);
      }
      check(JSON.stringify(state) === before, `${ctx}: illegal action changed state`);
      if (rnd(25) === 0) step((s) => forceAction(s), ctx);
      else {
        const a = randomAction(rnd, state, w.seat);
        step((s) => applyAction(s, w.seat, a), `${ctx} ${JSON.stringify(a)}`);
      }
    } else if (w.kind === 'ritVote') {
      check(applyAction(state, w.seats[0]!, { type: 'fold' }).ok === false, `${ctx}: action during vote`);
      if (rnd(6) === 0) step((s) => declineRunItTwice(s), ctx);
      else {
        const seat = pick(rnd, w.seats);
        const agree = rnd(5) !== 0;
        step((s) => voteRunItTwice(s, seat, agree), ctx);
      }
    } else {
      check(state.seats.every((p) => legalActionsFor(state, p.seat) === null), `${ctx}: legal while advancing`);
      step((s) => advance(s), ctx);
    }
  }
  const ctx = `seed ${seed} final`;
  invariants(state, initialTotal, ctx);
  checkViews(state, revealed, ctx);
  const potTotal = state.pots.reduce((a, p) => a + p.amount, 0);
  const resultTotal = state.results!.reduce((a, r) => a + r.amount, 0);
  check(potTotal === resultTotal, `${ctx}: results ${resultTotal} != pots ${potTotal}`);
  for (const r of state.results!) check(r.winners.reduce((a, w) => a + w.amount, 0) === r.amount, `${ctx}: winners sum`);
  for (const p of state.seats) {
    const won = state.results!.flatMap((r) => r.winners).filter((w) => w.seat === p.seat).reduce((a, w) => a + w.amount, 0);
    check(won === p.won, `${ctx}: won mismatch`);
    check(p.stack === p.startStack - p.committed + p.won + p.bounty, `${ctx}: stack accounting seat ${p.seat}`);
  }
  check(events.filter((e) => e.t === 'handEnd').length === 1, `${ctx}: handEnd count`);
  // Post-hand extras.
  if (rnd(3) === 0) {
    const p = pick(rnd, state.seats);
    const which = pick(rnd, ['both', 0, 1] as const);
    const r = showCards(state, p.seat, which);
    if (r.ok) {
      state = r.state;
      absorb(r.events);
    }
  }
  if (rnd(3) === 0) {
    const r = rabbitHunt(state);
    if (r.ok) state = r.state;
  }
  checkViews(state, revealed, `${ctx} after extras`);
  const rec = buildHandRecord(state, { names: {}, startedAt: 0, endedAt: 1, level: 1 });
  const spectator = JSON.stringify(viewHandRecord(rec, null)) + JSON.stringify(summarizeHand(rec, null));
  const publicCards = new Set<Card>([...revealed, ...state.boards.flat(), ...(state.rabbit ?? [])]);
  for (const c of ALL_CARDS) if (!publicCards.has(c)) check(!spectator.includes(`"${c}"`), `${ctx}: record leaks ${c}`);
  return { state, events };
}

describe('fuzz: random complete hands', () => {
  it('keeps every invariant over thousands of hands', () => {
    let runouts = 0;
    let twice = 0;
    let showdowns = 0;
    let bounties = 0;
    const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};
    const N = Number(env.FUZZ_N ?? 3000);
    for (let i = 1; i <= N; i++) {
      const { state, events } = playRandomHand(i * 7919);
      if (state.runout) runouts++;
      if (state.runTwice) twice++;
      if (state.results!.some((r) => r.handDesc !== null)) showdowns++;
      if (events.some((e) => e.t === 'bounty')) bounties++;
    }
    // Make sure the generator exercises the interesting paths.
    expect(runouts).toBeGreaterThan(N / 10);
    expect(twice).toBeGreaterThan(N / 50);
    expect(showdowns).toBeGreaterThan(N / 10);
    expect(bounties).toBeGreaterThan(0);
  }, 60_000);
});
