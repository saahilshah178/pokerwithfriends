import { variantRules } from '@pwf/shared';
import type { VariantId } from '@pwf/shared';

/** `settings.variants` that mean plain Texas Hold'em. */
export function isPlainHoldem(variants: readonly VariantId[]): boolean {
  return variants.length === 1 && variants[0] === 'holdem';
}

/** "Omaha", or "Omaha + Big O" for games dealt in turn. */
export function gamesLabel(variants: readonly VariantId[]): string {
  return variants.map((id) => variantRules(id).name).join(' + ');
}

/** Games that use exactly two hole cards (Omaha, Big O) are traditionally played pot-limit. */
export function suggestsPotLimit(variants: readonly VariantId[]): boolean {
  return variants.some((id) => variantRules(id).holeUse === 'exactlyTwo');
}

export function handsText(n: number): string {
  return `${n} hand${n === 1 ? '' : 's'}`;
}
