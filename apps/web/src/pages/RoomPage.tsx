import { MAX_NAME_LENGTH } from '@pwf/shared';
import { Loader2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Toasts } from '../components/Toasts';
import { joinRoom, leaveRoom } from '../lib/connection';
import { cleanName, getName, rememberRoom, setName } from '../lib/identity';
import { navigate } from '../lib/router';
import { HandReplayModal } from '../panels/HandReplayModal';
import { HostSettingsModal } from '../panels/HostSettingsModal';
import { PrefsModal } from '../panels/PrefsModal';
import { SidePanel } from '../panels/SidePanel';
import { useRoom } from '../store/room';
import { useUI } from '../store/ui';
import { TableScreen } from '../table/TableScreen';

/** Everything at /room/:code: asks for a name, connects, then lays out the table and panels. */
export function RoomPage({ code }: { code: string }) {
  const [name, setLocalName] = useState(getName);

  useEffect(() => {
    if (!name) return;
    joinRoom(code);
    return () => leaveRoom();
  }, [code, name]);

  const hasView = useRoom((s) => s.view !== null);
  const isHost = useRoom((s) => s.view?.you.isHost ?? false);
  const status = useRoom((s) => s.status);
  const fatalError = useRoom((s) => s.fatalError);
  const modal = useUI((s) => s.modal);

  useEffect(() => {
    if (hasView) rememberRoom(code, isHost);
  }, [code, hasView, isHost]);

  useEffect(() => {
    document.title = `Poker with Friends · ${code}`;
    return () => {
      document.title = 'Poker with Friends';
    };
  }, [code]);

  if (!name) return <NamePrompt code={code} onSubmit={(value) => setLocalName(setName(value))} />;

  if (fatalError) {
    if (fatalError.code === 'bad_protocol') {
      // The app was updated while this tab was open.
      return (
        <CenteredMessage
          title="This page is out of date"
          body="The game was updated. Refresh to keep playing; your seat and chips are saved."
          action={{ label: 'Refresh', onClick: () => window.location.reload() }}
        />
      );
    }
    return (
      <CenteredMessage
        title={fatalError.code === 'room_not_found' ? 'Table not found' : 'Could not join'}
        body={
          fatalError.code === 'room_not_found'
            ? `There is no table with the code ${code}. Check the link, or start a new one.`
            : fatalError.message
        }
      />
    );
  }

  if (!hasView) {
    return (
      <div className="flex h-dvh items-center justify-center gap-3 text-muted">
        <Loader2 className="animate-spin" size={20} />
        <span>{status === 'reconnecting' ? 'Reconnecting…' : 'Joining the table…'}</span>
      </div>
    );
  }

  return (
    <div className="flex h-dvh w-full overflow-hidden bg-bg">
      <main className="relative flex min-w-0 flex-1 flex-col">
        <TableScreen />
        {status !== 'open' && (
          <div className="pointer-events-none absolute inset-x-0 top-14 z-30 flex justify-center">
            <div className="flex items-center gap-2 rounded-full border border-warn/50 bg-surface-2 px-3 py-1 text-xs text-warn shadow-pop">
              <Loader2 className="animate-spin" size={12} /> Connection lost. Reconnecting…
            </div>
          </div>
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

function NamePrompt({ code, onSubmit }: { code: string; onSubmit: (name: string) => void }) {
  const [value, setValue] = useState('');
  const clean = cleanName(value);
  return (
    <div className="flex h-dvh items-center justify-center p-4">
      <form
        className="panel w-full max-w-sm p-6"
        onSubmit={(e) => {
          e.preventDefault();
          if (clean) onSubmit(clean);
        }}
      >
        <p className="text-xs font-medium uppercase tracking-wider text-muted">Joining room {code}</p>
        <h1 className="mt-1 text-xl font-semibold">What should we call you?</h1>
        <input
          className="input mt-4"
          autoFocus
          value={value}
          maxLength={MAX_NAME_LENGTH}
          placeholder="Your name"
          onChange={(e) => setValue(e.target.value)}
        />
        <button type="submit" className="btn btn-primary btn-lg mt-4 w-full" disabled={!clean}>
          Join table
        </button>
      </form>
    </div>
  );
}

function CenteredMessage({
  title,
  body,
  action,
}: {
  title: string;
  body: string;
  action?: { label: string; onClick: () => void };
}) {
  return (
    <div className="flex h-dvh items-center justify-center p-4">
      <div className="panel w-full max-w-sm p-6 text-center">
        <h1 className="text-xl font-semibold">{title}</h1>
        <p className="mt-2 text-sm text-muted">{body}</p>
        <button type="button" className="btn btn-primary mt-5" onClick={action?.onClick ?? (() => navigate('/'))}>
          {action?.label ?? 'Back to home'}
        </button>
      </div>
    </div>
  );
}
