import type {
  ChatMessage,
  ErrorCode,
  GameEvent,
  HandRecord,
  HandSummary,
  LogEntry,
  PlayerView,
  RoomView,
  ServerMessage,
} from '@pwf/shared';
import { create } from 'zustand';

export type ConnectionStatus = 'idle' | 'connecting' | 'open' | 'reconnecting' | 'closed';

export interface Toast {
  id: number;
  kind: 'info' | 'error' | 'success';
  text: string;
}

const MAX_CHAT = 300;
const MAX_LOG = 600;

interface RoomStore {
  code: string | null;
  status: ConnectionStatus;
  /** Set when the server refuses the connection for good (room not found, …). */
  fatalError: { code: ErrorCode; message: string } | null;
  /** Latest snapshot from the server. null until the first one arrives. */
  view: RoomView | null;
  /** Server clock minus this device's clock, in ms. */
  clockOffset: number;
  chat: ChatMessage[];
  /** Chat messages received while the chat tab was not being looked at. */
  unreadChat: number;
  log: LogEntry[];
  /** Hand summaries, newest first, as loaded so far. */
  hands: HandSummary[];
  handsMore: boolean;
  handRecords: Record<number, HandRecord>;
  /** Complete log, once requested with `getLog`. */
  fullLog: LogEntry[] | null;
  toasts: Toast[];

  reset: (code: string | null) => void;
  setStatus: (status: ConnectionStatus) => void;
  receive: (message: ServerMessage) => void;
  markChatRead: () => void;
  toast: (text: string, kind?: Toast['kind']) => void;
  dismissToast: (id: number) => void;
}

let toastId = 1;

const eventListeners = new Set<(event: GameEvent) => void>();

/**
 * Subscribe to transient game events (cards dealt, bets, wins, emotes …) for
 * sounds and animations. Listeners run after the store already holds the view
 * the events led to. Returns an unsubscribe function.
 */
export function onGameEvent(listener: (event: GameEvent) => void): () => void {
  eventListeners.add(listener);
  return () => eventListeners.delete(listener);
}

/** Feed events to listeners by hand. The dev fixture pages use this to trigger animations. */
export function emitGameEvents(events: GameEvent[]): void {
  for (const event of events) {
    for (const listener of eventListeners) listener(event);
  }
}

function mergeLog(existing: LogEntry[], incoming: LogEntry[]): LogEntry[] {
  if (incoming.length === 0) return existing;
  const lastId = existing[existing.length - 1]?.id ?? -1;
  const fresh = incoming.filter((entry) => entry.id > lastId);
  if (fresh.length === 0) return existing;
  return [...existing, ...fresh].slice(-MAX_LOG);
}

export const useRoom = create<RoomStore>((set, get) => ({
  code: null,
  status: 'idle',
  fatalError: null,
  view: null,
  clockOffset: 0,
  chat: [],
  unreadChat: 0,
  log: [],
  hands: [],
  handsMore: true,
  handRecords: {},
  fullLog: null,
  toasts: [],

  reset: (code) =>
    set({
      code,
      status: 'idle',
      fatalError: null,
      view: null,
      chat: [],
      unreadChat: 0,
      log: [],
      hands: [],
      handsMore: true,
      handRecords: {},
      fullLog: null,
    }),

  setStatus: (status) => set({ status }),

  receive: (message) => {
    switch (message.type) {
      case 'welcome':
        set({
          view: message.view,
          clockOffset: message.view.serverNow - Date.now(),
          chat: message.chat.slice(-MAX_CHAT),
          log: message.log.slice(-MAX_LOG),
          fatalError: null,
          // History may have moved on while we were away; reload on demand.
          hands: [],
          handsMore: true,
          handRecords: {},
        });
        break;
      case 'state': {
        const previous = get().view;
        const newGame = previous !== null && previous.handCount > message.view.handCount;
        set({
          view: message.view,
          clockOffset: message.view.serverNow - Date.now(),
          // A new game wipes the server's log and history, so drop ours too.
          log: newGame ? message.log.slice(-MAX_LOG) : mergeLog(get().log, message.log),
          ...(newGame ? { hands: [], handsMore: true, handRecords: {}, fullLog: null } : {}),
        });
        for (const event of message.events) {
          if (event.t === 'notice') get().toast(event.text, 'info');
        }
        emitGameEvents(message.events);
        break;
      }
      case 'chat':
        set((s) => ({ chat: [...s.chat, message.message].slice(-MAX_CHAT), unreadChat: s.unreadChat + 1 }));
        break;
      case 'hands':
        set((s) => {
          const known = new Set(s.hands.map((h) => h.n));
          const merged = [...s.hands, ...message.hands.filter((h) => !known.has(h.n))].sort((a, b) => b.n - a.n);
          return { hands: merged, handsMore: message.more };
        });
        break;
      case 'hand':
        set((s) => ({ handRecords: { ...s.handRecords, [message.record.n]: message.record } }));
        break;
      case 'fullLog':
        set({ fullLog: message.entries });
        break;
      case 'error':
        if (message.fatal) set({ fatalError: { code: message.code, message: message.message } });
        else get().toast(message.message, 'error');
        break;
    }
  },

  markChatRead: () => {
    if (get().unreadChat !== 0) set({ unreadChat: 0 });
  },

  toast: (text, kind = 'info') => {
    const id = toastId++;
    set((s) => ({ toasts: [...s.toasts, { id, kind, text }].slice(-4) }));
    window.setTimeout(() => get().dismissToast(id), kind === 'error' ? 5000 : 3500);
  },

  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
}));

// ───────── Selectors ─────────

export function playerById(view: RoomView | null, id: string | null | undefined): PlayerView | undefined {
  if (!view || !id) return undefined;
  return view.players.find((p) => p.id === id);
}

export function playerAtSeat(view: RoomView | null, seat: number | null | undefined): PlayerView | undefined {
  if (!view || seat === null || seat === undefined) return undefined;
  return playerById(view, view.seats[seat]);
}

export function me(view: RoomView | null): PlayerView | undefined {
  return playerById(view, view?.you.playerId);
}
