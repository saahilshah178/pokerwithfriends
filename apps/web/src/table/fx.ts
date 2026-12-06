import type { VariantId } from '@pwf/shared';
import { create } from 'zustand';

/**
 * Short-lived visual effects driven by game events. Nothing here is game
 * state: effects only decorate whatever the latest RoomView shows, and each
 * one removes itself after a fixed time, so a new snapshot arriving
 * mid-animation can never leave the table in an intermediate state.
 */

export interface ChipFlight {
  id: number;
  /** Seat number, or 'pot'. */
  from: number | 'pot';
  to: number | 'pot';
  amount: number;
  delay: number;
}

export interface EmoteBubble {
  id: number;
  emoji: string;
}

/** The name of the game, over the felt, when a hand is dealt as a different game than the one before. */
export interface Announcement {
  id: number;
  variant: VariantId;
}

interface FxStore {
  flights: ChipFlight[];
  emotes: Record<string, EmoteBubble>;
  /** Hand number whose hole cards should animate in (set by the `deal` event). */
  dealHand: number | null;
  /** Per seat, a counter bumped when its hole cards are swapped for new ones (a Hollywood redraw), so they are dealt again. */
  redeals: Record<number, number>;
  announcement: Announcement | null;
  addFlights: (flights: Omit<ChipFlight, 'id'>[]) => void;
  removeFlight: (id: number) => void;
  showEmote: (playerId: string, emoji: string) => void;
  setDealHand: (n: number | null) => void;
  redeal: (seat: number) => void;
  announce: (variant: VariantId) => void;
}

let nextId = 1;
const FLIGHT_MS = 900;
const EMOTE_MS = 2600;
const ANNOUNCE_MS = 3600;

export const useFx = create<FxStore>((set, get) => ({
  flights: [],
  emotes: {},
  dealHand: null,
  redeals: {},
  announcement: null,
  addFlights: (flights) => {
    if (flights.length === 0) return;
    const withIds = flights.map((f) => ({ ...f, id: nextId++ }));
    set((s) => ({ flights: [...s.flights, ...withIds].slice(-40) }));
    for (const f of withIds) window.setTimeout(() => get().removeFlight(f.id), FLIGHT_MS + f.delay * 1000);
  },
  removeFlight: (id) => set((s) => ({ flights: s.flights.filter((f) => f.id !== id) })),
  showEmote: (playerId, emoji) => {
    const id = nextId++;
    set((s) => ({ emotes: { ...s.emotes, [playerId]: { id, emoji } } }));
    window.setTimeout(() => {
      if (get().emotes[playerId]?.id !== id) return;
      set((s) => {
        const next = { ...s.emotes };
        delete next[playerId];
        return { emotes: next };
      });
    }, EMOTE_MS);
  },
  setDealHand: (n) => set({ dealHand: n }),
  redeal: (seat) => set((s) => ({ redeals: { ...s.redeals, [seat]: (s.redeals[seat] ?? 0) + 1 } })),
  announce: (variant) => {
    const id = nextId++;
    set({ announcement: { id, variant } });
    window.setTimeout(() => {
      if (get().announcement?.id === id) set({ announcement: null });
    }, ANNOUNCE_MS);
  },
}));
