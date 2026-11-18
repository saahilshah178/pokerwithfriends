import { create } from 'zustand';
import { useRoom } from '../store/room';
import { tableSend } from './net';

/** Remembers the hand/seq we already acted on, so a double click cannot send twice. */
export const useActGuard = create<{ sent: string | null }>(() => ({ sent: null }));

export function actKey(hand: number, seq: number): string {
  return `${hand}:${seq}`;
}

/** Send a betting action for the current decision. `amount` is the raise-to total. */
export function act(action: 'fold' | 'check' | 'call' | 'raise', amount?: number): boolean {
  const view = useRoom.getState().view;
  const hand = view?.hand;
  if (!view || !hand || !view.you.legal) return false;
  const key = actKey(hand.n, hand.seq);
  if (useActGuard.getState().sent === key) return false;
  const ok = tableSend({
    type: 'act',
    hand: hand.n,
    seq: hand.seq,
    action,
    ...(action === 'raise' && amount !== undefined ? { amount: Math.round(amount) } : {}),
  });
  if (ok) useActGuard.setState({ sent: key });
  return ok;
}

/** True while an action for the current decision is on its way to the server. */
export function useActionPending(): boolean {
  const sent = useActGuard((s) => s.sent);
  const key = useRoom((s) => (s.view?.hand ? actKey(s.view.hand.n, s.view.hand.seq) : null));
  return sent !== null && sent === key;
}
