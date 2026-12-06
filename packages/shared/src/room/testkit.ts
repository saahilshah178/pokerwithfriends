/**
 * In-memory test harness for the room: fake connections, a manual clock,
 * `MemoryRoomStore` and the engine's seeded RNG. Test-only; not exported
 * from the room index.
 */
import type { Card } from '../cards';
import { chipsInMiddle, seededRandomInt, type StoredHandRecord } from '../engine';
import { PROTOCOL_VERSION, type ClientMessage, type RoomSettings, type RoomView, type ServerMessage } from '../protocol';
import { createRoom, restoreRoom } from './index';
import { MemoryRoomStore } from './memoryStore';
import type { Room } from './room';
import { inLiveHand, type RoomState } from './state';
import type { Outgoing, RoomApi, RoomDeps, RoomSnapshot } from './types';

export const HOST_TOKEN = 'host-token-000';

export interface HarnessOptions {
  seed?: number;
  settings?: Partial<RoomSettings>;
  now?: number;
  /** After every call, JSON round-trip the snapshot into a fresh room (and syncConnections). */
  roundTrip?: boolean;
  /** Check ledger/chip invariants and scan for hidden-card leaks after every call. */
  check?: boolean;
  hostName?: string;
}

export class Harness {
  now: number;
  readonly store = new MemoryRoomStore();
  readonly deps: RoomDeps;
  room: RoomApi;
  /** Every message received, per connection. */
  readonly inbox = new Map<string, ServerMessage[]>();
  readonly closed = new Set<string>();
  /** Open sockets (as the transport sees them), with their token. */
  readonly live = new Map<string, string>();
  readonly roundTrip: boolean;
  readonly check: boolean;
  calls = 0;

  constructor(opts: HarnessOptions = {}) {
    this.now = opts.now ?? 1_000_000;
    this.deps = { randomInt: seededRandomInt(opts.seed ?? 1), store: this.store };
    this.roundTrip = opts.roundTrip ?? false;
    this.check = opts.check ?? true;
    this.room = createRoom(
      { code: 'TEST42', hostToken: HOST_TOKEN, hostName: opts.hostName ?? 'Host', settings: opts.settings ?? {}, now: this.now },
      this.deps,
    );
    this.after();
  }

  get state(): RoomState {
    return this.room.snapshot() as unknown as RoomState;
  }

  get internalErrors(): unknown[] {
    return (this.room as Room).internalErrors;
  }

  /** Open a socket and say hello. */
  connect(connId: string, token: string, name = '', protocol = PROTOCOL_VERSION): void {
    this.live.set(connId, token);
    this.room.handleMessage(connId, { type: 'hello', protocol, token, name }, this.now);
    this.after();
  }

  /** Open a socket without saying anything. */
  open(connId: string): void {
    this.live.set(connId, '');
  }

  send(connId: string, message: ClientMessage | unknown): void {
    this.room.handleMessage(connId, message, this.now);
    this.after();
  }

  host(command: Record<string, unknown>, connId = 'h'): void {
    this.send(connId, { type: 'host', ...command });
  }

  drop(connId: string): void {
    this.live.delete(connId);
    this.room.handleDisconnect(connId, this.now);
    this.after();
  }

  alarm(): void {
    this.room.handleAlarm(this.now);
    this.after();
  }

  /** Move the clock forward by `ms`, firing every alarm that falls due on the way. */
  tick(ms: number): void {
    const target = this.now + ms;
    for (let guard = 0; guard < 100_000; guard++) {
      const next = this.room.nextAlarmAt();
      if (next === null || next > target) break;
      this.now = Math.max(this.now, next);
      this.alarm();
    }
    this.now = target;
  }

  /** Fire alarms (jumping the clock) until `pred` holds. Throws when nothing is pending. */
  until(pred: () => boolean, maxSteps = 10_000): void {
    for (let i = 0; i < maxSteps; i++) {
      if (pred()) return;
      const next = this.room.nextAlarmAt();
      if (next === null) throw new Error('until: no pending alarm and condition not met');
      this.now = Math.max(this.now, next);
      this.alarm();
    }
    throw new Error('until: too many steps');
  }

