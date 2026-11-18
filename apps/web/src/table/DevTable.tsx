/**
 * /dev/table — fixture gallery for the table UI (dev builds only).
 *
 * Query parameters: `f=<fixture id>` loads a fixture, `ui=0` hides the picker
 * (for screenshots), `panel=1` adds a 360px placeholder where the side panel
 * docks, to check the table at a narrower width.
 */
import type { ClientMessage, GameEvent, RoomView } from '@pwf/shared';
import clsx from 'clsx';
import { FlaskConical, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Toasts } from '../components/Toasts';
import { playSound } from '../lib/sound';
import type { SoundName } from '../lib/sound';
import { HandReplayModal } from '../panels/HandReplayModal';
import { HostSettingsModal } from '../panels/HostSettingsModal';
import { PrefsModal } from '../panels/PrefsModal';
import { SidePanel } from '../panels/SidePanel';
import { usePrefs } from '../store/prefs';
import type { CardBack, FeltTheme } from '../store/prefs';
import { emitGameEvents, useRoom } from '../store/room';
import { useUI } from '../store/ui';
import { cards } from './dev/build';
import { FIXTURES } from './dev/fixtures';
import { setSendInterceptor } from './net';
import { usePreAction } from './preActions';
import { TableScreen } from './TableScreen';

const params = new URLSearchParams(window.location.search);

function load(id: string): void {
  const fixture = FIXTURES.find((f) => f.id === id) ?? FIXTURES[0]!;
  const view = fixture.build();
  usePreAction.getState().set(null);
  useRoom.setState({ view, code: view.code, status: 'open', clockOffset: view.serverNow - Date.now() });
  const url = new URL(window.location.href);
  url.searchParams.set('f', fixture.id);
  window.history.replaceState(null, '', url);
}

function current(): RoomView | null {
  return useRoom.getState().view;
}

function setView(view: RoomView): void {
  useRoom.setState({ view: { ...view, serverNow: Date.now() } });
}

function describe(message: ClientMessage): string {
  const { type, ...rest } = message;
  const body = Object.keys(rest).length ? ` ${JSON.stringify(rest)}` : '';
  return `→ ${type}${body}`;
}

// ───────── Simulations: change the view the way the server would, then emit events ─────────

const DECK = cards('Kc 9h 4s Td 2c');

function simulateDeal() {
  const v = current();
  if (!v?.hand) return;
  const next = structuredClone(v);
  const h = next.hand!;
  h.n += 1;
  h.stage = 'betting';
  h.street = 'preflop';
  h.boards = [[]];
  h.results = null;
  h.rabbit = null;
  h.seats = h.seats.map((s) => ({
    ...s,
    folded: false,
    allIn: false,
    won: 0,
    equity: null,
    lastAction: null,
    bet: 0,
    handDesc: null,
    cards: s.playerId === next.you.playerId ? (cards('Ad Kd') as [never, never]) : [null, null],
  }));
  setView(next);
  emitGameEvents([{ t: 'handStart', n: h.n }, { t: 'deal' }]);
}

function simulateCollect() {
  const v = current();
  if (!v?.hand) return;
  const before = structuredClone(v);
  const h = before.hand!;
  // Make sure there is something to collect.
  if (!h.seats.some((s) => s.bet > 0)) {
    h.seats.forEach((s, i) => {
      if (!s.folded) {
        s.bet = h.bb * (i + 1);
        s.committed += s.bet;
      }
    });
    setView(before);
  }
  window.setTimeout(() => {
    const after = structuredClone(current()!);
    const ah = after.hand!;
    const sum = ah.seats.reduce((a, s) => a + s.bet, 0);
    ah.seats = ah.seats.map((s) => ({ ...s, bet: 0, lastAction: null }));
    ah.pots = ah.pots.length ? ah.pots.map((p, i) => (i === ah.pots.length - 1 ? { ...p, amount: p.amount + sum } : p)) : [{ amount: sum, eligible: ah.seats.map((s) => s.seat) }];
    ah.currentBet = 0;
    setView(after);
    emitGameEvents([{ t: 'collect' }]);
  }, 350);
}

