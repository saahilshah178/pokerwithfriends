// Evaluation per variant: many cards, short deck, exactly-two (Omaha, Big O), up-to-two (Lazy Pineapple).
import { describe, expect, it } from 'vitest';
import { cardRank, cardSuit, rankValue, type Card } from '../cards';
import { seededRandomInt, shuffleDeck } from './deck';
import {
  HandCategory,
  cardCode,
  compareHands,
  describeVariantHand,
  evaluateHand,
  evaluateVariantHand,
  valueCategory,
  variantEvaluator,
  variantHandValue,
} from './evaluator';

const h = (s: string) => s.split(' ').filter(Boolean) as Card[];

// ── Brute force reference (independent of the engine) ──

/** [category, ...significant ranks] of exactly five cards; `short` applies short-deck straights. */
function slowFive(cards: Card[], short = false): number[] {
  const ranks = cards.map((c) => rankValue(cardRank(c)) - 2).sort((a, b) => b - a);
  const suits = cards.map(cardSuit);
  const flush = suits.every((s) => s === suits[0]);
  const uniq = [...new Set(ranks)];
  let straightTop = -1;
  if (uniq.length === 5) {
    if (ranks[0]! - ranks[4]! === 4) straightTop = ranks[0]!;
    else if (!short && ranks.join(',') === '12,3,2,1,0') straightTop = 3;
    else if (short && ranks.join(',') === '12,7,6,5,4') straightTop = 7;
  }
  const counts = new Map<number, number>();
  for (const r of ranks) counts.set(r, (counts.get(r) ?? 0) + 1);
  const groups = [...counts.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0]);
  const shape = groups.map((g) => g[1]).join('');
  const byGroup = groups.map((g) => g[0]);
  if (straightTop >= 0 && flush) return [8, straightTop];
  if (shape === '41') return [7, ...byGroup];
  if (shape === '32') return [6, ...byGroup];
  if (flush) return [5, ...ranks];
  if (straightTop >= 0) return [4, straightTop];
  if (shape === '311') return [3, ...byGroup];
  if (shape === '221') return [2, ...byGroup];
  if (shape === '2111') return [1, ...byGroup];
  return [0, ...ranks];
}

/** Encodes in the engine's layout; short-deck values carry the short-deck order (flush over full house) in bits 24+. */
function encode(t: number[], short: boolean): number {
  let v = t[0]! << 20;
  for (let i = 1; i < t.length; i++) v |= t[i]! << (16 - 4 * (i - 1));
  return short ? ([0, 1, 2, 3, 4, 6, 5, 7, 8][t[0]!]! << 24) | v : v;
}

function subsetsOf<T>(arr: readonly T[], k: number): T[][] {
  const out: T[][] = [];
  const rec = (from: number, acc: T[]) => {
    if (acc.length === k) out.push(acc);
    else for (let i = from; i < arr.length; i++) rec(i + 1, [...acc, arr[i]!]);
  };
  rec(0, []);
  return out;
}

function slowBest(cards: Card[], short = false): number {
  let best = -1;
  for (const five of subsetsOf(cards, 5)) best = Math.max(best, encode(slowFive(five, short), short));
  return best;
}

describe('many cards', () => {
  it('8 to 10 cards match brute force', () => {
    const rnd = seededRandomInt(2024);
    for (let i = 0; i < 1500; i++) {
      const cards = shuffleDeck(rnd).slice(0, 8 + (i % 3));
      const e = evaluateHand(cards);
      expect(e.value).toBe(slowBest(cards));
      expect(slowBest(e.cards)).toBe(e.value);
    }
  });

  it('two flush suits: the better flush, with its own cards', () => {
    const two = evaluateHand(h('Ah Kh Qh 3h 2h As Ks Qs Js 9s'));
    expect(two.description).toBe('Flush, Ace high');
    expect(two.cards.sort()).toEqual(h('As Ks Qs Js 9s').sort());
    const sf = evaluateHand(h('Ah Kh Qh 3h 2h 5s 6s 7s 8s 9s'));
    expect(sf.description).toBe('Straight Flush, Nine high');
    expect(sf.cards.sort()).toEqual(h('5s 6s 7s 8s 9s').sort());
  });
});

