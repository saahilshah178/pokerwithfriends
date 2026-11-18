import { KEEPALIVE_PING, KEEPALIVE_PONG, PROTOCOL_VERSION } from '@pwf/shared';
import type { ClientMessage, HostCommand, ServerMessage } from '@pwf/shared';
import { useRoom } from '../store/room';
import { roomSocketUrl } from './config';
import { getName, getToken } from './identity';

const PING_MS = 25_000;
const BACKOFF_MS = [300, 800, 1500, 3000, 5000];

/** One live connection to a room, with automatic reconnects. */
class RoomConnection {
  private socket: WebSocket | null = null;
  private attempts = 0;
  private closedByUs = false;
  private pingTimer: number | null = null;
  private retryTimer: number | null = null;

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
      this.pingTimer = window.setInterval(() => {
        if (socket.readyState === WebSocket.OPEN) socket.send(KEEPALIVE_PING);
      }, PING_MS);
    };

    socket.onmessage = (event) => {
      if (this.socket !== socket || typeof event.data !== 'string' || event.data === KEEPALIVE_PONG) return;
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

    socket.onclose = () => {
      if (this.socket !== socket) return;
      this.socket = null;
      this.clearTimers();
      if (this.closedByUs) return;
      if (useRoom.getState().fatalError) {
        useRoom.getState().setStatus('closed');
        return;
      }
      useRoom.getState().setStatus('reconnecting');
      const delay = BACKOFF_MS[Math.min(this.attempts, BACKOFF_MS.length - 1)] ?? 5000;
      this.attempts += 1;
      this.retryTimer = window.setTimeout(() => this.open(), delay);
    };

    socket.onerror = () => {
      // onclose always follows; reconnect logic lives there.
    };
  }

  private onOnline = (): void => {
    if (!this.socket && !this.closedByUs && !useRoom.getState().fatalError) this.open();
  };

  private onVisible = (): void => {
    if (document.visibilityState === 'visible') this.onOnline();
  };

  private clearTimers(): void {
    if (this.pingTimer !== null) window.clearInterval(this.pingTimer);
    if (this.retryTimer !== null) window.clearTimeout(this.retryTimer);
    this.pingTimer = null;
    this.retryTimer = null;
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
