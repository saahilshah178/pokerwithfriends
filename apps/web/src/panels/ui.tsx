import clsx from 'clsx';
import type { LucideIcon } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import type { ReactNode } from 'react';
import { useRoom } from '../store/room';
import { send } from '../lib/connection';
import type { ClientMessage } from '@pwf/shared';

/** On/off switch with a label and optional help line. */
export function Toggle({
  label,
  help,
  checked,
  onChange,
  disabled,
}: {
  label: ReactNode;
  help?: ReactNode;
  checked: boolean;
  onChange: (value: boolean) => void;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <div className={clsx('flex items-start justify-between gap-4 py-2', disabled && 'opacity-70')}>
      <label htmlFor={id} className="min-w-0 flex-1 cursor-pointer">
        <span className="block text-sm font-medium text-ink">{label}</span>
        {help && <span className="mt-0.5 block text-xs text-muted">{help}</span>}
      </label>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={clsx(
          'relative mt-0.5 inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition',
          checked ? 'border-accent-strong bg-accent-strong' : 'border-line bg-surface-3',
          disabled && 'cursor-not-allowed',
        )}
      >
        <span
          className={clsx(
            'inline-block h-[18px] w-[18px] rounded-full bg-white shadow transition-transform',
            checked ? 'translate-x-[21px]' : 'translate-x-[2px]',
          )}
        />
      </button>
    </div>
  );
}

