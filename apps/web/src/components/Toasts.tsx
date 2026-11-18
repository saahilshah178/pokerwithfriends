import clsx from 'clsx';
import { useRoom } from '../store/room';

export function Toasts() {
  const toasts = useRoom((s) => s.toasts);
  const dismiss = useRoom((s) => s.dismissToast);
  if (toasts.length === 0) return null;
  return (
    <div className="pointer-events-none fixed inset-x-0 top-14 z-[60] flex flex-col items-center gap-2 px-4">
      {toasts.map((toast) => (
        <button
          key={toast.id}
          type="button"
          onClick={() => dismiss(toast.id)}
          className={clsx(
            'pointer-events-auto max-w-md rounded-lg border px-4 py-2 text-sm shadow-pop animate-pop-in',
            toast.kind === 'error' && 'border-danger/50 bg-danger/15 text-ink',
            toast.kind === 'success' && 'border-accent/50 bg-accent/15 text-ink',
            toast.kind === 'info' && 'border-line bg-surface-2 text-ink',
          )}
        >
          {toast.text}
        </button>
      ))}
    </div>
  );
}
