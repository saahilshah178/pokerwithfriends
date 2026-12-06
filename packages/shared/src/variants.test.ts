import { describe, expect, it } from 'vitest';
import type { Street } from './protocol';
import { applySettingsPatch, DEFAULT_SETTINGS, sanitizeVariants } from './settings';
import {
  boardSizeAt,
  isVariantId,
  RED_RIVER_MAX_EXTRA,
  streetName,
  streetOfBoardSize,
  STREETS,
  VARIANT_IDS,
  VARIANT_LIST,
  variantRules,
  VARIANTS,
} from './variants';

describe('variant definitions', () => {
  it('lists every variant once, Hold’em first', () => {
    expect(VARIANT_LIST.map((v) => v.id)).toEqual([...VARIANT_IDS]);
    expect(new Set(VARIANT_IDS).size).toBe(VARIANT_IDS.length);
    expect(VARIANT_IDS[0]).toBe('holdem');
    for (const id of VARIANT_IDS) expect(VARIANTS[id].id).toBe(id);
  });

  it('explains every variant in plain words', () => {
    for (const v of VARIANT_LIST) {
      expect(v.name.length).toBeGreaterThan(2);
      expect(v.tagline.length).toBeGreaterThan(10);
      expect(v.tagline.length).toBeLessThanOrEqual(80);
      expect(v.rules.length).toBeGreaterThanOrEqual(3);
      for (const line of v.rules) expect(line.trim().length).toBeGreaterThan(10);
    }
    expect(new Set(VARIANT_LIST.map((v) => v.name)).size).toBe(VARIANT_LIST.length);
  });

  it('never needs more cards than the deck holds', () => {
    for (const v of VARIANT_LIST) {
      const deck = v.deck === 'short' ? 36 : 52;
      const board = v.redRiver ? 5 + RED_RIVER_MAX_EXTRA : 5;
      expect(v.maxPlayers).toBeGreaterThanOrEqual(2);
      expect(v.maxPlayers).toBeLessThanOrEqual(10);
      expect(v.maxPlayers * v.holeCards + v.boards * board).toBeLessThanOrEqual(deck);
    }
  });

  it('leaves every player two hole cards after a discard', () => {
    for (const v of VARIANT_LIST) {
      if (v.discard) expect(v.holeCards - v.discard.count).toBe(2);
      expect(v.expose).toBeLessThan(v.holeCards);
    }
  });

  it('falls back to Hold’em for anything unknown', () => {
    expect(variantRules('omaha').holeCards).toBe(4);
    expect(variantRules('nope').id).toBe('holdem');
    expect(variantRules(undefined).id).toBe('holdem');
    expect(isVariantId('irish')).toBe(true);
    expect(isVariantId('Irish')).toBe(false);
    expect(isVariantId(3)).toBe(false);
  });
});

describe('streets', () => {
  it('maps streets to board sizes and back', () => {
    expect(STREETS.map(boardSizeAt)).toEqual([0, 3, 4, 5, 6, 7, 8]);
    for (const s of STREETS) expect(streetOfBoardSize(boardSizeAt(s))).toBe(s);
    expect(streetOfBoardSize(1)).toBeNull();
    expect(streetOfBoardSize(2)).toBeNull();
    expect(streetOfBoardSize(5 + RED_RIVER_MAX_EXTRA + 1)).toBeNull();
    expect(boardSizeAt(STREETS[STREETS.length - 1] as Street)).toBe(5 + RED_RIVER_MAX_EXTRA);
  });

  it('names every street', () => {
    expect(new Set(STREETS.map(streetName)).size).toBe(STREETS.length);
    expect(streetName('red1')).toBe('Red river');
  });
});

describe('variant settings', () => {
  it('defaults to plain no-limit Hold’em', () => {
    expect(DEFAULT_SETTINGS.variants).toEqual(['holdem']);
    expect(DEFAULT_SETTINGS.variantHands).toBe(0);
    expect(DEFAULT_SETTINGS.betLimit).toBe('noLimit');
  });

  it('keeps known variants once each, in the order given', () => {
    expect(sanitizeVariants(['omaha', 'irish', 'omaha', 'bogus', 7, 'holdem'], ['holdem'])).toEqual(['omaha', 'irish', 'holdem']);
    expect(sanitizeVariants([], ['omaha'])).toEqual(['omaha']);
    expect(sanitizeVariants(['bogus'], ['omaha'])).toEqual(['omaha']);
    expect(sanitizeVariants('omaha', ['holdem'])).toEqual(['holdem']);
    expect(sanitizeVariants(null, ['holdem'])).toEqual(['holdem']);
  });

  it('applies a variant patch and never shares the list with the base', () => {
    const next = applySettingsPatch(DEFAULT_SETTINGS, { variants: ['crazyPineapple', 'redRiver'], variantHands: 12, betLimit: 'potLimit', redrawFeeBB: 2 });
    expect(next.variants).toEqual(['crazyPineapple', 'redRiver']);
    expect(next.variantHands).toBe(12);
    expect(next.betLimit).toBe('potLimit');
    expect(next.redrawFeeBB).toBe(2);
    expect(DEFAULT_SETTINGS.variants).toEqual(['holdem']);
    const same = applySettingsPatch(next, {});
    expect(same.variants).toEqual(next.variants);
    expect(same.variants).not.toBe(next.variants);
  });

  it('clamps and rejects bad values', () => {
    const base = applySettingsPatch(DEFAULT_SETTINGS, { variants: ['omaha'], variantHands: 5 });
    expect(applySettingsPatch(base, { variantHands: -3 }).variantHands).toBe(0);
    expect(applySettingsPatch(base, { variantHands: 5000 }).variantHands).toBe(1000);
    expect(applySettingsPatch(base, { variantHands: 'ten' }).variantHands).toBe(5);
    expect(applySettingsPatch(base, { variants: 'holdem' }).variants).toEqual(['omaha']);
    expect(applySettingsPatch(base, { betLimit: 'fixed' }).betLimit).toBe('noLimit');
    expect(applySettingsPatch(base, { redrawFeeBB: 99 }).redrawFeeBB).toBe(10);
    expect(applySettingsPatch(base, { redrawFeeBB: -1 }).redrawFeeBB).toBe(0);
  });

  it('drops the hand count when only Hold’em is left', () => {
    const base = applySettingsPatch(DEFAULT_SETTINGS, { variants: ['omaha'], variantHands: 5 });
    const back = applySettingsPatch(base, { variants: ['holdem'] });
    expect(back.variants).toEqual(['holdem']);
    expect(back.variantHands).toBe(0);
    // Hold'em in a rotation with something else keeps its count.
    expect(applySettingsPatch(base, { variants: ['holdem', 'omaha'] }).variantHands).toBe(5);
  });
});