/** Row of mutually exclusive options. */
export function Segmented<T extends string | number>({
  value,
  options,
  onChange,
  disabled,
  size = 'md',
  className,
  ariaLabel,
}: {
  value: T;
  options: { value: T; label: ReactNode; title?: string }[];
  onChange: (value: T) => void;
  disabled?: boolean;
  size?: 'sm' | 'md';
  className?: string;
  ariaLabel?: string;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      className={clsx('flex w-full rounded-lg border border-line bg-bg p-0.5', disabled && 'opacity-70', className)}
    >
      {options.map((option) => (
        <button
          key={String(option.value)}
          type="button"
          role="radio"
          aria-checked={option.value === value}
          title={option.title}
          disabled={disabled}
          onClick={() => onChange(option.value)}
          className={clsx(
            'min-w-0 flex-1 truncate rounded-md font-medium transition',
            size === 'sm' ? 'px-2 py-1 text-xs' : 'px-2.5 py-1.5 text-sm',
            option.value === value ? 'bg-surface-3 text-ink shadow' : 'text-muted hover:text-ink',
            disabled && 'cursor-not-allowed',
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

/**
 * Numeric text field. Keeps the typed text locally so partial input ("1.", "")
 * is not clobbered; reports NaN while the text is not a number.
 */
export function NumberInput({
  value,
  onChange,
  disabled,
  min,
  max,
  step,
  className,
  invalid,
  suffix,
  ariaLabel,
  id,
  decimals = false,
}: {
  value: number;
  onChange: (value: number) => void;
  disabled?: boolean;
  min?: number;
  max?: number;
  step?: number;
  className?: string;
  invalid?: boolean;
  suffix?: ReactNode;
  ariaLabel?: string;
  id?: string;
  decimals?: boolean;
}) {
  const [text, setText] = useState(Number.isFinite(value) ? String(value) : '');
  useEffect(() => {
    const parsed = parseNumber(text);
    if (parsed !== value && !(Number.isNaN(parsed) && Number.isNaN(value))) {
      setText(Number.isFinite(value) ? String(value) : '');
    }
    // Only resync when the value changes from outside.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  return (
    <div className={clsx('relative', className)}>
      <input
        id={id}
        type="text"
        inputMode={decimals ? 'decimal' : 'numeric'}
        aria-label={ariaLabel}
        aria-invalid={invalid || undefined}
        className={clsx('input tabular-nums', suffix ? 'pr-12' : '', invalid && 'border-danger focus:border-danger')}
        value={text}
        disabled={disabled}
        data-min={min}
        data-max={max}
        data-step={step}
        onChange={(e) => {
          const next = decimals ? e.target.value.replace(/[^0-9.]/g, '') : e.target.value.replace(/[^0-9]/g, '');
          setText(next);
          onChange(parseNumber(next));
        }}
      />
      {suffix && (
        <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs text-faint">{suffix}</span>
      )}
    </div>
  );
}

function parseNumber(text: string): number {
  if (text.trim() === '') return Number.NaN;
  const n = Number(text);
  return Number.isFinite(n) ? n : Number.NaN;
}

/** Label + control + help/error line. */
export function Field({
  label,
  help,
  error,
  children,
  htmlFor,
  className,
}: {
  label: ReactNode;
  help?: ReactNode;
  error?: string | null;
  children: ReactNode;
  htmlFor?: string;
  className?: string;
}) {
  return (
    <div className={className}>
      <label className="label" htmlFor={htmlFor}>
        {label}
      </label>
      {children}
      {error ? (
        <p className="mt-1 text-xs text-danger">{error}</p>
      ) : help ? (
        <p className="mt-1 text-xs text-faint">{help}</p>
      ) : null}
    </div>
  );
}

export function EmptyState({ icon: Icon, title, body }: { icon: LucideIcon; title: string; body?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
      <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-full bg-surface-2 text-faint">
        <Icon size={20} />
      </div>
      <p className="text-sm font-medium text-ink">{title}</p>
      {body && <p className="mt-1 max-w-[16rem] text-xs text-muted">{body}</p>}
    </div>
  );
}

/**
 * A button that asks for a second click before acting. Used for destructive
 * host actions; resets itself after a few seconds.
 */
export function ConfirmButton({
  children,
  confirmLabel = 'Click again to confirm',
  onConfirm,
  className,
  disabled,
}: {
  children: ReactNode;
  confirmLabel?: ReactNode;
  onConfirm: () => void;
  className?: string;
  disabled?: boolean;
}) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const id = window.setTimeout(() => setArmed(false), 4000);
    return () => window.clearTimeout(id);
  }, [armed]);
  return (
    <button
      type="button"
      disabled={disabled}
      className={clsx(className, armed && '!bg-danger !text-white')}
      onClick={() => {
        if (armed) {
          setArmed(false);
          onConfirm();
        } else setArmed(true);
      }}
    >
      {armed ? confirmLabel : children}
    </button>
  );
}

export function SectionTitle({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="mb-2 flex items-center justify-between gap-2">
      <h3 className="text-[11px] font-semibold uppercase tracking-wider text-faint">{children}</h3>
      {action}
    </div>
  );
}

/** Save text as a file in the browser. */
export function downloadText(filename: string, text: string, type = 'text/plain'): void {
  const blob = new Blob([text], { type: `${type};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function copyText(text: string, what = 'Copied to clipboard'): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    useRoom.getState().toast(what, 'success');
  } catch {
    useRoom.getState().toast('Could not copy. Your browser blocked clipboard access.', 'error');
  }
}

/**
 * Send a background request (history, hand records) only when the socket is
 * open, so opening a tab while offline does not raise an error toast.
 */
export function sendQuietly(message: ClientMessage): void {
  if (useRoom.getState().status === 'open') send(message);
}

export function timeOfDay(t: number, seconds = false): string {
  return new Date(t).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    ...(seconds ? { second: '2-digit' } : {}),
  });
}

/** Stable accent colour for a name, from a small palette of theme-friendly hues. */
const NAME_COLORS = ['text-sky-300', 'text-amber-300', 'text-violet-300', 'text-emerald-300', 'text-rose-300', 'text-cyan-300', 'text-lime-300', 'text-orange-300'];
export function nameColor(id: string): string {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0;
  return NAME_COLORS[Math.abs(h) % NAME_COLORS.length] ?? 'text-ink';
}

export function Avatar({ name, id, className }: { name: string; id: string; className?: string }) {
  return (
    <span
      className={clsx(
        'inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-surface-3 text-xs font-bold uppercase',
        nameColor(id),
        className,
      )}
      aria-hidden="true"
    >
      {name.trim().charAt(0) || '?'}
    </span>
  );
}
