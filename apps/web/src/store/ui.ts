import { create } from 'zustand';

export type PanelTab = 'chat' | 'players' | 'ledger' | 'stats' | 'hands';
export type ModalName = 'settings' | 'prefs' | 'replay';

/** Which pieces of chrome are open. Shared so the table and the panels can open each other. */
interface UIStore {
  /** Side panel visible. Docked beside the table on wide screens, a drawer on narrow ones. */
  panelOpen: boolean;
  panelTab: PanelTab;
  modal: ModalName | null;
  /** Hand number shown by the replay modal. */
  replayHand: number | null;
  /** Player to highlight in the Players tab (set when a seat is clicked). */
  focusedPlayerId: string | null;
  /** Player id chat messages are whispered to; null = everyone. */
  whisperTo: string | null;

  openPanel: (tab?: PanelTab) => void;
  closePanel: () => void;
  togglePanel: (tab?: PanelTab) => void;
  openModal: (modal: ModalName) => void;
  closeModal: () => void;
  openReplay: (hand: number) => void;
  /** Open the Players tab focused on one player. */
  focusPlayer: (playerId: string | null) => void;
  /** Choose who the chat composer sends to (null = everyone). */
  setWhisperTo: (playerId: string | null) => void;
  /** Open the Chat tab ready to whisper to one player. */
  whisper: (playerId: string) => void;
}

const wide = typeof window !== 'undefined' && window.matchMedia('(min-width: 1024px)').matches;

export const useUI = create<UIStore>((set, get) => ({
  panelOpen: wide,
  panelTab: 'chat',
  modal: null,
  replayHand: null,
  focusedPlayerId: null,
  whisperTo: null,

  openPanel: (tab) => set({ panelOpen: true, panelTab: tab ?? get().panelTab }),
  closePanel: () => set({ panelOpen: false }),
  togglePanel: (tab) => {
    const { panelOpen, panelTab } = get();
    if (panelOpen && (!tab || tab === panelTab)) set({ panelOpen: false });
    else set({ panelOpen: true, panelTab: tab ?? panelTab });
  },
  openModal: (modal) => set({ modal }),
  closeModal: () => set({ modal: null, replayHand: null }),
  openReplay: (hand) => set({ modal: 'replay', replayHand: hand }),
  focusPlayer: (playerId) =>
    set(playerId ? { focusedPlayerId: playerId, panelOpen: true, panelTab: 'players' } : { focusedPlayerId: null }),
  setWhisperTo: (playerId) => set({ whisperTo: playerId }),
  whisper: (playerId) => set({ whisperTo: playerId, panelOpen: true, panelTab: 'chat' }),
}));
