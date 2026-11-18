import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export type FeltTheme = 'green' | 'blue' | 'red' | 'purple' | 'slate';
export type CardBack = 'blue' | 'red' | 'black' | 'green';

/** Per-device display preferences. Nothing here affects the game for anyone else. */
export interface Prefs {
  felt: FeltTheme;
  cardBack: CardBack;
  /** Clubs green and diamonds blue, so suits are easier to tell apart. */
  fourColorDeck: boolean;
  sound: boolean;
  /** 0–1. */
  volume: number;
  /** Show bets and stacks in big blinds instead of chips. */
  showBB: boolean;
  /** Show the name of your current hand next to your cards. */
  showHandStrength: boolean;
  hotkeys: boolean;
  animations: boolean;
  /** Play a sound and flash the tab title when it is your turn. */
  turnAlert: boolean;
}

export const DEFAULT_PREFS: Prefs = {
  felt: 'green',
  cardBack: 'blue',
  fourColorDeck: true,
  sound: true,
  volume: 0.6,
  showBB: false,
  showHandStrength: true,
  hotkeys: true,
  animations: true,
  turnAlert: true,
};

interface PrefsStore extends Prefs {
  set: (patch: Partial<Prefs>) => void;
  reset: () => void;
}

export const usePrefs = create<PrefsStore>()(
  persist(
    (set) => ({
      ...DEFAULT_PREFS,
      set: (patch) => set(patch),
      reset: () => set(DEFAULT_PREFS),
    }),
    { name: 'pwf.prefs', version: 1 },
  ),
);

/** Keeps <html data-felt> in sync so the felt CSS variables follow the preference. */
export function bindFeltTheme(): () => void {
  const apply = (felt: FeltTheme) => document.documentElement.setAttribute('data-felt', felt);
  apply(usePrefs.getState().felt);
  return usePrefs.subscribe((state) => apply(state.felt));
}
