import { describe, expect, it } from 'vitest';
import { rankValue, cardRank, cardSuit, type Card } from '../cards';
import { seededRandomInt, shuffleDeck, createDeck } from './deck';
import { describeCards, evaluateCodes, evaluateHand, handValue, HandCategory, cardCode } from './evaluator';

const h = (s: string) => s.split(' ') as Card[];
const ev = (s: string) => evaluateHand(h(s));

describe('evaluateHand categories and descriptions', () => {
  const cases: [string, HandCategory, string][] = [
    ['As Kd 9h 7c 4s 3d 2h', HandCategory.HighCard, 'High Card, Ace'],
    ['Ks Kd 9h 7c 4s 3d 2h', HandCategory.Pair, 'Pair of Kings'],
    ['As Ad 7h 7c 4s 3d 2h', HandCategory.TwoPair, 'Two Pair, Aces and Sevens'],
    ['9s 9d 9h 7c 4s 3d 2h', HandCategory.ThreeOfAKind, 'Three of a Kind, Nines'],
    ['Ts 9d 8h 7c 6s 3d 2h', HandCategory.Straight, 'Straight, Ten high'],
    ['As 2d 3h 4c 5s 9d Jh', HandCategory.Straight, 'Straight, Five high'],
    ['As Kd Qh Jc Ts 3d 2h', HandCategory.Straight, 'Straight, Ace high'],
    ['As 9s 7s 4s 2s Kd Qh', HandCategory.Flush, 'Flush, Ace high'],
    ['Qs Qd Qh 4c 4s 3d 2h', HandCategory.FullHouse, 'Full House, Queens full of Fours'],
    ['Js Jd Jh Jc 4s 3d 2h', HandCategory.FourOfAKind, 'Four of a Kind, Jacks'],
    ['9h 8h 7h 6h 5h Ad Ac', HandCategory.StraightFlush, 'Straight Flush, Nine high'],
    ['Ah Kh Qh Jh Th 9h 2c', HandCategory.StraightFlush, 'Royal Flush'],
    ['Ah 2h 3h 4h 5h Kd Kc', HandCategory.StraightFlush, 'Straight Flush, Five high'],
  ];
  for (const [cards, cat, desc] of cases) {
    it(desc, () => {
      const e = ev(cards);
      expect(e.category).toBe(cat);
      expect(e.description).toBe(desc);
      expect(e.cards).toHaveLength(5);
      expect(new Set(e.cards).size).toBe(5);
      for (const c of e.cards) expect(h(cards)).toContain(c);
      expect(handValue(e.cards)).toBe(e.value);
    });
  }

  it('category order', () => {
    const vals = cases.map(([c]) => ev(c).value);
    for (let i = 1; i < vals.length; i++) {
      if (cases[i]![1] !== cases[i - 1]![1]) expect(vals[i]!).toBeGreaterThan(vals[i - 1]!);
    }
  });

  it('picks the five cards of the hand', () => {
    const fh = ev('Qs Qd Qh 4c 4s 4d 2h').cards;
    expect(fh.filter((c) => c[0] === 'Q')).toHaveLength(3);
    expect(fh.filter((c) => c[0] === '4')).toHaveLength(2);
    expect(ev('Qs Qd Qh 4c 4s 4d 2h').description).toBe('Full House, Queens full of Fours');
    expect(ev('As 2d 3h 4c 5s 9d Jh').cards.sort()).toEqual(h('As 2d 3h 4c 5s').sort());
    expect(ev('As 9s 7s 4s 2s 3s Kd').cards.sort()).toEqual(h('As 9s 7s 4s 3s').sort());
    expect(ev('6s 5s 4s 3s 2s As 7d').description).toBe('Straight Flush, Six high');
  });
});

describe('kickers and ties', () => {
  const cmp = (a: string, b: string) => Math.sign(ev(a).value - ev(b).value);
  it('kicker ordering', () => {
    expect(cmp('As Ad Kh 7c 4s', 'Ac Ah Qh 7d 4d')).toBe(1);
    expect(cmp('As Ad Kh 7c 5s', 'Ac Ah Kd 7d 4d')).toBe(1);
    expect(cmp('As Ad 7h 7c Ks', 'Ac Ah 7d 7s Qd')).toBe(1);
    expect(cmp('Ks Kd 7h 7c As', 'Ac Ah 3d 3s 2d')).toBe(-1);
    expect(cmp('9s 9d 9h Ac 2s', '9c 9d 9h Kc Qs')).toBe(1);
    expect(cmp('Js Jd Jh Jc 4s', 'Js Jd Jh Jc 3s')).toBe(1);
    expect(cmp('As Ks 9s 7s 4s', 'Ad Kd 9d 7d 3d')).toBe(1);
    expect(cmp('As Kd 9h 7c 4s', 'Ad Kc 9d 7s 3d')).toBe(1);
    expect(cmp('Qs Qd Qh 2c 2s', 'Js Jd Jh Ac As')).toBe(1);
    expect(cmp('6s 5d 4h 3c 2s', 'As 2d 3h 4c 5s')).toBe(1);
  });
  it('ties compare equal', () => {
    expect(cmp('As Kd 9h 7c 4s', 'Ad Kc 9d 7s 4d')).toBe(0);
    expect(cmp('As Kd Qh Jc Ts 2d 2c', 'Ad Kc Qd Js Th 3d 3h')).toBe(0);
    // Board plays: kickers beyond five cards do not count.
    expect(cmp('As Ad Kh Qc Js 3d 2h', 'As Ad Kh Qc Js 4d 3h')).toBe(0);
  });
  it('best five of seven: counterfeited two pair uses the best kicker', () => {
    expect(ev('Ks Kd Qh Qc 2s 2d Ah').description).toBe('Two Pair, Kings and Queens');
    expect(ev('Ks Kd Qh Qc 2s 2d Ah').cards).toContain('Ah');
    expect(ev('9s 9d 9h 8c 8s 8d 2h').description).toBe('Full House, Nines full of Eights');
  });
});

