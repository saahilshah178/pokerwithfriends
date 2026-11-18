import type { Card } from '@pwf/shared';
import clsx from 'clsx';
import { Check, RotateCcw, Volume2, VolumeX } from 'lucide-react';
import type { CSSProperties, ReactNode } from 'react';
import { Modal } from '../components/Modal';
import { PlayingCard } from '../components/PlayingCard';
import { usePrefs } from '../store/prefs';
import type { CardBack, FeltTheme } from '../store/prefs';
import { useUI } from '../store/ui';
import './panels.css';
import { Toggle } from './ui';

const FELTS: { id: FeltTheme; label: string }[] = [
  { id: 'green', label: 'Green' },
  { id: 'blue', label: 'Blue' },
  { id: 'red', label: 'Red' },
  { id: 'purple', label: 'Purple' },
  { id: 'slate', label: 'Slate' },
];

/** Swatch colours for the card backs (approximating PlayingCard's own gradients). */
const BACKS: { id: CardBack; label: string; className: string }[] = [
  { id: 'blue', label: 'Blue', className: 'bg-gradient-to-br from-blue-500 to-blue-900' },
  { id: 'red', label: 'Red', className: 'bg-gradient-to-br from-red-500 to-red-900' },
  { id: 'black', label: 'Black', className: 'bg-gradient-to-br from-slate-600 to-slate-950' },
  { id: 'green', label: 'Green', className: 'bg-gradient-to-br from-emerald-500 to-emerald-900' },
];

const PREVIEW: Card[] = ['As', 'Kh', 'Qd', 'Jc'];

const HOTKEYS: [string, string][] = [
  ['F', 'Fold'],
  ['C', 'Check / call'],
  ['R', 'Raise'],
  ['Enter', 'Confirm'],
  ['T', 'Use a time chip'],
];

