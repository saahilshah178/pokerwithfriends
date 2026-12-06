import clsx from 'clsx';
import type { ReactNode } from 'react';
import { useEffect, useState } from 'react';
import { Toasts } from '../components/Toasts';
import { Home } from '../pages/Home';
import { useRoom } from '../store/room';
import { TopBar } from '../table/TopBar';
import { useUI } from '../store/ui';
import type { ModalName, PanelTab } from '../store/ui';
import { fixtureChat, fixtureHandRecords, fixtureHands, fixturePlayers, makeView } from './dev/fixtures';
import type { FixtureGame } from './dev/fixtures';
import { HandReplayModal } from './HandReplayModal';
import { HostSettingsModal } from './HostSettingsModal';
import { PrefsModal } from './PrefsModal';
import { SidePanel } from './SidePanel';

interface Options {
  viewer: 'host' | 'guest';
  chipValue: boolean;
  empty: boolean;
  home: boolean;
  chatMode: 'everyone' | 'seated' | 'off';
  whispers: boolean;
  /** Stats and hand history on. */
  extras: boolean;
  game: FixtureGame;
}

const GAMES: { id: FixtureGame; label: string }[] = [
  { id: 'holdem', label: 'Hold’em' },
  { id: 'omaha', label: 'Omaha, 6 left' },
  { id: 'mix', label: 'Omaha + Big O' },
  { id: 'lastHand', label: 'Last Irish hand' },
  { id: 'hollywood', label: 'Hollywood' },
];

/**
 * Query parameters make every state reachable by URL (handy for screenshots):
 * ?viewer=guest&extras=0&chip=1&empty=1&home=1&chat=off&whispers=0&tab=ledger&modal=replay&hand=7&panel=0&game=omaha
 * (game: holdem, omaha, mix, lastHand or hollywood; see FixtureGame)
 */
function readQuery(): Options & { tab: PanelTab | null; modal: ModalName | null; hand: number | null; panel: boolean } {
  const q = new URLSearchParams(window.location.search);
  return {
    viewer: q.get('viewer') === 'guest' ? 'guest' : 'host',
    chipValue: q.get('chip') === '1',
    empty: q.get('empty') === '1',
    home: q.get('home') === '1',
    extras: q.get('extras') !== '0',
    chatMode: q.get('chat') === 'off' ? 'off' : q.get('chat') === 'seated' ? 'seated' : 'everyone',
    whispers: q.get('whispers') !== '0',
    game: GAMES.find((g) => g.id === q.get('game'))?.id ?? 'holdem',
    tab: (q.get('tab') as PanelTab | null) ?? null,
    modal: (q.get('modal') as ModalName | null) ?? null,
    hand: q.get('hand') ? Number(q.get('hand')) : null,
    panel: q.get('panel') !== '0',
  };
}

function loadFixtures(o: Options): void {
  const empty = o.empty;
  const view = makeView({ viewer: o.viewer, chipValue: o.chipValue ? 0.01 : 0, empty, extras: o.extras, game: o.game });
  view.settings = { ...view.settings, chat: o.chatMode, whispers: o.whispers };
  useRoom.setState({
    code: 'K7QX4M',
    // 'idle' keeps background requests (getHands, getHand) from being sent.
    status: 'idle',
    view,
    chat: empty ? [] : fixtureChat,
    unreadChat: empty ? 0 : 3,
    hands: empty ? [] : fixtureHands,
    handsMore: !empty,
    handRecords: empty ? {} : fixtureHandRecords,
  });
}

