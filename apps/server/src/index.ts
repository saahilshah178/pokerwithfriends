import { DurableObject } from 'cloudflare:workers';
import {
  KEEPALIVE_PING,
  KEEPALIVE_PONG,
  MAX_NAME_LENGTH,
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
} from '@pwf/shared';
import type { CreateRoomResponse, LogEntry, RoomInfoResponse, ServerMessage } from '@pwf/shared';
import { createRoom, restoreRoom } from '@pwf/shared/room';
import type { RoomApi, RoomInit, RoomSnapshot, RoomStore } from '@pwf/shared/room';

interface Env {
  ROOM: DurableObjectNamespace<RoomDO>;
}

/** Rooms nobody has touched for this long are deleted. */
const ROOM_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_MESSAGE_BYTES = 16 * 1024;

/** Uniform integer in [0, maxExclusive) from the platform's CSPRNG. */
function secureRandomInt(maxExclusive: number): number {
  if (maxExclusive <= 1) return 0;
  const limit = Math.floor(0x1_0000_0000 / maxExclusive) * maxExclusive;
  const buf = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(buf);
    const value = buf[0]!;
    if (value < limit) return value % maxExclusive;
  }
}

/** Hand history and the full game log, kept in the object's SQLite database. */
class SqlRoomStore implements RoomStore {
  constructor(private readonly sql: SqlStorage) {}

  putHand(n: number, json: string): void {
    this.sql.exec('INSERT OR REPLACE INTO hands (n, data) VALUES (?, ?)', n, json);
  }

  getHand(n: number): string | null {
    const row = this.sql.exec<{ data: string }>('SELECT data FROM hands WHERE n = ?', n).toArray()[0];
    return row?.data ?? null;
  }

  listHands(before: number | null, limit: number): string[] {
    const rows =
      before === null
        ? this.sql.exec<{ data: string }>('SELECT data FROM hands ORDER BY n DESC LIMIT ?', limit)
        : this.sql.exec<{ data: string }>('SELECT data FROM hands WHERE n < ? ORDER BY n DESC LIMIT ?', before, limit);
    return rows.toArray().map((row) => row.data);
  }

  appendLog(entries: LogEntry[]): void {
    for (const entry of entries) {
      this.sql.exec('INSERT OR REPLACE INTO log (id, data) VALUES (?, ?)', entry.id, JSON.stringify(entry));
    }
  }

  readLog(): LogEntry[] {
    return this.sql
      .exec<{ data: string }>('SELECT data FROM log ORDER BY id ASC')
      .toArray()
      .map((row) => JSON.parse(row.data) as LogEntry);
  }

  clear(): void {
    this.sql.exec('DELETE FROM hands');
    this.sql.exec('DELETE FROM log');
  }
}

/**
 * One poker room. All game logic lives in the shared `RoomApi` state machine;
 * this class only connects it to WebSockets, storage and alarms. Sockets use
 * the hibernation API, so an idle room costs nothing and is rebuilt from its
 * snapshot when the next message or alarm arrives.
 */
