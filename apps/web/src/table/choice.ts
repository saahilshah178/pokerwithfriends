import type { ChoiceKind, RoomView } from '@pwf/shared';
import { create } from 'zustand';
import { playerAtSeat } from '../store/room';
import { tableSend } from './net';

/**
 * Your answer to a choice step (discard, expose, redraw) while you make it.
 * Shared by the action bar, where you pick, and your seat, which shows the
 * picked cards. `sent` is set once the answer has left: a decision is final.
 */
interface ChoicePick {
  hand: number | null;
  kind: ChoiceKind | null;
  /** Indexes into your hole cards, oldest pick first. */
  cards: number[];
  sent: boolean;
}

export const useChoicePick = create<ChoicePick>(() => ({ hand: null, kind: null, cards: [], sent: false }));

/** The pick for this decision, or an empty one when it belongs to an earlier decision. */
export function currentPick(hand: number, kind: ChoiceKind): ChoicePick {
  const p = useChoicePick.getState();
  return p.hand === hand && p.kind === kind ? p : { hand, kind, cards: [], sent: false };
}

/**
 * Mark or unmark one card. With `count` cards already marked, a new one
 * replaces the oldest, so there is never a wrong number to confirm.
 */
export function toggleCard(hand: number, kind: ChoiceKind, count: number, index: number): void {
  const p = currentPick(hand, kind);
  if (p.sent) return;
  const cards = p.cards.includes(index) ? p.cards.filter((i) => i !== index) : [...p.cards, index].slice(-count);
  useChoicePick.setState({ hand, kind, cards, sent: false });
}

/** Send the decision. Only exactly `count` distinct cards (or a redraw answer) are ever sent, and only once. */
export function sendChoice(hand: number, kind: ChoiceKind, count: number, redraw?: boolean): boolean {
  const p = currentPick(hand, kind);
  if (p.sent) return false;
  if (kind === 'redraw') {
    if (redraw === undefined) return false;
    if (!tableSend({ type: 'choose', hand, redraw })) return false;
  } else {
    if (new Set(p.cards).size !== count || p.cards.length !== count) return false;
    if (!tableSend({ type: 'choose', hand, cards: [...p.cards].sort((a, b) => a - b) })) return false;
  }
  useChoicePick.setState({ hand, kind, cards: p.cards, sent: true });
  return true;
}

export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** What the table is waiting for during a choice step, e.g. "Waiting for Maya and Jo to discard". */
export function choiceWaitText(view: RoomView): string | null {
  const choice = view.hand?.stage === 'choice' ? view.hand.choice : null;
  if (!choice || choice.pending.length === 0) return null;
  const doing = choice.kind === 'discard' ? 'to discard' : choice.kind === 'expose' ? 'to pick a card to show' : 'to decide whether to trade in';
  const names = choice.pending.map((seat) => playerAtSeat(view, seat)?.name ?? `Seat ${seat + 1}`);
  const who = names.length <= 2 ? names.join(' and ') : plural(names.length, 'player');
  return `Waiting for ${who} ${doing}`;
}
