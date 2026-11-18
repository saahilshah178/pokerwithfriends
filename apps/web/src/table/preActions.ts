import type { RoomView } from '@pwf/shared';
import { create } from 'zustand';
import { seatInHand } from './util';

/**
 * Pre-action toggles ("Check/Fold", "Call 40" …) chosen before your turn.
 * They live only in this browser: when your turn arrives and the choice still
 * applies, the client sends the matching action itself.
 */
export type PreActionKind = 'checkFold' | 'check' | 'call' | 'callAny' | 'fold';

export interface PreAction {
  kind: PreActionKind;
  /** Hand the choice was made in; it never carries over to the next hand. */
  hand: number;
  /** For 'call': the exact amount it was chosen for. */
  amount: number;
}

interface PreActionStore {
  choice: PreAction | null;
  set: (choice: PreAction | null) => void;
}

export const usePreAction = create<PreActionStore>((set) => ({
  choice: null,
  set: (choice) => set({ choice }),
}));

/** What you would have to put in to call right now (capped at your stack), when not your turn. */
export function pendingCallAmount(view: RoomView): number {
  const hand = view.hand;
  const mySeat = view.you.seat;
  const hs = seatInHand(hand, mySeat);
  if (!hand || !hs) return 0;
  const me = view.players.find((p) => p.id === view.you.playerId);
  const owed = Math.max(0, hand.currentBet - hs.bet);
  return Math.min(owed, me?.stack ?? owed);
}

/** Can the viewer pick pre-actions right now (in the hand, not folded/all-in, not their turn)? */
export function canPreAct(view: RoomView): boolean {
  const hand = view.hand;
  if (!hand || hand.stage !== 'betting' || view.you.legal) return false;
  const hs = seatInHand(hand, view.you.seat);
  if (!hs || hs.folded || hs.allIn || !hs.cards) return false;
  const me = view.players.find((p) => p.id === view.you.playerId);
  return (me?.stack ?? 0) > 0;
}

/** The toggles that make sense in the current state. */
export function availablePreActions(view: RoomView): PreActionKind[] {
  if (!canPreAct(view)) return [];
  const owed = pendingCallAmount(view);
  return owed > 0 ? ['fold', 'call', 'callAny'] : ['checkFold', 'check', 'callAny'];
}

/**
 * Drop a choice that no longer applies: a new hand, "Check" once someone bets,
 * "Call X" once the amount to call changes.
 */
export function stillValid(choice: PreAction, view: RoomView): boolean {
  if (!view.hand || view.hand.n !== choice.hand) return false;
  if (view.you.legal) return true; // Resolved by `resolvePreAction`.
  if (!canPreAct(view)) return false;
  const owed = pendingCallAmount(view);
  if (choice.kind === 'check' && owed > 0) return false;
  if (choice.kind === 'call' && owed !== choice.amount) return false;
  return true;
}

export type AutoAction = { action: 'fold' | 'check' | 'call' } | null;

/** When it becomes your turn: the action to send for the stored choice, or null to let you decide. */
export function resolvePreAction(choice: PreAction, view: RoomView): AutoAction {
  const legal = view.you.legal;
  if (!legal || !view.hand || view.hand.n !== choice.hand) return null;
  switch (choice.kind) {
    case 'checkFold':
      return { action: legal.canCheck ? 'check' : 'fold' };
    case 'check':
      return legal.canCheck ? { action: 'check' } : null;
    case 'call':
      return !legal.canCheck && legal.callAmount === choice.amount ? { action: 'call' } : null;
    case 'callAny':
      return { action: legal.canCheck ? 'check' : 'call' };
    case 'fold':
      // Never auto-fold when checking is free; let the player decide.
      return legal.canCheck ? null : { action: 'fold' };
  }
}