describe('short deck', () => {
  const sd = (s: string) => evaluateHand(h(s), 'short');

  it('A-6-7-8-9 is the lowest straight, described and highlighted right', () => {
    const e = sd('As 6d 7c 8h 9s Kd Kc');
    expect(e.category).toBe(HandCategory.Straight);
    expect(e.description).toBe('Straight, Nine high');
    expect(e.cards.sort()).toEqual(h('As 6d 7c 8h 9s').sort());
    expect(evaluateHand(h('As 6d 7c 8h 9s Kd Kc')).description).toBe('Pair of Kings'); // not a straight with 52 cards
    expect(sd('6d 7c 8h 9s Td').value).toBeGreaterThan(e.value);
    expect(sd('As 6s 7s 8s 9s').description).toBe('Straight Flush, Nine high');
    expect(sd('As 6s 7s 8s 9s').value).toBeGreaterThan(sd('Ad Ah Ac As Ks').value);
  });

  it('a flush beats a full house; a straight still beats three of a kind', () => {
    const flush = sd('Ah Jh 9h 7h 6h');
    const boat = sd('Ks Kd Kc Qs Qd');
    expect(flush.category).toBe(HandCategory.Flush);
    expect(boat.category).toBe(HandCategory.FullHouse);
    expect(boat.description).toBe('Full House, Kings full of Queens');
    expect(compareHands(flush, boat)).toBeGreaterThan(0);
    expect(compareHands(evaluateHand(h('Ah Jh 9h 7h 6h')), evaluateHand(h('Ks Kd Kc Qs Qd')))).toBeLessThan(0);
    // Seven cards holding both a flush and a full house make a flush.
    const both = sd('Ah Jh 9h 7h 6h Ac Ad');
    expect(both.description).toBe('Flush, Ace high');
    expect(both.cards.every((c) => c[1] === 'h')).toBe(true);
    expect(sd('9c Tc Jd Qh Ks').value).toBeGreaterThan(sd('Ac Ad Ah 7c 9d').value);
    expect(sd('Ac Ad Ah As 6d').value).toBeGreaterThan(flush.value);
    expect(sd('Ac Ad Ah As 6d').category).toBe(HandCategory.FourOfAKind);
  });

  it('matches brute force on random short-deck hands', () => {
    const rnd = seededRandomInt(36);
    for (let i = 0; i < 4000; i++) {
      const cards = shuffleDeck(rnd, 'short').slice(0, 5 + (i % 4));
      const e = evaluateHand(cards, 'short');
      expect(e.value).toBe(slowBest(cards, true));
      expect(slowBest(e.cards, true)).toBe(e.value);
      expect(valueCategory(e.value)).toBe(e.category);
    }
  });
});

