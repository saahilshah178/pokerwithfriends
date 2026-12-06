import { VARIANT_LIST, variantRules } from '@pwf/shared';
import type { VariantId } from '@pwf/shared';
import clsx from 'clsx';
import { ChevronDown } from 'lucide-react';
import { useId, useState } from 'react';
import { Segmented } from '../panels/ui';
import { VariantCue, VariantRulesCard } from './VariantRules';

/**
 * Choose the game, or several games dealt in turn. In "Mix" mode games are
 * added in the order they are tapped, which is the order they are dealt.
 * Every row shows the game's tagline; its full rules open in place.
 * `readOnly` lists only the chosen games, for players who cannot change them.
 */
export function VariantPicker({
  value,
  onChange,
  readOnly,
  className,
}: {
  value: VariantId[];
  onChange?: (value: VariantId[]) => void;
  readOnly?: boolean;
  className?: string;
}) {
  const [mix, setMix] = useState(value.length > 1);
  const [open, setOpen] = useState<VariantId | null>(null);
  const uid = useId();
  const multi = mix || value.length > 1;

  const pick = (id: VariantId) => {
    if (!onChange) return;
    if (!multi) onChange([id]);
    else if (!value.includes(id)) onChange([...value, id]);
    // Never leave the table with no game at all.
    else if (value.length > 1) onChange(value.filter((v) => v !== id));
  };

  const rows = readOnly ? value.map(variantRules) : VARIANT_LIST;

  return (
    <div className={className}>
      {!readOnly && (
        <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <Segmented<'one' | 'mix'>
            size="sm"
            className="!w-[13rem] shrink-0"
            ariaLabel="One game or several in turn"
            value={multi ? 'mix' : 'one'}
            onChange={(m) => {
              setMix(m === 'mix');
              if (m === 'one' && value.length > 1) onChange?.(value.slice(0, 1));
            }}
            options={[
              { value: 'one', label: 'One game' },
              { value: 'mix', label: 'Mix games' },
            ]}
          />
          <p className="min-w-0 flex-1 basis-48 text-xs text-faint">
            {multi ? 'Tap games in the order to deal them. Each hand is the next one in turn.' : 'Tap “Rules” to see how a game is played.'}
          </p>
        </div>
      )}
      <ul className="divide-y divide-line/60 overflow-hidden rounded-lg border border-line bg-surface" aria-label="Games">
        {rows.map((r) => {
          const order = value.indexOf(r.id);
          const chosen = order >= 0;
          const expanded = open === r.id;
          const rulesId = `${uid}-${r.id}`;
          return (
            <li key={r.id} className={clsx(chosen && !readOnly && 'bg-accent/[0.07]')}>
              <div className="flex items-stretch">
                <button
                  type="button"
                  className={clsx(
                    'flex min-w-0 flex-1 items-center gap-3 py-2.5 pl-3 pr-2 text-left',
                    !readOnly && 'hover:bg-surface-2/60',
                  )}
                  aria-pressed={readOnly ? undefined : chosen}
                  aria-expanded={readOnly ? expanded : undefined}
                  aria-controls={readOnly ? rulesId : undefined}
                  onClick={() => (readOnly ? setOpen(expanded ? null : r.id) : pick(r.id))}
                >
                  {!readOnly && <Mark multi={multi} chosen={chosen} order={order + 1} />}
                  {readOnly && value.length > 1 && <Mark multi chosen order={order + 1} />}
                  <span className="min-w-0 flex-1">
                    <span className={clsx('block text-sm font-semibold', chosen || readOnly ? 'text-ink' : 'text-ink/90')}>{r.name}</span>
                    <span className="mt-0.5 block text-xs leading-snug text-muted">{r.tagline}</span>
                  </span>
                  <VariantCue id={r.id} />
                </button>
                {readOnly ? (
                  <span className="flex items-center pr-3 text-faint">
                    <ChevronDown size={15} className={clsx('transition-transform', expanded && 'rotate-180')} />
                  </span>
                ) : (
                  <button
                    type="button"
                    className="flex shrink-0 items-center gap-0.5 px-3 text-xs font-medium text-muted hover:text-ink"
                    aria-expanded={expanded}
                    aria-controls={rulesId}
                    aria-label={`Rules of ${r.name}`}
                    onClick={() => setOpen(expanded ? null : r.id)}
                  >
                    Rules
                    <ChevronDown size={14} className={clsx('transition-transform', expanded && 'rotate-180')} />
                  </button>
                )}
              </div>
              {expanded && (
                <div id={rulesId} className="border-t border-line/60 bg-bg/40 px-3 pt-2.5 pb-3">
                  <VariantRulesCard id={r.id} bare />
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Radio dot for one game; the deal order for several. */
function Mark({ multi, chosen, order }: { multi: boolean; chosen: boolean; order: number }) {
  if (multi) {
    return (
      <span
        className={clsx(
          'flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-[5px] border text-[10.5px] font-bold tabular-nums',
          chosen ? 'border-accent-strong bg-accent-strong text-accent-ink' : 'border-line bg-bg',
        )}
      >
        {chosen ? order : ''}
      </span>
    );
  }
  return (
    <span
      className={clsx(
        'flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full border',
        chosen ? 'border-accent-strong' : 'border-line bg-bg',
      )}
    >
      {chosen && <span className="h-2 w-2 rounded-full bg-accent-strong" />}
    </span>
  );
}