/** /dev/panels — fixture gallery for the panels and modals. */
export default function DevPanels() {
  const [initial] = useState(readQuery);
  const [opts, setOpts] = useState<Options>(initial);
  const modal = useUI((s) => s.modal);
  const panelTab = useUI((s) => s.panelTab);
  const panelOpen = useUI((s) => s.panelOpen);
  const view = useRoom((s) => s.view);

  useEffect(() => {
    useUI.setState({
      panelOpen: initial.panel,
      panelTab: initial.tab ?? 'chat',
      modal: initial.modal,
      replayHand: initial.modal === 'replay' ? (initial.hand ?? 7) : null,
    });
  }, [initial]);

  useEffect(() => loadFixtures(opts), [opts]);

  const set = (patch: Partial<Options>) => setOpts((o) => ({ ...o, ...patch }));

  const addChat = (mine: boolean) => {
    const s = useRoom.getState();
    const me = s.view?.you.playerId ?? 'p-alice';
    const other = fixturePlayers.find((p) => p.id !== me && !p.isBot)!;
    const last = s.chat[s.chat.length - 1];
    s.receive({
      type: 'chat',
      message: {
        id: (last?.id ?? 0) + 1,
        t: Date.now(),
        playerId: mine ? me : other.id,
        name: mine ? 'You' : other.name,
        to: null,
        text: mine ? 'Testing, one two.' : `Message number ${(last?.id ?? 0) + 1}. Nice hand!`,
      },
    });
  };

  const addWhisper = () => {
    const s = useRoom.getState();
    const me = s.view?.you.playerId ?? 'p-alice';
    const other = fixturePlayers.find((p) => p.id !== me && !p.isBot)!;
    const mine = s.view?.players.find((p) => p.id === me);
    const last = s.chat[s.chat.length - 1];
    s.receive({
      type: 'chat',
      message: {
        id: (last?.id ?? 0) + 1,
        t: Date.now(),
        playerId: other.id,
        name: other.name,
        to: { playerId: me, name: mine?.name ?? 'You' },
        text: 'Quick question, just between us.',
      },
    });
  };

  return (
    <div className="flex h-dvh w-full overflow-hidden bg-bg">
      <main className="relative flex min-w-0 flex-1 flex-col overflow-y-auto">
        {opts.home ? (
          <>
            <div className="sticky top-0 z-30 flex items-center gap-2 border-b border-line bg-surface/95 px-4 py-2 text-xs backdrop-blur">
              <span className="text-muted">Gallery · Home page</span>
              <button type="button" className="btn btn-secondary btn-sm ml-auto" onClick={() => set({ home: false })}>
                Back to panels
              </button>
            </div>
            <Home />
          </>
        ) : (
          <>
            {view && (
              // The top bar as the table shows it at this width (compact below 820px).
              <div className="sticky top-0 z-30 border-b border-line bg-bg" data-topbar>
                <TopBar view={view} compact={window.innerWidth < 820} />
              </div>
            )}
            <div className="mx-auto w-full max-w-3xl space-y-5 p-4 sm:p-6">
              <div>
                <h1 className="text-xl font-bold">Panels gallery</h1>
                <p className="mt-1 text-sm text-muted">
                  Fixture data, no server. Host actions show a “Not connected” toast instead of reaching a server.
                </p>
              </div>

              <Group title="Viewer and data">
                <Chip on={opts.viewer === 'host'} onClick={() => set({ viewer: 'host' })}>
                  Host (Alice)
                </Chip>
                <Chip on={opts.viewer === 'guest'} onClick={() => set({ viewer: 'guest' })}>
                  Guest (Bob)
                </Chip>
                <Chip on={opts.chipValue} onClick={() => set({ chipValue: !opts.chipValue })}>
                  Chip value $0.01
                </Chip>
                <Chip on={opts.empty} onClick={() => set({ empty: !opts.empty })}>
                  Empty room
                </Chip>
                <Chip on={!opts.extras} onClick={() => set({ extras: !opts.extras })}>
                  Stats and hands off
                </Chip>
                {(['everyone', 'seated', 'off'] as const).map((m) => (
                  <Chip key={m} on={opts.chatMode === m} onClick={() => set({ chatMode: m })}>
                    Chat: {m}
                  </Chip>
                ))}
                <Chip on={!opts.whispers} onClick={() => set({ whispers: !opts.whispers })}>
                  Whispers off
                </Chip>
              </Group>

              <Group title="Game in play">
                {GAMES.map((g) => (
                  <Chip key={g.id} on={opts.game === g.id} onClick={() => set({ game: g.id })}>
                    {g.label}
                  </Chip>
                ))}
              </Group>

              <Group title="Side panel">
                {(['chat', 'players', 'ledger', 'stats', 'hands'] as const).map((t) => (
                  <Chip key={t} on={panelOpen && panelTab === t} onClick={() => useUI.getState().openPanel(t)}>
                    {t}
                  </Chip>
                ))}
                <Chip on={!panelOpen} onClick={() => useUI.getState().closePanel()}>
                  closed
                </Chip>
              </Group>

              <Group title="Simulate">
                <Chip onClick={() => addChat(false)}>Incoming chat</Chip>
                <Chip onClick={() => addChat(true)}>Own chat</Chip>
                <Chip onClick={() => addWhisper()}>Incoming whisper</Chip>
                <Chip onClick={() => useUI.getState().focusPlayer('p-frank')}>Click seat (Franklin)</Chip>
                <Chip onClick={() => useUI.getState().focusPlayer('bot-1')}>Click seat (bot)</Chip>
                <Chip onClick={() => useRoom.getState().toast('Example toast', 'success')}>Toast</Chip>
              </Group>

              <Group title="Dialogs">
                <Chip on={modal === 'settings'} onClick={() => useUI.getState().openModal('settings')}>
                  Game settings
                </Chip>
                <Chip on={modal === 'prefs'} onClick={() => useUI.getState().openModal('prefs')}>
                  Preferences
                </Chip>
                <Chip onClick={() => useUI.getState().openReplay(3)}>Replay #3 (simple)</Chip>
                <Chip onClick={() => useUI.getState().openReplay(7)}>Replay #7 (side pots)</Chip>
                <Chip onClick={() => useUI.getState().openReplay(8)}>Replay #8 (run twice)</Chip>
                <Chip onClick={() => useUI.getState().openReplay(9)}>Replay #9 (Irish)</Chip>
                <Chip onClick={() => useUI.getState().openReplay(10)}>Replay #10 (Double Board)</Chip>
                <Chip onClick={() => useUI.getState().openReplay(11)}>Replay #11 (Red River)</Chip>
                <Chip onClick={() => useUI.getState().openReplay(12)}>Replay #12 (Hollywood)</Chip>
                <Chip onClick={() => useUI.getState().openReplay(99)}>Replay #99 (not loaded)</Chip>
              </Group>

              <Group title="Pages">
                <Chip onClick={() => set({ home: true })}>Home page</Chip>
              </Group>
            </div>
          </>
        )}
      </main>
      <SidePanel />
      {modal === 'settings' && <HostSettingsModal />}
      {modal === 'prefs' && <PrefsModal />}
      {modal === 'replay' && <HandReplayModal />}
      <Toasts />
    </div>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="panel p-4">
      <h2 className="mb-2.5 text-[11px] font-semibold uppercase tracking-wider text-faint">{title}</h2>
      <div className="flex flex-wrap gap-2">{children}</div>
    </section>
  );
}

function Chip({ on, onClick, children }: { on?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} className={clsx('btn btn-sm capitalize', on ? 'btn-primary' : 'btn-secondary')}>
      {children}
    </button>
  );
}
