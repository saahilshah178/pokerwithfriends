import type { RoomView } from '@pwf/shared';
import { useRef } from 'react';
import { useRoom } from '../store/room';
import { ActionBar } from './ActionBar';
import { useElementSize, useTableEvents, useTurnEffects } from './hooks';
import { Table } from './Table';
import { TopBar } from './TopBar';
import './table.css';

/**
 * The gameplay area: top bar, poker table and action bar. It fills the <main>
 * column of RoomPage (a flex column, full height) and reads everything from
 * the room store.
 */
export function TableScreen() {
  const view = useRoom((s) => s.view);
  useTableEvents();
  if (!view) return null;
  return <Screen view={view} />;
}

function Screen({ view }: { view: RoomView }) {
  const ref = useRef<HTMLDivElement>(null);
  const { width, height } = useElementSize(ref);
  const compact = width > 0 && (width < 820 || height < 560);
  useTurnEffects(view);
  return (
    <div ref={ref} className="flex min-h-0 w-full flex-1 flex-col">
      <TopBar view={view} compact={compact} />
      <div className="relative min-h-0 flex-1">
        <Table view={view} />
      </div>
      <ActionBar view={view} compact={compact} wide={compact && width >= 600} />
    </div>
  );
}
