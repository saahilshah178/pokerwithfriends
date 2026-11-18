import type { Card, Suit } from '@pwf/shared';
import clsx from 'clsx';
import { usePrefs } from '../store/prefs';
import type { CardBack } from '../store/prefs';

export type CardSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl';

const WIDTH: Record<CardSize, number> = { xs: 26, sm: 34, md: 46, lg: 60, xl: 78 };

const SUIT_PATH: Record<Suit, string> = {
  h: 'M12 21s-7.5-4.6-9.6-9.4C.9 8 3 4.5 6.6 4.5c2 0 3.6 1 5.4 3 1.8-2 3.4-3 5.4-3 3.6 0 5.7 3.5 4.2 7.1C19.5 16.4 12 21 12 21z',
  d: 'M12 2.5 20 12l-8 9.5L4 12z',
  s: 'M12 2.5c2.6 3.6 8.5 6.6 8.5 11.1 0 2.6-2 4.4-4.3 4.4-1.3 0-2.4-.5-3.2-1.4.2 1.8.9 3.3 2.4 4.9H8.6c1.5-1.6 2.2-3.1 2.4-4.9-.8.9-1.9 1.4-3.2 1.4-2.3 0-4.3-1.8-4.3-4.4C3.5 9.1 9.4 6.1 12 2.5z',
  c: 'M12 2.8a4.1 4.1 0 0 1 3.5 6.3 4.1 4.1 0 1 1-2.6 7.3c.2 1.8.9 3.4 2.3 5.1H8.8c1.4-1.7 2.1-3.3 2.3-5.1a4.1 4.1 0 1 1-2.6-7.3A4.1 4.1 0 0 1 12 2.8z',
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
      <path d={SUIT_PATH[suit]} fill={color ?? 'currentColor'} />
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
    highlight && '-translate-y-1 ring-2 ring-gold',
    className,
  );
  const style = { width, height, borderRadius: Math.max(3, width * 0.12) };

  if (!card) {
    const [hi, lo] = BACK[cardBack];
    return (
      <div
        className={base}
        style={{
          ...style,
          background: `repeating-linear-gradient(45deg, rgb(255 255 255 / 0.1) 0 3px, transparent 3px 7px), linear-gradient(145deg, ${hi}, ${lo})`,
          boxShadow: 'inset 0 0 0 2px rgb(255 255 255 / 0.75), 0 2px 6px rgb(0 0 0 / 0.45)',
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
        boxShadow: '0 2px 6px rgb(0 0 0 / 0.45)',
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
