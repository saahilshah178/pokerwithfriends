import { useEffect, useState } from 'react';
import { useRoom } from '../store/room';

/** Current time on the server's clock. Compare this, not Date.now(), with deadlines in a RoomView. */
export function serverNow(): number {
  return Date.now() + useRoom.getState().clockOffset;
}

/** Re-renders every `intervalMs` and returns the server time. Pass null to stop ticking. */
export function useServerNow(intervalMs: number | null = 250): number {
  const [now, setNow] = useState(serverNow);
  useEffect(() => {
    if (intervalMs === null) return;
    setNow(serverNow());
    const id = window.setInterval(() => setNow(serverNow()), intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs]);
  return now;
}

/** "1:05" / "0:09" style countdown text. */
export function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}