export class RoomDO extends DurableObject<Env> {
  private room: RoomApi | null = null;
  private loaded = false;
  private readonly sql: SqlStorage;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(KEEPALIVE_PING, KEEPALIVE_PONG));
  }

  // ───────── RPC from the Worker ─────────

  /** Returns false when a room with this code already exists. */
  async init(init: RoomInit): Promise<boolean> {
    if (this.load()) return false;
    this.sql.exec('CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS hands (n INTEGER PRIMARY KEY, data TEXT NOT NULL)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS log (id INTEGER PRIMARY KEY, data TEXT NOT NULL)');
    this.room = createRoom(init, this.deps());
    await this.flush();
    return true;
  }

  async info(): Promise<RoomInfoResponse> {
    return this.load()?.info() ?? { exists: false };
  }

  // ───────── WebSockets ─────────

  override async fetch(request: Request): Promise<Response> {
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('Expected a WebSocket upgrade', { status: 426 });
    }
    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];

    if (!this.load()) {
      // Browsers cannot read a failed upgrade's status, so accept and explain over the socket.
      server.accept();
      const message: ServerMessage = {
        type: 'error',
        code: 'room_not_found',
        message: 'This room does not exist.',
        fatal: true,
      };
      server.send(JSON.stringify(message));
      server.close(4004, 'room_not_found');
      return new Response(null, { status: 101, webSocket: client });
    }

    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ connId: crypto.randomUUID() });
    return new Response(null, { status: 101, webSocket: client });
  }

  override async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    const room = this.load();
    const connId = this.connIdOf(ws);
    if (!room || !connId) {
      ws.close(4004, 'room_not_found');
      return;
    }
    if (typeof raw !== 'string' || raw.length > MAX_MESSAGE_BYTES) return;
    let message: unknown;
    try {
      message = JSON.parse(raw);
    } catch {
      return;
    }
    room.handleMessage(connId, message, Date.now());
    await this.flush();
  }

  override async webSocketClose(ws: WebSocket): Promise<void> {
    await this.socketGone(ws);
  }

  override async webSocketError(ws: WebSocket): Promise<void> {
    await this.socketGone(ws);
  }

  private async socketGone(ws: WebSocket): Promise<void> {
    const room = this.load();
    const connId = this.connIdOf(ws);
    if (!room || !connId) return;
    room.handleDisconnect(connId, Date.now());
    await this.flush();
  }

  // ───────── Timers ─────────

  override async alarm(): Promise<void> {
    const room = this.load();
    if (!room) return;
    const now = Date.now();
    if (this.ctx.getWebSockets().length === 0 && now - room.lastActiveAt() > ROOM_TTL_MS) {
      await this.ctx.storage.deleteAlarm();
      await this.ctx.storage.deleteAll();
      this.room = null;
      return;
    }
    room.handleAlarm(now);
    await this.flush();
  }

  // ───────── Plumbing ─────────

  private deps() {
    return { randomInt: secureRandomInt, store: new SqlRoomStore(this.sql) };
  }

  /** The room, restored from storage on first use after a wake-up. null if it was never created. */
  private load(): RoomApi | null {
    if (this.loaded) return this.room;
    this.loaded = true;
    const hasTable =
      this.sql.exec("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'meta'").toArray().length > 0;
    if (!hasTable) return null;
    const row = this.sql.exec<{ v: string }>("SELECT v FROM meta WHERE k = 'room'").toArray()[0];
    if (!row) return null;
    this.room = restoreRoom(JSON.parse(row.v) as RoomSnapshot, this.deps());
    const live = this.ctx
      .getWebSockets()
      .map((ws) => this.connIdOf(ws))
      .filter((id): id is string => id !== null);
    this.room.syncConnections(live, Date.now());
    return this.room;
  }

  private connIdOf(ws: WebSocket): string | null {
    const attachment = ws.deserializeAttachment() as { connId?: string } | null;
    return attachment?.connId ?? null;
  }

  /** Send queued messages, persist the snapshot and schedule the next wake-up. */
  private async flush(): Promise<void> {
    const room = this.room;
    if (!room) return;

    const outgoing = room.takeOutgoing();
    if (outgoing.length > 0) {
      const sockets = new Map<string, WebSocket>();
      for (const ws of this.ctx.getWebSockets()) {
        const id = this.connIdOf(ws);
        if (id) sockets.set(id, ws);
      }
      for (const out of outgoing) {
        const ws = sockets.get(out.connId);
        if (!ws) continue;
        try {
          ws.send(JSON.stringify(out.message));
          if (out.close) ws.close(4000, 'closed by server');
        } catch {
          // The socket died between events; its close handler will tidy up.
        }
      }
    }

    this.sql.exec("INSERT OR REPLACE INTO meta (k, v) VALUES ('room', ?)", JSON.stringify(room.snapshot()));
    await this.ctx.storage.setAlarm(room.nextAlarmAt() ?? room.lastActiveAt() + ROOM_TTL_MS);
  }
}

// ───────────────────────────── HTTP entry point ─────────────────────────────

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'content-type',
  'Access-Control-Max-Age': '86400',
};

function json(data: unknown, status = 200): Response {
  return Response.json(data, { status, headers: CORS_HEADERS });
}

function randomRoomCode(): string {
  let code = '';
  for (let i = 0; i < ROOM_CODE_LENGTH; i++) {
    code += ROOM_CODE_ALPHABET[secureRandomInt(ROOM_CODE_ALPHABET.length)];
  }
  return code;
}

function roomStub(env: Env, code: string): DurableObjectStub<RoomDO> {
  return env.ROOM.get(env.ROOM.idFromName(code));
}

async function handleCreate(request: Request, env: Env): Promise<Response> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'Invalid JSON' }, 400);
  }
  const { token, name, settings } = (body ?? {}) as { token?: unknown; name?: unknown; settings?: unknown };
  if (typeof token !== 'string' || token.length < 8 || token.length > 100) {
    return json({ error: 'Invalid token' }, 400);
  }
  const hostName = typeof name === 'string' ? name.replace(/\s+/g, ' ').trim().slice(0, MAX_NAME_LENGTH) : '';
  if (!hostName) return json({ error: 'A name is required' }, 400);

  for (let attempt = 0; attempt < 6; attempt++) {
    const code = randomRoomCode();
    const created = await roomStub(env, code).init({ code, hostToken: token, hostName, settings, now: Date.now() });
    if (created) return json({ code } satisfies CreateRoomResponse);
  }
  return json({ error: 'Could not allocate a room code' }, 503);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS_HEADERS });

    if (path === '/api/rooms' && request.method === 'POST') return handleCreate(request, env);

    const match = path.match(/^\/api\/rooms\/([A-Za-z0-9]{4,12})(\/ws)?$/);
    if (match && request.method === 'GET') {
      const code = match[1]!.toUpperCase();
      if (match[2]) return roomStub(env, code).fetch(request);
      return json(await roomStub(env, code).info());
    }

    if (path === '/') return new Response('Poker with Friends room server', { headers: CORS_HEADERS });
    return json({ error: 'Not found' }, 404);
  },
} satisfies ExportedHandler<Env>;