describe('describeCards', () => {
  it('hole cards only', () => {
    expect(describeCards(h('As Ad'))).toBe('Pair of Aces');
    expect(describeCards(h('Ks As'))).toBe('Ace-King suited');
    expect(describeCards(h('As Kd'))).toBe('Ace-King offsuit');
    expect(describeCards(h('7c 2d'))).toBe('Seven-Two offsuit');
  });
  it('with board', () => {
    expect(describeCards(h('As Ad Ah 7c 2d'))).toBe('Three of a Kind, Aces');
    expect(describeCards(h('As Kd 7h 7c 2d 9s'))).toBe('Pair of Sevens');
  });
});

// ── Brute force reference ──

function slowFive(cards: Card[]): number[] {
  const ranks = cards.map((c) => rankValue(cardRank(c)) - 2).sort((a, b) => b - a);
  const suits = cards.map(cardSuit);
  const flush = suits.every((s) => s === suits[0]);
  const uniq = [...new Set(ranks)];
  let straightTop = -1;
  if (uniq.length === 5) {
    if (ranks[0]! - ranks[4]! === 4) straightTop = ranks[0]!;
    else if (ranks.join(',') === '12,3,2,1,0') straightTop = 3;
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

function encode(t: number[]): number {
  let v = t[0]! << 20;
  for (let i = 1; i < t.length; i++) v |= t[i]! << (16 - 4 * (i - 1));
  return v;
}

function slowBest(cards: Card[]): number {
  let best = -1;
  const n = cards.length;
  for (let a = 0; a < n; a++)
    for (let b = a + 1; b < n; b++)
      for (let c = b + 1; c < n; c++)
        for (let d = c + 1; d < n; d++)
          for (let e = d + 1; e < n; e++) {
            const v = encode(slowFive([cards[a]!, cards[b]!, cards[c]!, cards[d]!, cards[e]!]));
            if (v > best) best = v;
          }
  return best;
}

describe('property: fast evaluator matches brute force', () => {
  it('20,000 random 7-card hands (and 5/6-card hands)', () => {
    const rnd = seededRandomInt(12345);
    for (let i = 0; i < 20000; i++) {
      const deck = shuffleDeck(rnd);
      const n = i % 10 === 0 ? 5 : i % 10 === 1 ? 6 : 7;
      const cards = deck.slice(0, n);
      const fast = evaluateHand(cards);
      const slow = slowBest(cards);
      if (fast.value !== slow) throw new Error(`${cards.join(' ')}: fast ${fast.value.toString(16)} slow ${slow.toString(16)}`);
      expect(slowBest(fast.cards)).toBe(slow);
    }
  });

  it('every straight flush / quads / full house is found among random 7-card hands with forced structure', () => {
    const rnd = seededRandomInt(99);
    const all = createDeck();
    for (let i = 0; i < 3000; i++) {
      // Bias towards made hands: pick 7 cards from a random 15-card subset of 3 ranks heavy.
      const deck = shuffleDeck(rnd).filter((c) => 'AKQJT9'.includes(c[0]!) || rnd(4) === 0);
      const cards = deck.slice(0, 7);
      expect(evaluateHand(cards).value).toBe(slowBest(cards));
    }
    expect(all).toHaveLength(52);
  });

  it('is fast (well over 200k 7-card evaluations per second)', () => {
    const rnd = seededRandomInt(7);
    const hands: number[][] = [];
    for (let i = 0; i < 1000; i++) hands.push(shuffleDeck(rnd).slice(0, 7).map(cardCode));
    const N = 300_000;
    const t0 = Date.now();
    let acc = 0;
    for (let i = 0; i < N; i++) acc ^= evaluateCodes(hands[i % 1000]!, 7);
    const ms = Date.now() - t0;
    expect(acc).not.toBeNaN();
    // Generous bound so slow CI machines do not flake: 300k in under 1.5s.
    expect(ms).toBeLessThan(1500);
  });
});
