import type { Card, Suit } from '@pwf/shared';
import clsx from 'clsx';
import { Fragment } from 'react';
import { SuitIcon } from '../components/PlayingCard';
import { usePrefs } from '../store/prefs';

/** Cards as the server writes them in log text: rank then suit symbol, e.g. "A♠" or "10♥". */
const TOKEN = /(10|[2-9TJQKA])([♠♥♦♣])/g;
const SUIT_OF: Record<string, Suit> = { '♠': 's', '♥': 'h', '♦': 'd', '♣': 'c' };

function suitClass(suit: Suit, fourColor: boolean): string {
  if (suit === 'h') return 'text-rose-400';
  if (suit === 'd') return fourColor ? 'text-sky-400' : 'text-rose-400';
  if (suit === 'c') return fourColor ? 'text-emerald-400' : 'text-ink';
  return 'text-ink';
}

/** A card written inline in text, e.g. "A♠", in deck colours on a dark background. */
export function InlineCard({ card }: { card: Card }) {
  const fourColor = usePrefs((p) => p.fourColorDeck);
  const suit = card[1] as Suit;
  return (
    <span
      className={clsx(
        'mx-[1px] inline-flex items-center rounded bg-surface-3 px-1 align-[-1px] text-[0.92em] font-bold leading-[1.35]',
        suitClass(suit, fourColor),
      )}
    >
      {card[0] === 'T' ? '10' : card[0]}
      <SuitIcon suit={suit} size={10} />
    </span>
  );
}

/** Renders text, turning cards such as "A♠" or "10♥" into inline cards. */
export function CardText({ text }: { text: string }) {
  const parts: { card: boolean; value: string }[] = [];
  let last = 0;
  for (const match of text.matchAll(TOKEN)) {
    const index = match.index ?? 0;
    if (index > last) parts.push({ card: false, value: text.slice(last, index) });
    const rank = match[1] === '10' ? 'T' : match[1]!;
    parts.push({ card: true, value: `${rank}${SUIT_OF[match[2]!]}` });
    last = index + match[0].length;
  }
  if (last < text.length) parts.push({ card: false, value: text.slice(last) });
  return (
    <>
      {parts.map((part, i) =>
        part.card ? <InlineCard key={i} card={part.value as Card} /> : <Fragment key={i}>{part.value}</Fragment>,
      )}
    </>
  );
}