/** Per-device display preferences. Rendered by RoomPage while useUI().modal === 'prefs'. */
export function PrefsModal() {
  const closeModal = useUI((s) => s.closeModal);
  const prefs = usePrefs();
  const set = prefs.set;

  return (
    <Modal
      title="Preferences"
      onClose={closeModal}
      size="md"
      footer={
        <>
          <button type="button" className="btn btn-ghost mr-auto" onClick={prefs.reset}>
            <RotateCcw size={14} /> Reset to defaults
          </button>
          <button type="button" className="btn btn-primary" onClick={closeModal}>
            Done
          </button>
        </>
      }
    >
      <p className="mb-5 text-xs text-muted">These only change how the game looks and sounds on this device.</p>

      <Group title="Table">
        <span className="label">Felt colour</span>
        <div className="flex flex-wrap gap-2.5" role="radiogroup" aria-label="Felt colour">
          {FELTS.map((f) => (
            <button
              key={f.id}
              type="button"
              role="radio"
              aria-checked={prefs.felt === f.id}
              aria-label={f.label}
              title={f.label}
              data-felt={f.id}
              onClick={() => set({ felt: f.id })}
              className={clsx(
                'pwf-felt-swatch relative h-11 w-14 rounded-xl transition',
                prefs.felt === f.id ? 'ring-2 ring-accent ring-offset-2 ring-offset-surface' : 'opacity-80 hover:opacity-100',
              )}
            >
              {prefs.felt === f.id && <Check size={16} className="absolute inset-0 m-auto text-white drop-shadow" />}
            </button>
          ))}
        </div>

        <span className="label mt-4">Card back</span>
        <div className="flex flex-wrap items-center gap-2.5" role="radiogroup" aria-label="Card back">
          {BACKS.map((b) => (
            <button
              key={b.id}
              type="button"
              role="radio"
              aria-checked={prefs.cardBack === b.id}
              aria-label={b.label}
              title={b.label}
              onClick={() => set({ cardBack: b.id })}
              className={clsx(
                'relative h-[46px] w-[33px] rounded-[5px] shadow-[inset_0_0_0_2px_rgb(255_255_255/0.75)] transition',
                b.className,
                prefs.cardBack === b.id ? 'ring-2 ring-accent ring-offset-2 ring-offset-surface' : 'opacity-75 hover:opacity-100',
              )}
            >
              {prefs.cardBack === b.id && <Check size={14} className="absolute inset-0 m-auto text-white drop-shadow" />}
            </button>
          ))}
        </div>

        <div className="mt-4 divide-y divide-line/60 border-t border-line/60">
          <Toggle
            label="Four-colour deck"
            help="Clubs green and diamonds blue, so suits are easier to tell apart."
            checked={prefs.fourColorDeck}
            onChange={(v) => set({ fourColorDeck: v })}
          />
        </div>
        <div className="mt-1 flex items-center justify-center gap-2 rounded-xl py-4" data-felt={prefs.felt}>
          <div className="pwf-felt-swatch flex items-center gap-2 rounded-2xl px-5 py-3.5">
            {PREVIEW.map((c) => (
              <PlayingCard key={c} card={c} size="md" />
            ))}
            <PlayingCard card={null} size="md" />
          </div>
        </div>
      </Group>

      <Group title="Sound">
        <Toggle label="Sound effects" checked={prefs.sound} onChange={(v) => set({ sound: v })} />
        <div className={clsx('flex items-center gap-3 pb-1 pt-1', !prefs.sound && 'opacity-50')}>
          <button
            type="button"
            className="btn-icon shrink-0"
            disabled={!prefs.sound}
            aria-label={prefs.volume === 0 ? 'Unmute' : 'Mute'}
            onClick={() => set({ volume: prefs.volume === 0 ? 0.6 : 0 })}
          >
            {prefs.volume === 0 ? <VolumeX size={18} /> : <Volume2 size={18} />}
          </button>
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={prefs.volume}
            disabled={!prefs.sound}
            aria-label="Volume"
            className="pwf-range"
            style={{ '--fill': `${Math.round(prefs.volume * 100)}%` } as CSSProperties}
            onChange={(e) => set({ volume: Number(e.target.value) })}
          />
          <span className="w-10 shrink-0 text-right text-xs tabular-nums text-muted">{Math.round(prefs.volume * 100)}%</span>
        </div>
        <div className="divide-y divide-line/60">
          <Toggle
            label="Alert me on my turn"
            help="Plays a sound and flashes the browser tab when it is your turn."
            checked={prefs.turnAlert}
            onChange={(v) => set({ turnAlert: v })}
          />
        </div>
      </Group>

      <Group title="Display">
        <div className="divide-y divide-line/60">
          <Toggle
            label="Show amounts in big blinds"
            help="Bets and stacks as 12.5 BB instead of chips."
            checked={prefs.showBB}
            onChange={(v) => set({ showBB: v })}
          />
          <Toggle
            label="Hand strength hint"
            help="Shows the name of your current hand, like “Two Pair”, next to your cards."
            checked={prefs.showHandStrength}
            onChange={(v) => set({ showHandStrength: v })}
          />
          <Toggle label="Animations" help="Card dealing and chip movement." checked={prefs.animations} onChange={(v) => set({ animations: v })} />
        </div>
      </Group>

      <Group title="Keyboard" last>
        <Toggle label="Keyboard shortcuts" checked={prefs.hotkeys} onChange={(v) => set({ hotkeys: v })} />
        <ul className={clsx('mt-1 grid grid-cols-1 gap-x-6 gap-y-1.5 rounded-lg bg-surface-2/60 p-3 sm:grid-cols-2', !prefs.hotkeys && 'opacity-50')}>
          {HOTKEYS.map(([key, label]) => (
            <li key={key} className="flex items-center justify-between gap-3 text-sm">
              <span className="text-muted">{label}</span>
              <span className="kbd text-[11px]">{key}</span>
            </li>
          ))}
        </ul>
      </Group>
    </Modal>
  );
}

function Group({ title, children, last }: { title: string; children: ReactNode; last?: boolean }) {
  return (
    <section className={clsx(!last && 'mb-6')}>
      <h3 className="mb-2 border-b border-line pb-1.5 text-sm font-semibold">{title}</h3>
      {children}
    </section>
  );
}
