import type { Card, Suit } from '@pwf/shared';
import clsx from 'clsx';
import { usePrefs } from '../store/prefs';
import type { CardBack } from '../store/prefs';

export type CardSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl';

const WIDTH: Record<CardSize, number> = { xs: 26, sm: 34, md: 46, lg: 60, xl: 78 };

/** Each suit is drawn from a few simple filled shapes on a 24×24 grid. */
const SUIT_PATHS: Record<Suit, string[]> = {
  h: [
    'M12 21.2 10.6 19.9C5.4 15.2 2 12.1 2 8.3 2 5.2 4.4 2.8 7.4 2.8c1.8 0 3.5.8 4.6 2.2 1.1-1.4 2.8-2.2 4.6-2.2 3 0 5.4 2.4 5.4 5.5 0 3.8-3.4 6.9-8.6 11.6L12 21.2z',
  ],
  d: ['M12 1.8 19.6 12 12 22.2 4.4 12z'],
  s: [
    'M12 2C10 5.4 3 9 3 13.9c0 2.8 2.1 4.6 4.5 4.6 1.8 0 3.2-.9 3.9-2.3h1.2c.7 1.4 2.1 2.3 3.9 2.3 2.4 0 4.5-1.8 4.5-4.6C21 9 14 5.4 12 2z',
    'M11.2 15.4c-.2 2.6-1.1 4.4-2.7 6.2h7c-1.6-1.8-2.5-3.6-2.7-6.2z',
  ],
  c: [
    'M12 2.6a4.4 4.4 0 1 0 0 8.8 4.4 4.4 0 1 0 0-8.8z',
    'M6.9 9.2a4.4 4.4 0 1 0 0 8.8 4.4 4.4 0 1 0 0-8.8z',
    'M17.1 9.2a4.4 4.4 0 1 0 0 8.8 4.4 4.4 0 1 0 0-8.8z',
    'M9.6 9.5h4.8l.6 4.6H9z',
    'M11.2 13c-.2 3.6-1.1 6.2-2.8 8.6h7.2c-1.7-2.4-2.6-5-2.8-8.6z',
  ],
};

const TWO_COLOR: Record<Suit, string> = { s: '#161b22', c: '#161b22', h: '#d92d3a', d: '#d92d3a' };
const FOUR_COLOR: Record<Suit, string> = { s: '#161b22', h: '#d92d3a', d: '#1f6feb', c: '#178a4c' };

const BACK: Record<CardBack, [string, string]> = {
  blue: ['#2f6fd6', '#17408f'],
  red: ['#d2434f', '#8a1d2a'],
  black: ['#3a4250', '#161b22'],
  green: ['#2f9e6d', '#14553a'],
};

const SUIT_NAME: Record<Suit, string> = { s: 'spades', h: 'hearts', d: 'diamonds', c: 'clubs' };

export function SuitIcon({ suit, size, color }: { suit: Suit; size: number; color?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" style={{ display: 'block' }}>
      {SUIT_PATHS[suit].map((d) => (
        <path key={d} d={d} fill={color ?? 'currentColor'} />
      ))}
    </svg>
  );
}

export interface PlayingCardProps {
  /** null renders the card face down. */
  card: Card | null;
  size?: CardSize;
  /** Faded: folded hands and cards that are not part of the winning five. */
  dimmed?: boolean;
  /** Gold outline and a slight lift, for winning cards. */
  highlight?: boolean;
  className?: string;
}

/** A single playing card. Follows the deck colours and card back chosen in preferences. */
export function PlayingCard({ card, size = 'md', dimmed, highlight, className }: PlayingCardProps) {
  const fourColor = usePrefs((p) => p.fourColorDeck);
  const cardBack = usePrefs((p) => p.cardBack);
  const width = WIDTH[size];
  const height = Math.round(width * 1.4);
  const base = clsx(
    'relative shrink-0 select-none overflow-hidden transition duration-200',
    dimmed && 'opacity-45 saturate-50',
    highlight && '-translate-y-1',
    className,
  );
  const style = { width, height, borderRadius: Math.max(3, width * 0.12) };
  // The highlight ring is part of the shadow, so it is not lost under the card's own shadow.
  const ring = highlight ? `0 0 0 2px var(--color-gold), 0 0 14px rgb(246 196 83 / 0.55), ` : '';

  if (!card) {
    const [hi, lo] = BACK[cardBack];
    return (
      <div
        className={base}
        style={{
          ...style,
          background: `repeating-linear-gradient(45deg, rgb(255 255 255 / 0.1) 0 3px, transparent 3px 7px), linear-gradient(145deg, ${hi}, ${lo})`,
          boxShadow: `${ring}inset 0 0 0 2px rgb(255 255 255 / 0.75), 0 2px 6px rgb(0 0 0 / 0.45)`,
        }}
        role="img"
        aria-label="Face-down card"
      />
    );
  }

  const rank = card[0] === 'T' ? '10' : card[0];
  const suit = card[1] as Suit;
  const color = (fourColor ? FOUR_COLOR : TWO_COLOR)[suit];

  return (
    <div
      className={base}
      style={{
        ...style,
        color,
        background: 'linear-gradient(160deg, #ffffff, #e9edf2)',
        boxShadow: `${ring}0 2px 6px rgb(0 0 0 / 0.45)`,
      }}
      role="img"
      aria-label={`${rank} of ${SUIT_NAME[suit]}`}
    >
      <div
        className="absolute flex flex-col items-center font-bold leading-none"
        style={{ top: width * 0.07, left: width * 0.09, fontSize: width * 0.42, letterSpacing: rank === '10' ? '-0.08em' : 0 }}
      >
        <span>{rank}</span>
        <span style={{ marginTop: width * 0.04 }}>
          <SuitIcon suit={suit} size={width * 0.3} />
        </span>
      </div>
      <div className="absolute" style={{ right: width * 0.08, bottom: width * 0.08 }}>
        <SuitIcon suit={suit} size={width * 0.52} />
      </div>
    </div>
  );
}
