import { KEEPALIVE_PING, KEEPALIVE_PONG, PROTOCOL_VERSION } from '@pwf/shared';
import type { ClientMessage, HostCommand, ServerMessage } from '@pwf/shared';
import { useRoom } from '../store/room';
import { roomSocketUrl } from './config';
import { getName, getToken } from './identity';

const PING_MS = 25_000;
/** With no message at all (not even a pong) for this long, the socket is treated as dead. */
const SILENCE_MS = PING_MS + 10_000;
/** After the tab becomes visible again, how long a ping may take to be answered. */
const WAKE_CHECK_MS = 5_000;
const BACKOFF_MS = [300, 800, 1500, 3000, 5000];

/** One live connection to a room, with automatic reconnects. */
class RoomConnection {
  private socket: WebSocket | null = null;
  private attempts = 0;
  private closedByUs = false;
  private pingTimer: number | null = null;
  private retryTimer: number | null = null;
  private wakeTimer: number | null = null;
  /** When the last message arrived on the current socket. */
  private lastHeard = 0;

  constructor(readonly code: string) {}

  connect(): void {
    this.closedByUs = false;
    this.open();
    window.addEventListener('online', this.onOnline);
    document.addEventListener('visibilitychange', this.onVisible);
  }

  close(): void {
    this.closedByUs = true;
    window.removeEventListener('online', this.onOnline);
    document.removeEventListener('visibilitychange', this.onVisible);
    this.clearTimers();
    this.socket?.close(1000);
    this.socket = null;
    useRoom.getState().setStatus('closed');
  }

  send(message: ClientMessage): boolean {
    if (this.socket?.readyState !== WebSocket.OPEN) return false;
    this.socket.send(JSON.stringify(message));
    return true;
  }

  private open(): void {
    this.clearTimers();
    const store = useRoom.getState();
    store.setStatus(this.attempts === 0 && !store.view ? 'connecting' : 'reconnecting');

    const socket = new WebSocket(roomSocketUrl(this.code));
    this.socket = socket;

    socket.onopen = () => {
      if (this.socket !== socket) return;
      const hello: ClientMessage = { type: 'hello', protocol: PROTOCOL_VERSION, token: getToken(), name: getName() };
      socket.send(JSON.stringify(hello));
      this.lastHeard = Date.now();
      this.pingTimer = window.setInterval(() => {
        // A connection that went quiet (sleep, network switch) may never report closing; replace it.
        if (Date.now() - this.lastHeard > SILENCE_MS) this.lost(socket);
        else if (socket.readyState === WebSocket.OPEN) socket.send(KEEPALIVE_PING);
      }, PING_MS);
    };

    socket.onmessage = (event) => {
      if (this.socket !== socket) return;
      this.lastHeard = Date.now();
      if (typeof event.data !== 'string' || event.data === KEEPALIVE_PONG) return;
      let message: ServerMessage;
      try {
        message = JSON.parse(event.data) as ServerMessage;
      } catch {
        return;
      }
      if (message.type === 'welcome') {
        this.attempts = 0;
        useRoom.getState().setStatus('open');
      }
      useRoom.getState().receive(message);
    };

    socket.onclose = () => this.lost(socket);

    socket.onerror = () => {
      // onclose always follows; reconnect logic lives there.
    };
  }

  /** The socket closed or went silent: show it and try again shortly. */
  private lost(socket: WebSocket): void {
    if (this.socket !== socket) return;
    this.socket = null;
    this.clearTimers();
    if (socket.readyState === WebSocket.CONNECTING || socket.readyState === WebSocket.OPEN) socket.close();
    if (this.closedByUs) return;
    if (useRoom.getState().fatalError) {
      useRoom.getState().setStatus('closed');
      return;
    }
    useRoom.getState().setStatus('reconnecting');
    const delay = BACKOFF_MS[Math.min(this.attempts, BACKOFF_MS.length - 1)] ?? 5000;
    this.attempts += 1;
    this.retryTimer = window.setTimeout(() => this.open(), delay);
  }

  private onOnline = (): void => {
    if (!this.socket && !this.closedByUs && !useRoom.getState().fatalError) this.open();
  };

  private onVisible = (): void => {
    if (document.visibilityState !== 'visible') return;
    this.onOnline();
    // Back from the background: make sure the socket still works.
    const socket = this.socket;
    if (socket?.readyState !== WebSocket.OPEN) return;
    const asked = Date.now();
    socket.send(KEEPALIVE_PING);
    if (this.wakeTimer !== null) window.clearTimeout(this.wakeTimer);
    this.wakeTimer = window.setTimeout(() => {
      this.wakeTimer = null;
      if (this.lastHeard < asked) this.lost(socket);
    }, WAKE_CHECK_MS);
  };

  private clearTimers(): void {
    if (this.pingTimer !== null) window.clearInterval(this.pingTimer);
    if (this.retryTimer !== null) window.clearTimeout(this.retryTimer);
    if (this.wakeTimer !== null) window.clearTimeout(this.wakeTimer);
    this.pingTimer = null;
    this.retryTimer = null;
    this.wakeTimer = null;
  }
}

let current: RoomConnection | null = null;

/** Connect to a room, replacing any previous connection. */
export function joinRoom(code: string): void {
  if (current?.code === code) return;
  current?.close();
  useRoom.getState().reset(code);
  current = new RoomConnection(code);
  current.connect();
}

export function leaveRoom(): void {
  current?.close();
  current = null;
  useRoom.getState().reset(null);
}

/** Send a message to the room. Returns false (and tells the player) when offline. */
export function send(message: ClientMessage): boolean {
  const ok = current?.send(message) ?? false;
  if (!ok) useRoom.getState().toast('Not connected. Trying to reconnect…', 'error');
  return ok;
}

/** Send a host-only command. The server ignores these from anyone but the host. */
export function sendHost(command: HostCommand): boolean {
  return send({ type: 'host', ...command });
}
