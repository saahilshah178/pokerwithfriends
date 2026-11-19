import { describe, expect, it } from 'vitest';
import { blindLevelAt, blindLevels, niceChipAmount } from './blinds';
import { DEFAULT_SETTINGS, applySettingsPatch } from './settings';

describe('blind levels', () => {
  it('rounds to readable chip amounts', () => {
    expect(niceChipAmount(45)).toBe(50);
    expect(niceChipAmount(180)).toBe(200);
    expect(niceChipAmount(0.4)).toBe(1);
    expect(niceChipAmount(16)).toBe(15);
  });

  it('keeps increasing for ever', () => {
    const levels = blindLevels(DEFAULT_SETTINGS, 40);
    expect(levels[0]).toEqual({ sb: 10, bb: 20, ante: 0 });
    for (let i = 1; i < levels.length; i++) {
      expect(levels[i]!.bb).toBeGreaterThan(levels[i - 1]!.bb);
      expect(levels[i]!.sb).toBeLessThanOrEqual(levels[i]!.bb);
      expect(Number.isInteger(levels[i]!.sb) && Number.isInteger(levels[i]!.bb)).toBe(true);
    }
    expect(levels.slice(0, 6).map((l) => l.bb)).toEqual([20, 30, 50, 80, 120, 200]);
  });

  it('uses custom levels first, then grows from the last one', () => {
    const s = applySettingsPatch(DEFAULT_SETTINGS, {
      blindSchedule: { mode: 'hands', interval: 5, multiplier: 2, levels: [{ sb: 25, bb: 50, ante: 5 }] },
    });
    expect(blindLevelAt(s, 1)).toEqual({ sb: 25, bb: 50, ante: 5 });
    expect(blindLevelAt(s, 2)).toEqual({ sb: 50, bb: 100, ante: 10 });
  });

  it('still grows with tiny blinds and a tiny multiplier', () => {
    const s = applySettingsPatch(DEFAULT_SETTINGS, {
      smallBlind: 1,
      bigBlind: 1,
      blindSchedule: { multiplier: 1.05 },
    });
    const levels = blindLevels(s, 12);
    for (let i = 1; i < levels.length; i++) expect(levels[i]!.bb).toBeGreaterThan(levels[i - 1]!.bb);
  });
});

describe('settings patch', () => {
  it('clamps and ignores bad input', () => {
    const s = applySettingsPatch(DEFAULT_SETTINGS, {
      maxSeats: 99,
      startingStack: 'lots',
      smallBlind: 500,
      bigBlind: 100,
      turnTimeSec: 2,
      rebuy: 'yes',
      bogus: true,
    });
    expect(s.maxSeats).toBe(10);
    expect(s.startingStack).toBe(DEFAULT_SETTINGS.startingStack);
    expect(s.smallBlind).toBe(100);
    expect(s.turnTimeSec).toBe(5);
    expect(s.rebuy).toBe('host');
    expect('bogus' in s).toBe(false);
  });

  it('allows an unlimited turn timer', () => {
    expect(applySettingsPatch(DEFAULT_SETTINGS, { turnTimeSec: 0 }).turnTimeSec).toBe(0);
  });
});
