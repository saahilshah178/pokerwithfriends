import { DEFAULT_SETTINGS } from '@pwf/shared';
import type { RoomSettings } from '@pwf/shared';
import { describe, expect, it } from 'vitest';
import { settingsPatch, validateSettings } from './settingsForm';

const base: RoomSettings = { ...DEFAULT_SETTINGS, variants: ['omaha', 'bigO'], variantHands: 6 };

describe('settings patch', () => {
  it('sends the whole list of games when their order changes', () => {
    expect(settingsPatch(base, { ...base, variants: ['bigO', 'omaha'] })).toEqual({ variants: ['bigO', 'omaha'] });
  });

  it('sends nothing for the same games in a new array', () => {
    expect(settingsPatch(base, { ...base, variants: ['omaha', 'bigO'] })).toEqual({});
  });

  it('does not share the draft list with the patch', () => {
    const draft: RoomSettings = { ...base, variants: ['irish'] };
    const patch = settingsPatch(base, draft);
    draft.variants.push('omaha');
    expect(patch.variants).toEqual(['irish']);
  });
});

describe('settings validation', () => {
  it('needs a whole number of hands for a limited run', () => {
    expect(validateSettings({ ...base, variantHands: Number.NaN }).variantHands).toBeDefined();
    expect(validateSettings({ ...base, variantHands: 0 }).variantHands).toBeUndefined();
    expect(validateSettings({ ...base, variantHands: 1001 }).variantHands).toBeDefined();
  });

  it('checks the trade-in fee only when Hollywood Hold’em is played', () => {
    expect(validateSettings({ ...base, redrawFeeBB: 11 }).redrawFeeBB).toBeUndefined();
    expect(validateSettings({ ...base, variants: ['hollywood'], redrawFeeBB: 11 }).redrawFeeBB).toBeDefined();
  });
});
