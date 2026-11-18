import clsx from 'clsx';
import { Bot } from 'lucide-react';
import { useEffect, useRef } from 'react';
import type { CSSProperties } from 'react';
import { serverNow } from '../lib/time';
import { avatarColor, initials } from './util';

// ───────── Chips ─────────

const CHIP_COLORS = ['#d8434e', '#2f6fd6', '#1f9a5f', '#2b2f36', '#7a4cc2', '#e0a52b'];

function chipColor(amount: number, bb: number, offset = 0): string {
  const units = bb > 0 ? amount / bb : amount / 20;
  const tier = units < 2 ? 0 : units < 10 ? 1 : units < 50 ? 2 : units < 200 ? 3 : units < 1000 ? 4 : 5;
  return CHIP_COLORS[Math.max(0, tier - offset)] ?? CHIP_COLORS[0]!;
}

/** A small stack of casino chips whose height and colour hint at the amount. */
export function ChipStack({ amount, bb, size = 16 }: { amount: number; bb: number; size?: number }) {
  const units = bb > 0 ? amount / bb : amount / 20;
  const count = Math.max(1, Math.min(5, 1 + Math.floor(Math.log2(units + 1))));
  const lift = Math.max(2, Math.round(size * 0.18));
  return (
    <span className="pwf-chipstack" style={{ width: size, height: size + lift * (count - 1) }} aria-hidden="true">
      {Array.from({ length: count }, (_, i) => (
        <span
          key={i}
          className="pwf-chip"
          style={
            {
              width: size,
              height: size,
              bottom: i * lift,
              '--chip': chipColor(amount, bb, count - 1 - i > 1 ? 1 : 0),
            } as CSSProperties
          }
        />
      ))}
    </span>
  );
}

// ───────── Avatar with turn timer ─────────

export function Avatar({
  playerId,
  name,
  isBot,
  size,
  deadline,
  totalMs,
  onUrgent,
}: {
  playerId: string;
  name: string;
  isBot: boolean;
  size: number;
  deadline?: number | null;
  totalMs?: number | null;
  onUrgent?: (urgent: boolean) => void;
}) {
  return (
    <div
      className="pwf-avatar"
      style={{ width: size, height: size, background: avatarColor(playerId), fontSize: size * 0.38 }}
      aria-hidden="true"
    >
      {isBot ? <Bot size={size * 0.55} strokeWidth={2.2} /> : initials(name)}
      {deadline != null && totalMs != null && totalMs > 0 && (
        <TimerRing size={size + 8} deadline={deadline} totalMs={totalMs} onUrgent={onUrgent} />
      )}
    </div>
  );
}

/** Seconds left at which the timer turns red. */
export const URGENT_MS = 6000;

/**
 * Countdown ring drawn around the avatar. Animated with requestAnimationFrame
 * straight on the DOM, so it is smooth without re-rendering React.
 */
export function TimerRing({
  size,
  deadline,
  totalMs,
  onUrgent,
}: {
  size: number;
  deadline: number;
  totalMs: number;
  onUrgent?: (urgent: boolean) => void;
}) {
  const circleRef = useRef<SVGCircleElement>(null);
  const urgentCb = useRef(onUrgent);
  urgentCb.current = onUrgent;
  const stroke = Math.max(3, Math.round(size / 13));
  const r = size / 2 - stroke / 2;
  const c = 2 * Math.PI * r;

  useEffect(() => {
    let frame = 0;
    let urgent: boolean | null = null;
    const tick = () => {
      const left = Math.max(0, deadline - serverNow());
      const frac = Math.min(1, left / totalMs);
      const el = circleRef.current;
      const isUrgent = left <= Math.min(URGENT_MS, totalMs * 0.35);
      if (el) {
        el.style.strokeDashoffset = String(c * (1 - frac));
        if (isUrgent !== urgent) el.style.stroke = isUrgent ? 'var(--color-danger)' : 'var(--color-accent)';
      }
      if (isUrgent !== urgent) {
        urgent = isUrgent;
        urgentCb.current?.(isUrgent);
      }
      if (left > 0) frame = requestAnimationFrame(tick);
    };
    tick();
    return () => {
      cancelAnimationFrame(frame);
      urgentCb.current?.(false);
    };
  }, [deadline, totalMs, c]);

  return (
    <svg className="pwf-ring" width={size} height={size} viewBox={`0 0 ${size} ${size}`} style={{ inset: -4 }}>
      <circle cx={size / 2} cy={size / 2} r={r} strokeWidth={stroke} stroke="rgb(0 0 0 / 0.45)" />
      <circle
        ref={circleRef}
        cx={size / 2}
        cy={size / 2}
        r={r}
        strokeWidth={stroke}
        strokeDasharray={c}
        strokeDashoffset={0}
        stroke="var(--color-accent)"
      />
    </svg>
  );
}

// ───────── Dealer button and blind markers ─────────

export function DealerButton({ size, label = 'D', kind = 'dealer' }: { size: number; label?: string; kind?: 'dealer' | 'blind' }) {
  return (
    <div
      className={clsx('pwf-dealer', kind === 'blind' && '!bg-none')}
      style={{
        width: size,
        height: size,
        fontSize: size * (label.length > 1 ? 0.38 : 0.5),
        ...(kind === 'blind' ? { background: 'var(--color-surface-3)', color: 'var(--color-muted)' } : {}),
      }}
      aria-label={label === 'D' ? 'Dealer button' : label === 'SB' ? 'Small blind' : 'Big blind'}
    >
      {label}
    </div>
  );
}
