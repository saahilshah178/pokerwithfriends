import { lazy, Suspense } from 'react';
import { normalizeRoomCode } from './lib/api';
import { usePath } from './lib/router';
import { Home } from './pages/Home';
import { RoomPage } from './pages/RoomPage';

// Fixture galleries for building the UI without a server. Not shipped in production builds.
const DevTable = import.meta.env.DEV ? lazy(() => import('./table/DevTable')) : null;
const DevPanels = import.meta.env.DEV ? lazy(() => import('./panels/DevPanels')) : null;

export function App() {
  const path = usePath();

  const room = path.match(/^\/room\/([A-Za-z0-9]+)\/?$/);
  if (room?.[1]) {
    const code = normalizeRoomCode(room[1]);
    return <RoomPage key={code} code={code} />;
  }

  if (DevTable && path.startsWith('/dev/table')) {
    return (
      <Suspense fallback={null}>
        <DevTable />
      </Suspense>
    );
  }
  if (DevPanels && path.startsWith('/dev/panels')) {
    return (
      <Suspense fallback={null}>
        <DevPanels />
      </Suspense>
    );
  }

  return <Home />;
}
