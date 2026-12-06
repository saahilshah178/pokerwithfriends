import type { GameEvent, RoomView } from '@pwf/shared';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { installAudioUnlock, playSound } from '../lib/sound';
import { serverNow } from '../lib/time';
import { usePrefs } from '../store/prefs';
import { onGameEvent, useRoom } from '../store/room';
import { act } from './actions';
import { useFx } from './fx';
import type { ChipFlight } from './fx';
import { resolvePreAction, stillValid, usePreAction } from './preActions';

/** Size of an element, kept up to date with a ResizeObserver. */
export function useElementSize<T extends HTMLElement>(ref: RefObject<T | null>): { width: number; height: number } {
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => {
      const r = el.getBoundingClientRect();
      setSize((prev) =>
        Math.round(prev.width) === Math.round(r.width) && Math.round(prev.height) === Math.round(r.height)
          ? prev
          : { width: r.width, height: r.height },
      );
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return size;
}

// The view as it was just before the latest change, for working out which bets were collected.
let previousView: RoomView | null = null;
useRoom.subscribe((state, prev) => {
  if (state.view !== prev.view) previousView = prev.view;
});

function collectedBets(): { seat: number; amount: number }[] {
  const view = useRoom.getState().view;
  const hand = view?.hand;
  if (!hand) return [];
  const before = previousView?.hand?.n === hand.n ? previousView.hand : null;
  const out: { seat: number; amount: number }[] = [];
  for (const s of hand.seats) {
    const old = before?.seats.find((x) => x.seat === s.seat);
    let amount = old ? old.bet + Math.max(0, s.committed - old.committed) - s.bet : 0;
    // Without a previous snapshot (dev fixtures), fall back to whatever is in front of the player.
    if (!before) amount = s.bet;
    if (amount > 0) out.push({ seat: s.seat, amount });
  }
  return out;
}

/** Sounds and effects for transient game events. Mount once, in the table screen. */
export function useTableEvents(): void {
  useEffect(() => {
    installAudioUnlock();
    let winIndex = 0;
    let winTimer = 0;
    // Discards arrive for every seat at once: spread their sounds out a little.
    let discardIndex = 0;
    const off = onGameEvent((event: GameEvent) => {
      const animations = usePrefs.getState().animations;
      const fx = useFx.getState();
      const myId = useRoom.getState().view?.you.playerId;
      switch (event.t) {
        case 'handStart': {
          winIndex = 0;
          discardIndex = 0;
          // A different game from the hand before (or a first hand that is not Hold'em): say so before the cards land.
          const before = previousView?.hand?.variant ?? null;
          if (event.variant !== before && (before !== null || event.variant !== 'holdem')) fx.announce(event.variant);
          break;
        }
        case 'deal':
          fx.setDealHand(useRoom.getState().view?.hand?.n ?? null);
          playSound('deal');
          break;
        case 'post':
          if (event.kind !== 'ante') playSound('chips');
          break;
        case 'action':
          if (event.allIn) playSound('allIn');
          else if (event.action === 'check') playSound('check');
          else if (event.action === 'fold') playSound('fold');
          else playSound('chips');
          break;
        case 'collect': {
          playSound('collect');
          if (!animations) break;
          const flights: Omit<ChipFlight, 'id'>[] = collectedBets().map((b) => ({
            from: b.seat,
            to: 'pot',
            amount: b.amount,
            delay: 0,
          }));
          fx.addFlights(flights);
          break;
        }
        case 'street':
          event.cards.forEach((_, i) => playSound('board', 120 + i * 110));
          // A red river's extra card: one more round of betting, so ring it in.
          if (event.street.startsWith('red') && event.board === 0) playSound('chime', 260);
          break;
        case 'choiceAsk':
          playSound('chime');
          break;
        case 'discard':
          playSound('fold', Math.min(discardIndex++, 8) * 70);
          break;
        case 'redraw':
          fx.redeal(event.seat);
          playSound('deal', 300);
          if (event.cost > 0) playSound('chips');
          break;
        case 'show':
          playSound('deal');
          break;
        case 'muck':
          playSound('fold');
          break;
        case 'win': {
          playSound('win');
          if (animations) fx.addFlights([{ from: 'pot', to: event.seat, amount: event.amount, delay: winIndex * 0.18 }]);
          winIndex++;
          window.clearTimeout(winTimer);
          winTimer = window.setTimeout(() => (winIndex = 0), 1500);
          break;
        }
        case 'bounty':
          playSound('chips');
          break;
        case 'rabbit':
          event.cards.forEach((_, i) => playSound('board', i * 110));
          break;
        case 'timeChip':
          playSound('chime');
          break;
        case 'blindsUp':
          playSound('chime');
          break;
        case 'ritAsk':
          playSound('chime');
          break;
        case 'emote':
          fx.showEmote(event.playerId, event.emoji);
          if (event.playerId !== myId) playSound('pop');
          break;
        default:
          break;
      }
    });
    return () => {
      off();
      window.clearTimeout(winTimer);
    };
  }, []);

  // Chat messages from other people.
  useEffect(() => {
    let length = useRoom.getState().chat.length;
    return useRoom.subscribe((state) => {
      if (state.chat.length === length) return;
      const last = state.chat[state.chat.length - 1];
      if (state.chat.length > length && last && last.playerId && last.playerId !== state.view?.you.playerId) {
        playSound('pop');
      }
      length = state.chat.length;
    });
  }, []);
}

/**
 * Everything that happens when it becomes your turn: the turn sound, the
 * flashing tab title, the low-time ticks, and executing a pre-action.
 */
export function useTurnEffects(view: RoomView): void {
  const hand = view.hand;
  const myTurn = view.you.legal !== null && hand !== null;
  const turnKey = myTurn && hand ? `${hand.n}:${hand.seq}` : null;
  // A choice step is your decision too (its sound is the `choiceAsk` chime): the same clock ticks and tab flash.
  const choosing = view.you.mustChoose !== null && hand?.stage === 'choice';
  const deadline = myTurn ? (hand?.actionDeadline ?? null) : choosing ? (hand?.choice?.deadline ?? null) : null;
  const alerting = myTurn || choosing;

  // Keep pre-actions honest: drop a choice that no longer applies.
  const choice = usePreAction((s) => s.choice);
  useEffect(() => {
    if (choice && !stillValid(choice, view)) usePreAction.getState().set(null);
  }, [choice, view]);

  // Your turn: run a pre-action, or alert.
  const lastTurn = useRef<string | null>(null);
  useEffect(() => {
    if (!turnKey || lastTurn.current === turnKey) {
      if (!turnKey) lastTurn.current = null;
      return;
    }
    const firstOfTurn = lastTurn.current === null;
    lastTurn.current = turnKey;
    const pending = usePreAction.getState().choice;
    if (pending) {
      const auto = resolvePreAction(pending, view);
      usePreAction.getState().set(null);
      if (auto) {
        act(auto.action);
        return;
      }
    }
    if (firstOfTurn && usePrefs.getState().turnAlert) playSound('turn');
  }, [turnKey, view]);

  // Ticks in the last seconds of your clock.
  useEffect(() => {
    if (deadline === null) return;
    let lastTick = Infinity;
    const id = window.setInterval(() => {
      const left = deadline - serverNow();
      const sec = Math.ceil(left / 1000);
      if (left > 0 && sec <= 5 && sec < lastTick) {
        lastTick = sec;
        playSound('timerLow');
      }
    }, 200);
    return () => window.clearInterval(id);
  }, [deadline]);

  // Flash the tab title while it is your turn and the tab is in the background.
  useEffect(() => {
    if (!alerting) return;
    let flashing = 0;
    let original: string | null = null;
    const stop = () => {
      if (flashing) window.clearInterval(flashing);
      flashing = 0;
      if (original !== null) document.title = original;
      original = null;
    };
    const start = () => {
      if (flashing || !document.hidden || !usePrefs.getState().turnAlert) return;
      original = document.title;
      let on = false;
      flashing = window.setInterval(() => {
        on = !on;
        document.title = on ? '● Your turn!' : (original ?? '');
      }, 900);
      document.title = '● Your turn!';
    };
    const onVisibility = () => (document.hidden ? start() : stop());
    start();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      stop();
    };
  }, [alerting]);
}
