/** The `RoomApi` implementation: call plumbing, identity, broadcasting and timers. */
import { PROTOCOL_VERSION, type ErrorCode, type GameEvent, type LogEntry, type RoomInfoResponse, type ServerMessage } from '../protocol';
import { handleClientMessage } from './client';
import { CHAT_HISTORY, DEFAULT_PLAYER_NAME, RECENT_LOG, TOKEN_MAX_LENGTH, TOKEN_MIN_LENGTH, WELCOME_LOG } from './constants';
import { pump } from './flow';
import { cleanName, uniqueName } from './format';
import { dropIfGone } from './seats';
import { handLive, newPlayer, randomId, type Ctx, type RoomState } from './state';
import type { Outgoing, RoomApi, RoomDeps, RoomSnapshot } from './types';
import { isObject, type Msg } from './validate';
import { ViewBuilder } from './views';

export class Room implements RoomApi, Ctx {
  now = 0;
  /** Exceptions caught (and rolled back) in this instance. Should stay empty; tests assert on it. */
  readonly internalErrors: unknown[] = [];

  private out: Outgoing[] = [];
  private events: GameEvent[] = [];
  private newLog: LogEntry[] = [];
  private dirty = false;
  private welcome = new Set<string>();

  constructor(
    public s: RoomState,
    readonly deps: RoomDeps,
  ) {}

  // ───────── Ctx ─────────

  touch(): void {
    this.dirty = true;
  }

  event(e: GameEvent): void {
    this.events.push(e);
  }

  log(kind: LogEntry['kind'], text: string, hand: number | null = null): void {
    const entry: LogEntry = { id: this.s.nextLogId++, t: this.now, hand, kind, text };
    this.s.log.push(entry);
    if (this.s.log.length > RECENT_LOG) this.s.log.splice(0, this.s.log.length - RECENT_LOG);
    this.newLog.push(entry);
  }

  send(connId: string, message: ServerMessage): void {
    this.out.push({ connId, message });
  }

  error(connId: string, code: ErrorCode, message: string): void {
    this.send(connId, { type: 'error', code, message, fatal: false });
  }

  resetHistory(): void {
    this.s.log = [];
    this.newLog = [];
    this.deps.store.clear();
  }

  // ───────── Call plumbing ─────────

  /**
   * Runs one call: `fn`, then everything due, then the broadcast. Should
   * anything throw (a bug), the state is rolled back to before the call so
   * the room stays consistent, and the call has no effect.
   */
  run(now: number, fn: () => void): void {
    this.now = typeof now === 'number' && Number.isFinite(now) ? now : this.now;
    const backup = JSON.stringify(this.s);
    const outBefore = this.out.length;
    try {
      fn();
      pump(this);
      this.flush();
    } catch (err) {
      this.internalErrors.push(err);
      this.s = JSON.parse(backup) as RoomState;
      this.out.length = outBefore;
      this.events = [];
      this.newLog = [];
      this.dirty = false;
      this.welcome.clear();
    }
  }

  private flush(): void {
    const s = this.s;
    if (this.newLog.length > 0) this.deps.store.appendLog(this.newLog);
    const changed = this.dirty || this.events.length > 0 || this.newLog.length > 0;
    if (changed || this.welcome.size > 0) {
      const views = new ViewBuilder(s, this.now);
      for (const conn of s.conns) {
        const p = s.players.find((q) => q.id === conn.playerId);
        if (!p) continue;
        if (this.welcome.has(conn.id)) {
          this.send(conn.id, {
            type: 'welcome',
            protocol: PROTOCOL_VERSION,
            view: views.viewFor(p),
            chat: s.chat.slice(-CHAT_HISTORY),
            log: s.log.slice(-WELCOME_LOG),
          });
        } else if (changed) {
          this.send(conn.id, { type: 'state', view: views.viewFor(p), events: this.events, log: this.newLog });
        }
      }
    }
    this.events = [];
    this.newLog = [];
    this.dirty = false;
    this.welcome.clear();
  }

