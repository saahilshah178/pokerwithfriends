import { variantRules } from '@pwf/shared';
import type { VariantId, VariantRules } from '@pwf/shared';
import clsx from 'clsx';
import { ArrowRightLeft } from 'lucide-react';

/**
 * The hole cards of a variant drawn as tiny card shapes: cards thrown away are
 * dashed, cards turned face up are white, and a trade-in gets an arrow. Lets
 * players tell the games apart at a glance.
 */
export function VariantCue({ id, className }: { id: VariantId; className?: string }) {
  const r = variantRules(id);
  const thrown = r.discard?.count ?? 0;
  return (
    <span className={clsx('inline-flex shrink-0 items-center gap-[3px]', className)} aria-hidden="true">
      {Array.from({ length: r.holeCards }, (_, i) => (
        <span
          key={i}
          className={clsx(
            'h-[15px] w-[10.5px] rounded-[2.5px] border',
            i >= r.holeCards - thrown
              ? 'border-dashed border-faint/80 bg-transparent'
              : i < r.expose
                ? 'border-white/80 bg-ink'
                : 'border-accent/45 bg-accent/25',
          )}
        />
      ))}
      {r.redraw && <ArrowRightLeft size={11} className="ml-0.5 text-muted" />}
    </span>
  );
}

/** The facts that set a variant apart, a few words each. */
export function variantFacts(r: VariantRules): string[] {
  const facts = [`${r.holeCards} hole cards`];
  if (r.holeUse === 'exactlyTwo') facts.push('Use exactly 2');
  if (r.holeUse === 'upToTwo') facts.push('Use at most 2');
  if (r.discard) facts.push(`Throw ${r.discard.count} away ${r.discard.after === 'flop' ? 'after the flop' : 'before the flop'}`);
  if (r.expose) facts.push(`${r.expose} card face up`);
  if (r.redraw) facts.push('Trade in once');
  if (r.redRiver) facts.push('Red river: one more card');
  if (r.deck === 'short') facts.push('36-card deck');
  if (r.boards === 2) facts.push('Two boards');
  if (r.maxPlayers < 10) facts.push(`Up to ${r.maxPlayers} players`);
  return facts;
}

/**
 * How one game is played: name, tagline, key facts and the full rules. `bare`
 * leaves out the name and tagline, for places that already show them.
 */
export function VariantRulesCard({ id, bare, className }: { id: VariantId; bare?: boolean; className?: string }) {
  const r = variantRules(id);
  return (
    <div className={clsx('min-w-0 text-left', className)}>
      {!bare && (
        <div className="mb-2 flex items-start gap-2.5">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-ink">{r.name}</p>
            <p className="mt-0.5 text-xs text-muted">{r.tagline}</p>
          </div>
          <VariantCue id={id} className="mt-1" />
        </div>
      )}
      <ul className="flex flex-wrap gap-1">
        {variantFacts(r).map((f) => (
          <li key={f} className="rounded-md bg-surface-3/70 px-1.5 py-0.5 text-[11px] font-medium text-muted">
            {f}
          </li>
        ))}
      </ul>
      <VariantRuleList id={id} className="mt-2 space-y-1.5 text-[13px] text-ink/90" />
    </div>
  );
}

/** How a game is played, one short sentence per line. */
export function VariantRuleList({ id, className }: { id: VariantId; className?: string }) {
  return (
    <ul className={clsx('leading-snug', className)}>
      {variantRules(id).rules.map((rule) => (
        <li key={rule} className="relative pl-3.5 before:absolute before:top-[0.55em] before:left-0.5 before:h-1 before:w-1 before:rounded-full before:bg-faint">
          {rule}
        </li>
      ))}
    </ul>
  );
}