  messages(connId: string): ServerMessage[] {
    return this.inbox.get(connId) ?? [];
  }

  last<T extends ServerMessage['type']>(connId: string, type: T): Extract<ServerMessage, { type: T }> | undefined {
    const list = this.messages(connId);
    for (let i = list.length - 1; i >= 0; i--) if (list[i]!.type === type) return list[i] as Extract<ServerMessage, { type: T }>;
    return undefined;
  }

  /** Latest view this connection received. */
  view(connId: string): RoomView {
    const list = this.messages(connId);
    for (let i = list.length - 1; i >= 0; i--) {
      const m = list[i]!;
      if (m.type === 'welcome' || m.type === 'state') return m.view;
    }
    throw new Error(`no view for ${connId}`);
  }

  errors(connId: string): Extract<ServerMessage, { type: 'error' }>[] {
    return this.messages(connId).filter((m): m is Extract<ServerMessage, { type: 'error' }> => m.type === 'error');
  }

  clearInbox(): void {
    this.inbox.clear();
  }

  playerId(connId: string): string {
    return this.view(connId).you.playerId;
  }

  /** Act for whoever is on turn using their own view. */
  actFor(connId: string, action: 'fold' | 'check' | 'call' | 'raise', amount?: number): void {
    const v = this.view(connId);
    const hand = v.hand!;
    this.send(connId, { type: 'act', hand: hand.n, seq: hand.seq, action, ...(amount !== undefined ? { amount } : {}) });
  }

  private after(): void {
    this.calls++;
    const out = this.room.takeOutgoing();
    for (const o of out) {
      if (!this.inbox.has(o.connId)) this.inbox.set(o.connId, []);
      this.inbox.get(o.connId)!.push(o.message);
      if (o.close) {
        this.closed.add(o.connId);
        this.live.delete(o.connId);
      }
    }
    if (this.check) {
      checkInvariants(this.state);
      scanForLeaks(this.state, out);
    }
    if (this.internalErrors.length > 0) throw this.internalErrors[0];
    if (this.roundTrip) {
      const snap = JSON.parse(JSON.stringify(this.room.snapshot())) as RoomSnapshot;
      this.room = restoreRoom(snap, this.deps);
      this.room.syncConnections([...this.live.keys()], this.now);
      const extra = this.room.takeOutgoing();
      if (extra.length > 0) throw new Error('syncConnections after a faithful restore should change nothing');
    }
  }
}

/** Ledger and chip conservation. Throws on violation. */
export function checkInvariants(s: RoomState): void {
  let net = 0;
  let stacks = 0;
  let funded = 0;
  for (const p of s.players) {
    if (!Number.isSafeInteger(p.stack) || p.stack < 0) throw new Error(`bad stack ${p.stack} for ${p.name}`);
    if (!p.boughtIn) {
      if (p.stack !== 0) throw new Error(`${p.name} holds chips without a ledger row`);
      continue;
    }
    net += p.stack + p.cashOut - p.buyIn;
    stacks += p.stack;
    funded += p.buyIn - p.cashOut;
  }
  if (net !== 0) throw new Error(`ledger nets sum to ${net}`);
  if (stacks !== funded) throw new Error('chips not conserved');
  const h = s.hand;
  if (h && h.state.waiting.kind !== 'complete') {
    const st = h.state;
    const inHand = st.seats.reduce((a, p) => a + p.stack, 0) + chipsInMiddle(st);
    const start = st.seats.reduce((a, p) => a + p.startStack, 0);
    if (inHand !== start) throw new Error(`hand chips ${inHand} != start ${start}`);
    for (const hs of st.seats) {
      const p = s.players.find((q) => q.id === hs.playerId);
      if (!p || p.stack !== hs.startStack) throw new Error('player stack must equal hand start stack while dealt in');
    }
  }
  const seats = new Set<number>();
  for (const p of s.players) {
    if (p.seat === null || p.removed) continue;
    if (seats.has(p.seat)) throw new Error(`two players in seat ${p.seat}`);
    if (p.seat >= s.settings.maxSeats) throw new Error('seat out of range');
    seats.add(p.seat);
  }
  if (s.players.filter((p) => p.id === s.hostId && !p.isBot).length !== 1) throw new Error('exactly one human host expected');
}

