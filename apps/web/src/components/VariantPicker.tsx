import { VARIANT_LIST, variantRules } from '@pwf/shared';
import type { VariantId } from '@pwf/shared';
import clsx from 'clsx';
import { useState } from 'react';
import { Segmented } from '../panels/ui';
import { VariantCue, VariantRuleList } from './VariantRules';

/**
 * Choose the game, or several games dealt in turn. Every game is listed with
 * how it is played, so nobody has to pick one to find out what it is. In "Mix"
 * mode games are added in the order they are tapped, which is the order they
 * are dealt.
 *
 * `readOnly` lists only the chosen games, for players who cannot change them.
 * `modes={false}` leaves out the one-or-several switch (one game only), and
 * `hide` leaves games out of the list.
 */
export function VariantPicker({
  value,
  onChange,
  readOnly,
  modes = true,
  hide,
  className,
  listClassName = 'max-h-[min(70dvh,34rem)]',
}: {
  value: VariantId[];
  onChange?: (value: VariantId[]) => void;
  readOnly?: boolean;
  modes?: boolean;
  hide?: readonly VariantId[];
  className?: string;
  /** Height limit of the list, which scrolls inside it. */
  listClassName?: string;
}) {
  const [mix, setMix] = useState(value.length > 1);
  const multi = modes && (mix || value.length > 1);

  const pick = (id: VariantId) => {
    if (!onChange) return;
    if (!multi) onChange([id]);
    else if (!value.includes(id)) onChange([...value, id]);
    // Never leave the table with no game at all.
    else if (value.length > 1) onChange(value.filter((v) => v !== id));
  };

  const rows = readOnly ? value.map(variantRules) : VARIANT_LIST.filter((r) => !hide?.includes(r.id));

  return (
    <div className={className}>
      {!readOnly && modes && (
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
            {multi ? 'Tap games in the order to deal them. Each hand is the next one in turn.' : 'Every game says how it is played. Scroll for more.'}
          </p>
        </div>
      )}
      <ul
        className={clsx('divide-y divide-line/60 rounded-lg border border-line bg-surface', readOnly ? 'overflow-hidden' : ['overflow-y-auto', listClassName])}
        aria-label="Games"
      >
        {rows.map((r) => {
          const order = value.indexOf(r.id);
          const chosen = order >= 0;
          const marked = !readOnly || value.length > 1;
          const head = (
            <>
              {!readOnly && <Mark multi={multi} chosen={chosen} order={order + 1} />}
              {readOnly && value.length > 1 && <Mark multi chosen order={order + 1} />}
              <span className="min-w-0 flex-1">
                <span className={clsx('block text-sm font-semibold', chosen || readOnly ? 'text-ink' : 'text-ink/90')}>{r.name}</span>
                <span className="mt-0.5 block text-xs leading-snug text-muted">{r.tagline}</span>
              </span>
              <VariantCue id={r.id} />
            </>
          );
          return (
            <li key={r.id} className={clsx(chosen && !readOnly && 'bg-accent/[0.07]', !readOnly && !chosen && 'hover:bg-surface-2/60')}>
              {readOnly ? (
                <div className="flex items-center gap-3 px-3 pt-2.5">{head}</div>
              ) : (
                <button type="button" className="flex w-full items-center gap-3 px-3 pt-2.5 text-left" aria-pressed={chosen} onClick={() => pick(r.id)}>
                  {head}
                </button>
              )}
              {/* The explanation is part of the row: tapping it picks the game too. */}
              <div className={clsx('pt-1.5 pr-3 pb-3', marked ? 'pl-[2.625rem]' : 'pl-3', !readOnly && 'cursor-pointer')} onClick={readOnly ? undefined : () => pick(r.id)}>
                <VariantRuleList id={r.id} className="space-y-1 text-[12.5px] text-ink/75" />
              </div>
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