describe('variant hands', () => {
  it('Omaha: a four-flush on the board with one suited hole card is no flush', () => {
    const one = evaluateVariantHand('omaha', h('Ah Kc 7d 2s'), h('Qh Jh 8h 3h 4c'))!;
    expect(one.category).not.toBe(HandCategory.Flush);
    expect(one.description).toBe('High Card, Ace');
    expect(evaluateVariantHand('holdem', h('Ah Kc'), h('Qh Jh 8h 3h 4c'))!.description).toBe('Flush, Ace high');
    const two = evaluateVariantHand('omaha', h('Ah 2h Kc Kd'), h('Qh Jh 8h 3h 4c'))!;
    expect(two.description).toBe('Flush, Ace high');
    expect(two.cards.sort()).toEqual(h('Ah 2h Qh Jh 8h').sort());
  });

  it('Omaha: four to a straight on the board needs two hole cards', () => {
    expect(evaluateVariantHand('omaha', h('Tc 2d 2c 3s'), h('9h 8d 7s 6c Kd'))!.description).toBe('Pair of Twos');
    expect(evaluateVariantHand('omaha', h('Tc 5d 2c 3s'), h('9h 8d 7s 6c Kd'))!.description).toBe('High Card, King');
    expect(evaluateVariantHand('holdem', h('Tc 5d'), h('9h 8d 7s 6c Kd'))!.description).toBe('Straight, Ten high');
    expect(evaluateVariantHand('omaha', h('Tc 6s 2c 3s'), h('9h 8d 7s 6c Kd'))!.description).toBe('Straight, Ten high');
    expect(evaluateVariantHand('omaha', h('Tc Jd 2c 3s'), h('9h 8d 7s 6c Kd'))!.description).toBe('Straight, Jack high');
  });

  it('Omaha: board trips', () => {
    expect(evaluateVariantHand('omaha', h('Ks Kd 2c 3c'), h('7s 7d 7h Qc Jd'))!.description).toBe('Full House, Sevens full of Kings');
    expect(evaluateVariantHand('omaha', h('7c Kd 2c 3c'), h('7s 7d 7h Qc Jd'))!.description).toBe('Four of a Kind, Sevens');
    expect(evaluateVariantHand('omaha', h('7c 2d 2c 3c'), h('7s 7d 2h Qc Jd'))!.description).toBe('Full House, Sevens full of Twos');
    expect(evaluateVariantHand('omaha', h('Ac Kd 2c 3c'), h('7s 7d 7h Qc Jd'))!.description).toBe('Three of a Kind, Sevens');
  });

  it('Omaha and Big O name no hand before the flop', () => {
    expect(evaluateVariantHand('omaha', h('As Ad Ks Kd'), [])).toBeNull();
    expect(evaluateVariantHand('bigO', h('As Ad Ks Kd Qs'), [])).toBeNull();
    expect(describeVariantHand('omaha', h('As Ad Ks Kd'), [])).toBeNull();
    expect(variantHandValue('omaha', h('As Ad Ks Kd'), [])).toBe(-1);
  });

  it('Omaha and Big O match brute force over every 2+3 combination', () => {
    const rnd = seededRandomInt(5);
    for (let i = 0; i < 1000; i++) {
      const variant = i % 2 ? 'omaha' : 'bigO';
      const nh = variant === 'omaha' ? 4 : 5;
      const nb = 3 + (i % 3);
      const deck = shuffleDeck(rnd);
      const hole = deck.slice(0, nh);
      const board = deck.slice(nh, nh + nb);
      let slow = -1;
      for (const two of subsetsOf(hole, 2)) for (const three of subsetsOf(board, 3)) slow = Math.max(slow, slowBest([...two, ...three]));
      const e = evaluateVariantHand(variant, hole, board)!;
      expect(e.value).toBe(slow);
      expect(e.cards.filter((c) => hole.includes(c))).toHaveLength(2);
      expect(e.cards.filter((c) => board.includes(c))).toHaveLength(3);
      expect(variantHandValue(variant, hole, board)).toBe(slow);
    }
  });

  it('Lazy Pineapple: at most two of the three hole cards', () => {
    // Three spades in hand, three on the board: a flush with two of each.
    const e = evaluateVariantHand('lazyPineapple', h('As Ks Qs'), h('2s 3s 9s Td 4c'))!;
    expect(e.description).toBe('Flush, Ace high');
    expect(e.cards.filter((c) => h('As Ks Qs').includes(c))).toHaveLength(2);
    // Two spades on the board: no flush, where "any" (Crazy Pineapple) would have one.
    expect(evaluateVariantHand('lazyPineapple', h('As Ks Qs'), h('2s 3s 9d Td 4c'))!.category).not.toBe(HandCategory.Flush);
    expect(evaluateVariantHand('crazyPineapple', h('As Ks Qs'), h('2s 3s 9d Td 4c'))!.description).toBe('Flush, Ace high');
    // Three to a straight in hand cannot all play.
    expect(evaluateVariantHand('lazyPineapple', h('8c 9c Tc'), h('Jh Kd 2s 3c 4d'))!.description).toBe('High Card, King');
    expect(evaluateVariantHand('crazyPineapple', h('8c 9c Tc'), h('Jh Qd 2s 3c 4d'))!.description).toBe('Straight, Queen high');
    expect(evaluateVariantHand('lazyPineapple', h('8c 9c Tc'), h('Jh Qd 2s 3c 4d'))!.description).toBe('High Card, Queen');
    // The board alone may play.
    expect(evaluateVariantHand('lazyPineapple', h('2c 3d 4h'), h('Ts Js Qs Ks As'))!.description).toBe('Royal Flush');
    const rnd = seededRandomInt(9);
    for (let i = 0; i < 1000; i++) {
      const deck = shuffleDeck(rnd);
      const hole = deck.slice(0, 3);
      const board = deck.slice(3, 6 + (i % 3));
      let slow = -1;
      for (const two of subsetsOf(hole, 2)) slow = Math.max(slow, slowBest([...two, ...board]));
      expect(evaluateVariantHand('lazyPineapple', hole, board)!.value).toBe(slow);
    }
  });

  it('descriptions before the flop', () => {
    expect(describeVariantHand('holdem', h('As Ks'), [])).toBe('Ace-King suited');
    expect(describeVariantHand('shortDeck', h('As Ks'), [])).toBe('Ace-King suited');
    expect(describeVariantHand('lazyPineapple', h('As Kd Ks'), [])).toBe('Pair of Kings');
    expect(describeVariantHand('lazyPineapple', h('As Kd Qs'), [])).toBe('Ace-King offsuit');
    expect(describeVariantHand('lazyPineapple', h('As Kd Ks'), [])).toBe('Pair of Kings');
    expect(describeVariantHand('lazyPineapple', h('As Kd Kc Ac'), [])).toBe('Pair of Aces');
    expect(describeVariantHand('lazyPineapple', h('Ad Kd Kc As'), [])).toBe('Pair of Aces');
    expect(describeVariantHand('lazyPineapple', h('Ad Kc Ks'), [])).toBe('Pair of Kings');
    expect(describeVariantHand('lazyPineapple', h('Ad Kc Qd Kd'), [])).toBe('Pair of Kings');
    expect(describeVariantHand('lazyPineapple', h('Ad Kc Kd'), [])).toBe('Pair of Kings');
    expect(describeVariantHand('lazyPineapple', h('Ad Kc Qd'), [])).toBe('Ace-King offsuit');
    expect(describeVariantHand('lazyPineapple', h('Kc Ad Kd'), [])).toBe('Pair of Kings');
    expect(describeVariantHand('lazyPineapple', h('Ac Kd Ks'), [])).toBe('Pair of Kings');
    expect(describeVariantHand('lazyPineapple', h('Ac Kd Kc'), [])).toBe('Pair of Kings');
    expect(describeVariantHand('lazyPineapple', h('Ac Kc Kd'), [])).toBe('Pair of Kings');
    expect(describeVariantHand('crazyPineapple', h('As Kd Qs'), [])).toBe('High Card, Ace');
    expect(describeVariantHand('irish', h('As Ad Kd Ks'), [])).toBe('Two Pair, Aces and Kings');
    expect(describeVariantHand('shortDeck', h('As 6d'), h('7c 8h 9s'))).toBe('Straight, Nine high');
  });

  it('the code evaluator is fast enough for Monte Carlo', () => {
    const rnd = seededRandomInt(77);
    const omaha = variantEvaluator('omaha');
    const bigO = variantEvaluator('bigO');
    const spots: { hole: number[]; board: number[] }[] = [];
    for (let i = 0; i < 500; i++) {
      const d = shuffleDeck(rnd).map(cardCode);
      spots.push({ hole: d.slice(0, 5), board: d.slice(5, 10) });
    }
    let acc = 0;
    const t0 = Date.now();
    for (let i = 0; i < 50_000; i++) {
      const s = spots[i % 500]!;
      acc ^= omaha(s.hole, 4, s.board, 5);
    }
    const tOmaha = Date.now() - t0;
    const t1 = Date.now();
    for (let i = 0; i < 30_000; i++) {
      const s = spots[i % 500]!;
      acc ^= bigO(s.hole, 5, s.board, 5);
    }
    const tBigO = Date.now() - t1;
    expect(acc).not.toBeNaN();
    // Generous bounds for slow CI machines: 50k Omaha hands (3M five-card evaluations), 30k Big O hands (3M).
    expect(tOmaha).toBeLessThan(2500);
    expect(tBigO).toBeLessThan(2500);
  });
});