/**
 * Cards of the current hand that `playerId` must not see: any card of the
 * deck that is not on a board, rabbit-hunted, face up, or one of the
 * viewer's own hole cards. Discarded and traded-in cards stay hidden from
 * everyone, their owner included: no view ever repeats them.
 */
export function hiddenCardsFor(s: RoomState, playerId: string | null): Set<Card> {
  const hidden = new Set<Card>();
  const h = s.hand;
  if (!h) return hidden;
  const st = h.state;
  const visible = new Set<Card>(st.boards.flat());
  for (const c of st.rabbit ?? []) visible.add(c);
  for (const p of st.seats) {
    p.cards.forEach((c, k) => {
      if (p.playerId === playerId || p.shown[k]) visible.add(c);
    });
  }
  for (const c of st.deck) if (!visible.has(c)) hidden.add(c);
  return hidden;
}

function cardsInJson(json: string): Card[] {
  const out: Card[] = [];
  const re = /"([2-9TJQKA][cdhs])"/g;
  for (let m = re.exec(json); m; m = re.exec(json)) out.push(m[1] as Card);
  return out;
}

/**
 * Throws if any outgoing message carries a card its recipient may not see,
 * or a whisper (one still in the chat history) to someone who is neither
 * its sender nor its recipient.
 */
export function scanForLeaks(s: RoomState, out: Outgoing[]): void {
  const tableTexts = new Set(s.chat.filter((m) => !m.to).map((m) => m.text));
  // Short texts could match by accident; a text also used in table chat is public anyway.
  const whispers = s.chat.filter((m) => m.to && m.text.length >= 6 && !tableTexts.has(m.text));
  for (const o of out) {
    const conn = s.conns.find((c) => c.id === o.connId);
    const viewer = conn?.playerId ?? null;
    const m = o.message;
    const json = JSON.stringify(m);
    const chats = m.type === 'chat' ? [m.message] : m.type === 'welcome' ? m.chat : [];
    for (const cm of chats) {
      if (cm.to && cm.playerId !== viewer && cm.to.playerId !== viewer) throw new Error(`whisper ${cm.id} sent to ${o.connId}`);
    }
    for (const w of whispers) {
      if (w.playerId !== viewer && w.to!.playerId !== viewer && json.includes(JSON.stringify(w.text).slice(1, -1))) {
        throw new Error(`whisper text "${w.text}" leaked to ${o.connId} in ${m.type}`);
      }
    }
    if (m.type === 'hand' || m.type === 'hands') continue; // checked against stored records by the tests
    if (json.includes('"token"')) throw new Error('a token was sent');
    const hidden = hiddenCardsFor(s, viewer);
    for (const c of cardsInJson(json)) {
      if (hidden.has(c)) throw new Error(`card ${c} leaked to ${o.connId} in ${m.type}`);
    }
  }
}

/**
 * Cards of a stored hand a viewer must not see: other players' face-down
 * hole cards and their discards, unless the viewer saw the card anyway (on a
 * board, shown, or among their own hole cards and discards: a traded-in
 * card can be dealt again).
 */
export function hiddenInRecord(rec: StoredHandRecord, viewer: string): Set<Card> {
  const hidden = new Set<Card>();
  const seen = new Set<Card>([...rec.boards.flat(), ...(rec.rabbit ?? [])]);
  for (const p of rec.players) {
    const mine = p.playerId === viewer;
    p.hole.forEach((c, k) => (mine || p.shown[k] ? seen : hidden).add(c));
    for (const c of p.discardedHole ?? []) (mine ? seen : hidden).add(c);
  }
  for (const c of seen) hidden.delete(c);
  return hidden;
}

export function leakedInRecordMessage(json: string, hidden: Set<Card>): Card[] {
  return cardsInJson(json).filter((c) => hidden.has(c));
}