  private hello(connId: string, m: Msg): void {
    const s = this.s;
    if (m.protocol !== PROTOCOL_VERSION) {
      this.out.push({
        connId,
        message: {
          type: 'error',
          code: 'bad_protocol',
          message: `This server speaks protocol ${PROTOCOL_VERSION}; please reload the page.`,
          fatal: true,
        },
        close: true,
      });
      return;
    }
    const token = m.token;
    if (typeof token !== 'string' || token.length < TOKEN_MIN_LENGTH || token.length > TOKEN_MAX_LENGTH) {
      this.error(connId, 'bad_request', 'Invalid token');
      return;
    }
    let p = s.players.find((q) => q.token === token);
    const previous = s.conns.find((cn) => cn.id === connId);
    if (previous) s.conns = s.conns.filter((cn) => cn !== previous);
    const name = cleanName(m.name);
    const otherNames = s.players.filter((q) => !q.removed && q !== p).map((q) => q.name);
    if (!p) {
      p = newPlayer(randomId(this, 'p'), token, uniqueName(name || DEFAULT_PLAYER_NAME, otherNames));
      s.players.push(p);
    } else if (name) {
      p.name = uniqueName(name, otherNames);
    }
    s.conns.push({ id: connId, playerId: p.id });
    if (previous && previous.playerId !== p.id) {
      const old = s.players.find((q) => q.id === previous.playerId);
      if (old) dropIfGone(this, old);
    }
    s.lastActiveAt = this.now;
    this.welcome.add(connId);
    this.touch();
  }

  private disconnect(connIds: string[]): void {
    const s = this.s;
    for (const connId of connIds) {
      const conn = s.conns.find((cn) => cn.id === connId);
      if (!conn) continue;
      s.conns = s.conns.filter((cn) => cn !== conn);
      this.touch();
      const p = s.players.find((q) => q.id === conn.playerId);
      if (p) dropIfGone(this, p);
    }
  }

  // ───────── RoomApi ─────────

  snapshot(): RoomSnapshot {
    return this.s as unknown as RoomSnapshot;
  }

  syncConnections(liveConnIds: string[], now: number): void {
    this.run(now, () => {
      const live = new Set(Array.isArray(liveConnIds) ? liveConnIds : []);
      this.disconnect(this.s.conns.filter((cn) => !live.has(cn.id)).map((cn) => cn.id));
    });
  }

  handleMessage(connId: string, message: unknown, now: number): void {
    this.run(now, () => {
      // Expired deadlines are enforced before the message is looked at.
      pump(this);
      const authed = this.s.conns.find((cn) => cn.id === connId);
      if (!isObject(message) || typeof message.type !== 'string') {
        if (authed) this.error(connId, 'bad_request', 'Malformed message');
        return;
      }
      const m = message as Msg;
      if (m.type === 'hello') return this.hello(connId, m);
      if (!authed) return; // Nothing but hello counts before hello.
      const p = this.s.players.find((q) => q.id === authed.playerId);
      if (!p) return;
      this.s.lastActiveAt = this.now;
      handleClientMessage(this, connId, p, m);
    });
  }

  handleDisconnect(connId: string, now: number): void {
    this.run(now, () => this.disconnect([connId]));
  }

  handleAlarm(now: number): void {
    this.run(now, () => {});
  }

  nextAlarmAt(): number | null {
    const s = this.s;
    const times: number[] = [];
    if (s.nextHandAt !== null) times.push(s.nextHandAt);
    if (handLive(s)) {
      const h = s.hand!;
      for (const t of [h.deadline, h.botAt, h.advanceAt, h.ritDeadline]) if (t !== null) times.push(t);
    }
    return times.length > 0 ? Math.min(...times) : null;
  }

  takeOutgoing(): Outgoing[] {
    const out = this.out;
    this.out = [];
    return out;
  }

  info(): RoomInfoResponse {
    const s = this.s;
    return {
      exists: true,
      phase: s.phase,
      hostName: s.players.find((p) => p.id === s.hostId)?.name ?? '',
      seated: s.players.filter((p) => p.seat !== null && !p.removed).length,
      maxSeats: s.settings.maxSeats,
    };
  }

  lastActiveAt(): number {
    return this.s.lastActiveAt;
  }
}
