import { describe, expect, it } from 'vitest';
import type { Card } from '../cards';
import type { BetLimit, GameEvent } from '../protocol';
import { VARIANT_IDS, variantRules, type PlayerChoice, type VariantId } from '../variants';
import { createDeck, seededRandomInt, shuffleDeck, type RandomInt } from './deck';
import {
  advance,
  applyAction,
  applyChoice,
  choiceFor,
  chipsInMiddle,
  declineRunItTwice,
  defaultChoice,
  forceAction,
  forceChoices,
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
import { buildHandRecord, runoutEquity, summarizeHand, viewHandRecord } from './record';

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
    for (const k of ['stack', 'bet', 'committed', 'ante', 'fee', 'won'] as const) {
      check(isWhole(p[k]), `${ctx}: seat ${p.seat} ${k}=${p[k]}`);
    }
    check(Number.isInteger(p.bounty), `${ctx}: bounty`);
    check(p.allIn === (p.stack === 0) || s.waiting.kind === 'complete', `${ctx}: allIn flag mismatch seat ${p.seat}`);
    check(p.cards.length === p.shown.length, `${ctx}: shown not parallel to cards`);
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
  checkCards(s, ctx);
}

/** Every card of the variant's deck is in exactly one place; nothing duplicated or lost. */
function checkCards(s: HandState, ctx: string) {
  const rules = variantRules(s.variant);
  const full = createDeck(rules.deck);
  check(s.deck.length === full.length && new Set(s.deck).size === full.length, `${ctx}: deck is not a permutation`);
  check(s.deck.every((c) => full.includes(c)), `${ctx}: foreign card in deck`);
  const out = new Set(s.deck.slice(0, s.deckPos));
  const stub = new Set(s.deck.slice(s.deckPos));
  const holes = s.seats.flatMap((p) => p.cards);
  check(new Set(holes).size === holes.length, `${ctx}: a hole card is held twice`);
  const boardCards: Card[] = [...s.boards[0]!];
  for (let b = 1; b < s.boards.length; b++) {
    const bd = s.boards[b]!;
    let shared = 0;
    if (s.runTwice) while (shared < bd.length && bd[shared] === s.boards[0]![shared]) shared++;
    boardCards.push(...bd.slice(shared));
  }
  check(new Set(boardCards).size === boardCards.length, `${ctx}: board card dealt twice`);
  for (const c of [...holes, ...boardCards]) {
    check(out.has(c), `${ctx}: ${c} is in play but not dealt`);
    check(!holes.includes(c) || !boardCards.includes(c), `${ctx}: ${c} both on board and in a hand`);
  }
  const discards = new Set(s.seats.flatMap((p) => p.discarded));
  for (const c of out) check(holes.includes(c) || boardCards.includes(c) || discards.has(c), `${ctx}: card ${c} lost`);
  check(out.size + stub.size === full.length, `${ctx}: card count`);
  const expectedHole = rules.holeCards - (s.discardDone ? (rules.discard?.count ?? 0) : 0);
  for (const p of s.seats) {
    if (!p.folded) check(p.cards.length === expectedHole, `${ctx}: seat ${p.seat} holds ${p.cards.length} cards`);
  }
}