/** Host on 'h' plus `others` humans on 'p1', 'p2', … (tokens `token-pN-xyz`), all seated in order. */
export function setupTable(opts: HarnessOptions & { others?: number; start?: boolean; sit?: boolean } = {}): Harness {
  const h = new Harness(opts);
  h.connect('h', HOST_TOKEN, 'Host');
  const others = opts.others ?? 1;
  for (let i = 1; i <= others; i++) h.connect(`p${i}`, `token-p${i}-xyz`, `P${i}`);
  if (opts.sit !== false) {
    h.send('h', { type: 'sit', seat: 0 });
    for (let i = 1; i <= others; i++) h.send(`p${i}`, { type: 'sit', seat: i });
  }
  if (opts.start) h.host({ cmd: 'start' });
  return h;
}

/** Connection ids of setupTable's humans. */
export function connsOf(others: number): string[] {
  return ['h', ...Array.from({ length: others }, (_, i) => `p${i + 1}`)];
}

/** The connection whose player must act, or null. */
export function actorConn(h: Harness, conns: string[]): string | null {
  for (const c of conns) if (h.view(c).you.legal) return c;
  return null;
}

/** Fire alarms until a hand is live and waiting for a human action (or `maxSteps`). */
export function untilActor(h: Harness, conns: string[]): string {
  let actor: string | null = null;
  h.until(() => (actor = actorConn(h, conns)) !== null);
  return actor!;
}

/** The connections that have a choice to make right now. */
export function chooserConns(h: Harness, conns: string[]): string[] {
  return conns.filter((c) => h.live.has(c) && h.view(c).you.mustChoose !== null);
}

/**
 * A valid `choose` message for what `conn` has to decide: random cards (or a
 * random yes/no) with `rnd`, else the first cards and "keep".
 */
export function chooseMessage(h: Harness, conn: string, rnd?: (n: number) => number): ClientMessage {
  const v = h.view(conn);
  const ask = v.you.mustChoose!;
  const n = v.hand!.n;
  if (ask.kind === 'redraw') return { type: 'choose', hand: n, redraw: rnd ? rnd(2) === 0 : false };
  const held = v.hand!.seats.find((x) => x.seat === v.you.seat)!.cards!.length;
  const idx = Array.from({ length: held }, (_, k) => k);
  if (rnd) {
    for (let i = idx.length - 1; i > 0; i--) {
      const j = rnd(i + 1);
      [idx[i], idx[j]] = [idx[j]!, idx[i]!];
    }
  }
  return { type: 'choose', hand: n, cards: idx.slice(0, ask.count).sort((a, b) => a - b) };
}

/**
 * Play on until `pred` holds: whoever must act checks or calls, whoever must
 * choose answers (randomly with `rnd`), and otherwise the clock jumps to the
 * next alarm.
 */
export function playUntil(h: Harness, conns: string[], pred: () => boolean, rnd?: (n: number) => number, max = 20_000): void {
  for (let i = 0; i < max; i++) {
    if (pred()) return;
    const choosers = chooserConns(h, conns);
    if (choosers.length > 0) {
      h.send(choosers[0]!, chooseMessage(h, choosers[0]!, rnd));
      continue;
    }
    const c = actorConn(h, conns);
    if (c) {
      h.actFor(c, h.view(c).you.legal!.canCheck ? 'check' : 'call');
      continue;
    }
    const next = h.room.nextAlarmAt();
    if (next === null) throw new Error('playUntil: nothing pending');
    h.now = Math.max(h.now, next);
    h.alarm();
  }
  throw new Error('playUntil: gave up');
}

/** Seated players with no chips the host could restock right now. */
export function restockable(h: Harness): string[] {
  const s = h.state;
  if (s.settings.rebuy !== 'host' || s.phase === 'ended') return [];
  return s.players
    .filter((p) => !p.removed && p.seat !== null && p.stack === 0 && p.pendingStack === null && !inLiveHand(s, p.id))
    .map((p) => p.id);
}

/** The host (on `hostConn`) restocks everyone who is busted, so the game goes on. */
export function restockBusted(h: Harness, hostConn = 'h'): void {
  for (const id of restockable(h)) h.host({ cmd: 'restock', playerId: id }, hostConn);
}
