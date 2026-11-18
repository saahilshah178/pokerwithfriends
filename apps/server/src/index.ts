import { DurableObject } from 'cloudflare:workers';

interface Env {
  ROOM: DurableObjectNamespace<RoomDO>;
}

// Smoke-test shell: replaced by the real room server.
export class RoomDO extends DurableObject<Env> {
  override async fetch(request: Request): Promise<Response> {
    if (request.headers.get('Upgrade') === 'websocket') {
      const pair = new WebSocketPair();
      this.ctx.acceptWebSocket(pair[1]);
      return new Response(null, { status: 101, webSocket: pair[0] });
    }
    const n = ((await this.ctx.storage.get<number>('n')) ?? 0) + 1;
    await this.ctx.storage.put('n', n);
    return Response.json({ ok: true, n });
  }
  override async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    ws.send(`echo:${typeof message === 'string' ? message : 'bin'}`);
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/room/')) {
      const code = url.pathname.split('/')[2] ?? 'x';
      return env.ROOM.get(env.ROOM.idFromName(code)).fetch(request);
    }
    return new Response('pokerwithfriends server ok');
  },
} satisfies ExportedHandler<Env>;