function simulateStreet() {
  const v = current();
  if (!v?.hand) return;
  const next = structuredClone(v);
  const h = next.hand!;
  const board = h.boards[0] ?? [];
  let added: typeof board;
  let street: 'flop' | 'turn' | 'river';
  if (board.length < 3) {
    added = DECK.slice(0, 3);
    street = 'flop';
  } else if (board.length < 5) {
    added = DECK.slice(board.length, board.length + 1).map((c) => (board.includes(c) ? ('3h' as const) : c));
    street = board.length === 3 ? 'turn' : 'river';
  } else {
    h.boards = [[]];
    setView(next);
    return;
  }
  h.boards = [[...(board.length < 3 ? [] : board), ...added], ...h.boards.slice(1)];
  h.street = street;
  setView(next);
  emitGameEvents([{ t: 'street', street, board: 0, cards: added }]);
}

function simulateWin() {
  const v = current();
  const h = v?.hand;
  if (!v || !h) return;
  const events: GameEvent[] = [];
  if (h.results?.length) {
    for (const r of h.results) for (const w of r.winners) events.push({ t: 'win', seat: w.seat, amount: w.amount, potIndex: r.potIndex, board: r.board });
  } else {
    const alive = h.seats.filter((s) => !s.folded);
    const w = alive[0] ?? h.seats[0];
    if (w) events.push({ t: 'win', seat: w.seat, amount: h.totalPot, potIndex: 0, board: 0 });
  }
  emitGameEvents(events);
}

function simulateEmotes() {
  const v = current();
  if (!v) return;
  const seated = v.players.filter((p) => p.seat !== null);
  const picks = ['😂', '🔥', '🐟', '👍'];
  seated.slice(0, 3).forEach((p, i) => {
    window.setTimeout(() => emitGameEvents([{ t: 'emote', playerId: p.id, emoji: picks[i % picks.length]!, target: null }]), i * 350);
  });
  const spectator = v.players.find((p) => p.seat === null && p.id !== v.you.playerId);
  if (spectator) window.setTimeout(() => emitGameEvents([{ t: 'emote', playerId: spectator.id, emoji: '👏', target: null }]), 1200);
}

function simulateActions() {
  const v = current();
  const seats = v?.hand?.seats ?? [];
  const actions: GameEvent[] = [
    { t: 'action', seat: seats[0]?.seat ?? 0, action: 'check', amount: 0, allIn: false, auto: false },
    { t: 'action', seat: seats[1]?.seat ?? 1, action: 'bet', amount: 100, allIn: false, auto: false },
    { t: 'action', seat: seats[2]?.seat ?? 2, action: 'fold', amount: 0, allIn: false, auto: false },
    { t: 'action', seat: seats[0]?.seat ?? 0, action: 'raise', amount: 1200, allIn: true, auto: false },
  ];
  actions.forEach((a, i) => window.setTimeout(() => emitGameEvents([a]), i * 650));
}

const SOUNDS: SoundName[] = ['deal', 'check', 'chips', 'collect', 'fold', 'allIn', 'board', 'win', 'turn', 'timerLow', 'pop', 'chime'];

