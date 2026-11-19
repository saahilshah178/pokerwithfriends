import clsx from 'clsx';
import { ChartColumn, History, MessageSquare, Users, Wallet, X } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useEffect } from 'react';
import { useRoom } from '../store/room';
import { useUI } from '../store/ui';
import type { PanelTab } from '../store/ui';
import './panels.css';
import { ChatTab } from './tabs/ChatTab';
import { HandsTab } from './tabs/HandsTab';
import { LedgerTab } from './tabs/LedgerTab';
import { PlayersTab } from './tabs/PlayersTab';
import { StatsTab } from './tabs/StatsTab';

const TABS: { id: PanelTab; label: string; icon: LucideIcon }[] = [
  { id: 'chat', label: 'Chat', icon: MessageSquare },
  { id: 'players', label: 'Players', icon: Users },
  { id: 'ledger', label: 'Ledger', icon: Wallet },
  { id: 'stats', label: 'Stats', icon: ChartColumn },
  { id: 'hands', label: 'Hands', icon: History },
];

/**
 * Tabbed side panel (chat, players, ledger, stats, hands). Rendered as a
 * sibling of <main> in RoomPage's flex row: a docked column on wide screens
 * and an overlay drawer on narrow ones. Visibility and the active tab come
 * from the UI store.
 */
export function SidePanel() {
  const panelOpen = useUI((s) => s.panelOpen);
  const panelTab = useUI((s) => s.panelTab);
  const openPanel = useUI((s) => s.openPanel);
  const closePanel = useUI((s) => s.closePanel);
  const unread = useRoom((s) => s.unreadChat);
  const statsOn = useRoom((s) => s.view?.settings.stats ?? true);
  const handsOn = useRoom((s) => s.view?.settings.handHistory ?? true);
  const tabs = TABS.filter((t) => (t.id === 'stats' ? statsOn : t.id === 'hands' ? handsOn : true));
  const hidden = (panelTab === 'stats' && !statsOn) || (panelTab === 'hands' && !handsOn);
  const pendingRequests = useRoom((s) =>
    s.view?.you.isHost ? s.view.seatRequests.length : 0,
  );

  // The host turned off the tab being looked at: fall back to Chat.
  useEffect(() => {
    if (hidden) openPanel('chat');
  }, [hidden, openPanel]);

  // Escape closes the drawer on narrow screens (where it covers the table).
  useEffect(() => {
    if (!panelOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || useUI.getState().modal) return;
      if (!window.matchMedia('(min-width: 1024px)').matches) closePanel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [panelOpen, closePanel]);

  if (!panelOpen) return null;

  return (
    <>
      <div className="fixed inset-0 z-40 bg-black/55 animate-fade-in lg:hidden" onClick={closePanel} aria-hidden="true" />
      <aside
        className="pwf-drawer fixed inset-y-0 right-0 z-40 flex h-dvh w-full max-w-[380px] flex-col border-l border-line bg-surface shadow-pop lg:static lg:z-auto lg:h-full lg:w-[340px] lg:max-w-none lg:shrink-0 lg:shadow-none"
        aria-label="Side panel"
      >
        <div className="flex items-stretch border-b border-line pr-1">
          <nav className="flex min-w-0 flex-1" role="tablist" aria-label="Panel tabs">
            {tabs.map(({ id, label, icon: Icon }) => {
              const active = id === panelTab;
              const badge = id === 'chat' && !active ? unread : id === 'players' ? pendingRequests : 0;
              return (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  aria-label={label}
                  onClick={() => openPanel(id)}
                  className={clsx(
                    'relative flex min-w-0 flex-1 flex-col items-center gap-1 px-0.5 pb-2 pt-2.5 text-[10.5px] font-medium transition',
                    active ? 'text-ink' : 'text-faint hover:text-muted',
                  )}
                >
                  <span className="relative">
                    <Icon size={17} strokeWidth={active ? 2.2 : 1.8} />
                    {badge > 0 && (
                      <span
                        className={clsx(
                          'absolute -right-2.5 -top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[9.5px] font-bold leading-none',
                          id === 'chat' ? 'bg-danger text-white' : 'bg-gold text-black',
                        )}
                        aria-label={`${badge} unread`}
                      >
                        {badge > 99 ? '99+' : badge}
                      </span>
                    )}
                  </span>
                  <span className="truncate">{label}</span>
                  {active && <span className="absolute inset-x-2 bottom-0 h-0.5 rounded-full bg-accent" />}
                </button>
              );
            })}
          </nav>
          <button type="button" className="btn-icon my-auto shrink-0" onClick={closePanel} aria-label="Close panel">
            <X size={18} />
          </button>
        </div>
        <div className="flex min-h-0 flex-1 flex-col" role="tabpanel">
          {panelTab === 'chat' && <ChatTab />}
          {panelTab === 'players' && <PlayersTab />}
          {panelTab === 'ledger' && <LedgerTab />}
          {panelTab === 'stats' && statsOn && <StatsTab />}
          {panelTab === 'hands' && handsOn && <HandsTab />}
        </div>
      </aside>
    </>
  );
}