/** Visible cards in every per-viewer view must be the viewer's own or ones revealed by events. */
function checkViews(s: HandState, revealed: Set<Card>, ctx: string) {
  const viewers: (number | null)[] = [null, ...s.seats.map((p) => p.seat)];
  const boardCards = new Set<Card>([...s.boards.flat(), ...(s.rabbit ?? [])]);
  const rules = variantRules(s.variant);
  for (const viewer of viewers) {
    const v = handViewFor(s, viewer);
    check(v.variant === s.variant && v.betLimit === s.options.betLimit, `${ctx}: view variant`);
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
    const json = JSON.stringify(v);
    for (const p of s.seats) {
      for (const c of p.discarded) {
        if (!own.has(c) && !revealed.has(c) && !boardCards.has(c)) check(!json.includes(`"${c}"`), `${ctx}: discard ${c} leaks to ${viewer}`);
      }
    }
    for (const sv of v.seats) {
      const st = s.seats.find((p) => p.seat === sv.seat)!;
      const all = sv.cards !== null && sv.cards.length > 0 && sv.cards.every((c) => c !== null);
      const nameable = !(rules.holeUse === 'exactlyTwo' && s.boards[0]!.length < 3);
      check((sv.handDesc !== null) === (all && nameable), `${ctx}: handDesc visibility seat ${sv.seat}`);
      if (sv.seat === viewer) check(all, `${ctx}: viewer does not see own cards`);
      if (sv.cards) check(sv.cards.length === st.cards.length, `${ctx}: card count in view`);
      if (sv.seat !== viewer && st.folded && !st.shown.some(Boolean)) check(sv.cards === null, `${ctx}: folded cards not null`);
    }
    check(v.toAct === (s.waiting.kind === 'action' ? s.waiting.seat : null), `${ctx}: toAct`);
    check((v.choice !== null) === (s.waiting.kind === 'choice'), `${ctx}: choice view`);
    if (rules.boards === 2) check(v.rabbit === null, `${ctx}: rabbit with two boards`);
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

function randomChoice(rnd: RandomInt, s: HandState, seat: number): PlayerChoice {
  const c = choiceFor(s, seat)!;
  if (c.kind === 'redraw') return { kind: 'redraw', redraw: rnd(2) === 0 };
  const n = s.seats.find((p) => p.seat === seat)!.cards.length;
  const idx = Array.from({ length: n }, (_, k) => k);
  for (let i = n - 1; i > 0; i--) {
    const j = rnd(i + 1);
    [idx[i], idx[j]] = [idx[j]!, idx[i]!];
  }
  return { kind: c.kind, cards: idx.slice(0, c.count) };
}

function illegalChoices(s: HandState, seat: number): { seat: number; choice: PlayerChoice }[] {
  const c = choiceFor(s, seat)!;
  const n = s.seats.find((p) => p.seat === seat)!.cards.length;
  const out: { seat: number; choice: PlayerChoice }[] = [];
  const notAsked = s.seats.find((p) => !(s.waiting.kind === 'choice' && s.waiting.seats.includes(p.seat)));
  out.push({ seat: 99, choice: { kind: 'redraw', redraw: false } });
  if (c.kind === 'redraw') {
    if (notAsked) out.push({ seat: notAsked.seat, choice: { kind: 'redraw', redraw: true } });
    out.push({ seat, choice: { kind: 'redraw', redraw: 'yes' } as unknown as PlayerChoice });
    out.push({ seat, choice: { kind: 'discard', cards: [0] } });
  } else {
    if (notAsked) out.push({ seat: notAsked.seat, choice: { kind: c.kind, cards: Array.from({ length: c.count }, (_, k) => k) } });
    out.push({ seat, choice: { kind: c.kind, cards: [] } });
    out.push({ seat, choice: { kind: c.kind, cards: Array.from({ length: c.count + 1 }, (_, k) => k) } });
    if (c.count >= 2) out.push({ seat, choice: { kind: c.kind, cards: Array.from({ length: c.count }, () => 0) } });
    out.push({ seat, choice: { kind: c.kind, cards: Array.from({ length: c.count }, (_, k) => n + k) } });
    out.push({ seat, choice: { kind: c.kind, cards: Array.from({ length: c.count }, (_, k) => k + 0.5) } });
    out.push({ seat, choice: { kind: 'redraw', redraw: true } });
    out.push({ seat, choice: { kind: c.kind === 'discard' ? 'expose' : 'discard', cards: Array.from({ length: c.count }, (_, k) => k) } });
  }
  out.push({ seat, choice: null as unknown as PlayerChoice });
  return out.filter((x) => !(x.choice?.kind === c.kind && c.count === 0 && 'cards' in x.choice));
}

interface Stats {
  runout: boolean;
  faceUp: boolean;
  twice: boolean;
  showdown: boolean;
  bounty: boolean;
  discard: boolean;
  hiddenDiscardRunout: boolean;
  redraw: boolean;
  expose: boolean;
  redExtras: number;
  potLimitCap: boolean;
}

function playRandomHand(seed: number, variant: VariantId, betLimit: BetLimit) {
  const rnd = seededRandomInt(seed);
  const rules = variantRules(variant);
  const nPlayers = 2 + rnd(rules.maxPlayers - 1);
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
    variant,
    players,
    buttonSeat: pick(rnd, seats),
    blinds: { sb, bb, ante, anteType: rnd(2) ? 'classic' : 'bigBlind' },
    deck: shuffleDeck(rnd, rules.deck),
    options: {
      runItTwice: pick(rnd, ['off', 'ask', 'always'] as const),
      autoMuck: rnd(2) === 0,
      sevenDeuceBounty: rnd(4) === 0 ? rnd(bb * 3) : 0,
      betLimit,
      redrawFee: rnd(3) === 0 ? 0 : rnd(bb * 3),
    },
  });
  let state = start.state;
  let mirror: HandState = JSON.parse(JSON.stringify(state));
  const events: GameEvent[] = [...start.events];
  const revealed = new Set<Card>();
  const stats: Stats = {
    runout: false,
    faceUp: false,
    twice: false,
    showdown: false,
    bounty: false,
    discard: false,
    hiddenDiscardRunout: false,
    redraw: false,
    expose: false,
    redExtras: 0,
    potLimitCap: false,
  };
  const absorb = (evs: GameEvent[], after: HandState, ctx: string) => {
    for (const e of evs) {
      if (e.t === 'show') {
        for (const c of e.cards) if (c) revealed.add(c);
        // Hands are never shown while a discard could still depend on them.
        if (rules.discard && after.waiting.kind !== 'complete' && rules.expose === 0) {
          check(after.discardDone, `${ctx}: cards shown before the discard`);
        }
      }
    }
  };
  absorb(start.events, state, `seed ${seed} start`);

  const step = (f: (s: HandState) => StepResult, ctx: string) => {
    const before = JSON.stringify(state);
    const r = f(state);
    check(JSON.stringify(state) === before, `${ctx}: input state mutated`);
    check(r.ok, `${ctx}: rejected: ${r.ok ? '' : r.error}`);
    // JSON round trip of the state changes nothing about the outcome.
    const r2 = f(mirror);
    check(r2.ok && JSON.stringify(r2.state) === JSON.stringify(r.state), `${ctx}: JSON round-trip diverged`);
    check(JSON.stringify(r2.ok && r2.events) === JSON.stringify(r.events), `${ctx}: JSON round-trip events diverged`);
    if (r.events.some((e) => e.t === 'street') && state.runout && !state.faceUp && rules.discard) stats.hiddenDiscardRunout = true;
    state = r.state;
    mirror = JSON.parse(JSON.stringify(state));
    events.push(...r.events);
    absorb(r.events, state, ctx);
  };

  let steps = 0;
  while (state.waiting.kind !== 'complete') {
    const ctx = `${variant}/${betLimit} seed ${seed} step ${steps}`;
    check(++steps < 500, `${ctx}: hand did not terminate`);
    invariants(state, initialTotal, ctx);
    checkViews(state, revealed, ctx);
    if (state.runout && state.faceUp && rnd(20) === 0) {
      const eq = runoutEquity(state, seededRandomInt(seed), { samples: 100, exactLimit: 100 })!;
      const sum = eq.reduce((a, e) => a + e.equity, 0);
      check(Math.abs(sum - 1) < 1e-9, `${ctx}: equity sums to ${sum}`);
    } else if (!state.faceUp) check(runoutEquity(state, seededRandomInt(1)) === null, `${ctx}: equity with hands face down`);
    const w = state.waiting;
    if (w.kind === 'action') {
      for (const p of state.seats) {
        if (p.seat !== w.seat) check(legalActionsFor(state, p.seat) === null, `${ctx}: legal for non-actor`);
        check(choiceFor(state, p.seat) === null, `${ctx}: choice while betting`);
      }
      const legal = legalActionsFor(state, w.seat);
      check(legal !== null, `${ctx}: no legal actions for actor`);
      check(legal.canCheck || legal.callAmount > 0, `${ctx}: neither check nor call possible`);
      const p = state.seats.find((q) => q.seat === w.seat)!;
      if (legal.canRaise) {
        check(legal.minRaiseTo <= legal.maxRaiseTo && legal.minRaiseTo > state.currentBet, `${ctx}: bad raise range`);
        check(legal.maxIsAllIn === (legal.maxRaiseTo === p.bet + p.stack), `${ctx}: maxIsAllIn`);
        if (betLimit === 'noLimit') check(legal.maxIsAllIn, `${ctx}: no-limit max is not all-in`);
        else {
          const pot = chipsInMiddle(state) + (state.currentBet - p.bet);
          check(legal.maxRaiseTo <= Math.max(legal.minRaiseTo, state.currentBet + pot), `${ctx}: pot-limit max too big`);
          if (!legal.maxIsAllIn) stats.potLimitCap = true;
        }
      }
      check(advance(state).ok === false, `${ctx}: advance accepted while waiting for action`);
      check(forceChoices(state, rnd).ok === false, `${ctx}: forceChoices while betting`);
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
    } else if (w.kind === 'choice') {
      check(state.stage === 'choice', `${ctx}: stage during choice`);
      check(advance(state).ok === false && applyAction(state, w.seats[0]!, { type: 'fold' }).ok === false, `${ctx}: other input during choice`);
      for (const p of state.seats) {
        const c = choiceFor(state, p.seat);
        check((c !== null) === w.seats.includes(p.seat), `${ctx}: choiceFor seat ${p.seat}`);
        if (c) {
          check(c.kind === w.choice, `${ctx}: choice kind`);
          const d = defaultChoice(state, p.seat, seededRandomInt(seed));
          check(d !== null && applyChoice(state, p.seat, d, seededRandomInt(1)).ok, `${ctx}: default choice rejected`);
        } else check(defaultChoice(state, p.seat, rnd) === null, `${ctx}: default for undecided-free seat`);
      }
      const before = JSON.stringify(state);
      for (const { seat, choice } of illegalChoices(state, w.seats[0]!)) {
        check(!applyChoice(state, seat, choice, rnd).ok, `${ctx}: illegal choice accepted ${seat} ${JSON.stringify(choice)}`);
      }
      check(JSON.stringify(state) === before, `${ctx}: illegal choice changed state`);
      if (w.choice === 'discard') stats.discard = true;
      if (w.choice === 'expose') stats.expose = true;
      const k = seed + steps;
      if (rnd(5) === 0) step((s) => forceChoices(s, seededRandomInt(k)), `${ctx} force`);
      else {
        const seat = pick(rnd, w.seats);
        const ch = randomChoice(rnd, state, seat);
        step((s) => applyChoice(s, seat, ch, seededRandomInt(k)), `${ctx} ${seat} ${JSON.stringify(ch)}`);
        const r = applyChoice(state, seat, ch, rnd);
        check(!r.ok, `${ctx}: a seat decided twice`);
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
  const ctx = `${variant}/${betLimit} seed ${seed} final`;
  invariants(state, initialTotal, ctx);
  checkViews(state, revealed, ctx);
  const potTotal = state.pots.reduce((a, p) => a + p.amount, 0);
  const resultTotal = state.results!.reduce((a, r) => a + r.amount, 0);
  check(potTotal === resultTotal, `${ctx}: results ${resultTotal} != pots ${potTotal}`);
  for (const r of state.results!) {
    check(r.winners.reduce((a, w) => a + w.amount, 0) === r.amount, `${ctx}: winners sum`);
    if (r.handDesc !== null) check(r.winningCards.length === 5 && new Set(r.winningCards).size === 5, `${ctx}: winning cards`);
  }
  for (const p of state.seats) {
    const won = state.results!.flatMap((r) => r.winners).filter((w) => w.seat === p.seat).reduce((a, w) => a + w.amount, 0);
    check(won === p.won, `${ctx}: won mismatch`);
    check(p.stack === p.startStack - p.committed + p.won + p.bounty, `${ctx}: stack accounting seat ${p.seat}`);
  }
  check(events.filter((e) => e.t === 'handEnd').length === 1, `${ctx}: handEnd count`);
  if (rules.boards === 2 || !rules.runItTwice) check(!state.runTwice && !events.some((e) => e.t === 'ritAsk'), `${ctx}: ran twice`);
  stats.runout = state.runout;
  stats.faceUp = state.faceUp;
  stats.twice = state.runTwice;
  stats.showdown = state.results!.some((r) => r.handDesc !== null);
  stats.bounty = events.some((e) => e.t === 'bounty');
  stats.redraw = events.some((e) => e.t === 'redraw');
  stats.redExtras = Math.max(0, state.boards[0]!.length - 5);
  // Post-hand extras.
  if (rnd(3) === 0) {
    const p = pick(rnd, state.seats);
    const which = rnd(2) === 0 ? ('all' as const) : rnd(p.cards.length + 1);
    const r = showCards(state, p.seat, which);
    if (r.ok) {
      state = r.state;
      absorb(r.events, state, ctx);
    }
  }
  if (rnd(3) === 0) {
    const r = rabbitHunt(state);
    if (r.ok) state = r.state;
  }
  checkViews(state, revealed, `${ctx} after extras`);
  checkCards(state, ctx);
  const rec = buildHandRecord(JSON.parse(JSON.stringify(state)), { names: {}, startedAt: 0, endedAt: 1, level: 1 });
  const publicCards = new Set<Card>([...revealed, ...state.boards.flat(), ...(state.rabbit ?? [])]);
  for (const viewer of [null, ...state.seats.map((p) => p.playerId)]) {
    const seen = JSON.stringify(viewHandRecord(rec, viewer)) + JSON.stringify(summarizeHand(rec, viewer));
    const me = state.seats.find((p) => p.playerId === viewer);
    const allowed = new Set<Card>([...publicCards, ...(me ? [...me.cards, ...me.discarded] : [])]);
    for (const c of createDeck(rules.deck)) if (!allowed.has(c)) check(!seen.includes(`"${c}"`), `${ctx}: record leaks ${c} to ${viewer}`);
    if (me) check(viewHandRecord(rec, viewer).players.find((p) => p.playerId === viewer)!.discarded.length === me.discarded.length, `${ctx}: own discards`);
  }
  return { state, events, stats };
}

describe('fuzz: random complete hands of every variant', () => {
  const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};
  const N = Number(env.FUZZ_N ?? 200);
  let bounties = 0;
  for (const variant of VARIANT_IDS) {
    for (const betLimit of ['noLimit', 'potLimit'] as const) {
      it(`${variant}, ${betLimit}: keeps every invariant`, () => {
        const totals: Record<string, number> = {};
        for (let i = 1; i <= N; i++) {
          const { stats } = playRandomHand(i * 7919 + VARIANT_IDS.indexOf(variant) * 104729 + (betLimit === 'potLimit' ? 13 : 0), variant, betLimit);
          for (const [k, v] of Object.entries(stats)) totals[k] = (totals[k] ?? 0) + (v === true ? 1 : typeof v === 'number' && v > 0 ? 1 : 0);
        }
        const rules = variantRules(variant);
        // Make sure the generator exercises the interesting paths.
        expect(totals.runout).toBeGreaterThan(N / 10);
        expect(totals.showdown).toBeGreaterThan(N / 10);
        if (rules.runItTwice) expect(totals.twice).toBeGreaterThan(N / 100);
        else expect(totals.twice ?? 0).toBe(0);
        if (rules.holeCards === 2 && rules.deck === 'full') bounties += totals.bounty ?? 0;
        else expect(totals.bounty ?? 0).toBe(0);
        if (rules.discard) expect(totals.discard).toBeGreaterThan(N / 10);
        if (rules.discard?.after === 'flop') expect(totals.hiddenDiscardRunout).toBeGreaterThan(0);
        if (rules.redraw) expect(totals.redraw).toBeGreaterThan(N / 10);
        if (rules.expose) expect(totals.expose).toBe(N);
        if (rules.redRiver) expect(totals.redExtras).toBeGreaterThan(N / 50);
        if (betLimit === 'potLimit') expect(totals.potLimitCap).toBeGreaterThan(N / 10);
      }, 120_000);
    }
  }
  it('pays the 7-2 bounty somewhere', () => {
    expect(bounties).toBeGreaterThan(0);
  });
});