export default function DevTable() {
  const [open, setOpen] = useState(params.get('ui') !== '0' && window.innerWidth >= 900);
  const [active, setActive] = useState(params.get('f') ?? FIXTURES[0]!.id);
  const showPanelPlaceholder = params.get('panel') === '1';
  const modal = useUI((s) => s.modal);
  const prefs = usePrefs();

  useEffect(() => {
    setSendInterceptor((message) => {
      useRoom.getState().toast(describe(message), 'info');
      return true;
    });
    return () => setSendInterceptor(null);
  }, []);

  useEffect(() => {
    load(active);
  }, [active]);

  const groups = useMemo(() => {
    const map = new Map<string, typeof FIXTURES>();
    for (const f of FIXTURES) map.set(f.group, [...(map.get(f.group) ?? []), f]);
    return [...map.entries()];
  }, []);

  return (
    <div className="flex h-dvh w-full overflow-hidden bg-bg">
      <main className="relative flex min-w-0 flex-1 flex-col">
        <TableScreen />
      </main>
      {showPanelPlaceholder && <aside className="hidden w-[360px] shrink-0 border-l border-line bg-surface lg:block" />}
      <SidePanel />
      {modal === 'settings' && <HostSettingsModal />}
      {modal === 'prefs' && <PrefsModal />}
      {modal === 'replay' && <HandReplayModal />}
      <Toasts />

      {params.get('ui') !== '0' && (
        <button
          type="button"
          className="fixed bottom-40 left-2 z-[70] flex h-10 w-10 items-center justify-center rounded-full border border-line bg-surface-2 text-muted shadow-pop hover:text-ink"
          onClick={() => setOpen((o) => !o)}
          aria-label="Fixtures"
          title="Fixtures"
        >
          <FlaskConical size={18} />
        </button>
      )}
      {open && (
        <div className="fixed top-16 bottom-4 left-2 z-[70] flex w-72 flex-col rounded-xl border border-line bg-surface/95 shadow-pop backdrop-blur">
          <div className="flex items-center justify-between border-b border-line px-3 py-2">
            <span className="text-sm font-semibold">Table fixtures</span>
            <button type="button" className="btn-icon h-7 w-7" onClick={() => setOpen(false)} aria-label="Close">
              <X size={15} />
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-2">
            {groups.map(([group, list]) => (
              <div key={group} className="mb-2">
                <div className="px-2 py-1 text-[10px] font-semibold tracking-wider text-faint uppercase">{group}</div>
                {list.map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    className={clsx(
                      'block w-full rounded-md px-2 py-1.5 text-left text-xs',
                      active === f.id ? 'bg-accent-strong/20 text-ink' : 'text-muted hover:bg-surface-2 hover:text-ink',
                    )}
                    onClick={() => (active === f.id ? load(f.id) : setActive(f.id))}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            ))}
            <div className="mt-3 border-t border-line pt-2">
              <div className="px-2 py-1 text-[10px] font-semibold tracking-wider text-faint uppercase">Events</div>
              <div className="flex flex-wrap gap-1 px-1">
                <button type="button" className="btn btn-secondary btn-sm" onClick={simulateDeal}>
                  Deal
                </button>
                <button type="button" className="btn btn-secondary btn-sm" onClick={simulateCollect}>
                  Collect bets
                </button>
                <button type="button" className="btn btn-secondary btn-sm" onClick={simulateStreet}>
                  Next street
                </button>
                <button type="button" className="btn btn-secondary btn-sm" onClick={simulateWin}>
                  Win
                </button>
                <button type="button" className="btn btn-secondary btn-sm" onClick={simulateActions}>
                  Actions
                </button>
                <button type="button" className="btn btn-secondary btn-sm" onClick={simulateEmotes}>
                  Emotes
                </button>
              </div>
              <div className="px-2 pt-3 pb-1 text-[10px] font-semibold tracking-wider text-faint uppercase">Sounds</div>
              <div className="flex flex-wrap gap-1 px-1">
                {SOUNDS.map((s) => (
                  <button key={s} type="button" className="btn btn-ghost btn-sm" onClick={() => playSound(s)}>
                    {s}
                  </button>
                ))}
              </div>
              <div className="px-2 pt-3 pb-1 text-[10px] font-semibold tracking-wider text-faint uppercase">Preferences</div>
              <div className="flex flex-col gap-1.5 px-2 text-xs text-muted">
                {(['animations', 'fourColorDeck', 'showBB', 'hotkeys', 'showHandStrength', 'sound'] as const).map((key) => (
                  <label key={key} className="flex items-center gap-2">
                    <input type="checkbox" checked={prefs[key]} onChange={(e) => prefs.set({ [key]: e.target.checked })} />
                    {key}
                  </label>
                ))}
                <label className="flex items-center justify-between gap-2">
                  Felt
                  <select className="input !w-28 !py-1 text-xs" value={prefs.felt} onChange={(e) => prefs.set({ felt: e.target.value as FeltTheme })}>
                    {['green', 'blue', 'red', 'purple', 'slate'].map((f) => (
                      <option key={f}>{f}</option>
                    ))}
                  </select>
                </label>
                <label className="flex items-center justify-between gap-2">
                  Card back
                  <select className="input !w-28 !py-1 text-xs" value={prefs.cardBack} onChange={(e) => prefs.set({ cardBack: e.target.value as CardBack })}>
                    {['blue', 'red', 'black', 'green'].map((f) => (
                      <option key={f}>{f}</option>
                    ))}
                  </select>
                </label>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
