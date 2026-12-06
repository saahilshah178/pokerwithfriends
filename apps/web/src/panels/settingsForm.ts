import { SETTINGS_LIMITS } from '@pwf/shared';
import type { BlindScheduleMode, RoomSettings } from '@pwf/shared';
import { isPlainHoldem } from '../lib/variants';

export type SettingsErrors = Partial<Record<string, string>>;

function checkInt(errors: SettingsErrors, key: string, value: number, min: number, max: number, what = 'a whole number'): void {
  if (!Number.isFinite(value)) errors[key] = 'Enter a number.';
  else if (!Number.isInteger(value)) errors[key] = `Use ${what}.`;
  else if (value < min || value > max) errors[key] = `Between ${min.toLocaleString()} and ${max.toLocaleString()}.`;
}

/** Field errors for a settings draft, keyed by field name ("blindSchedule.levels.2.bb" for nested ones). */
export function validateSettings(d: RoomSettings): SettingsErrors {
  const L = SETTINGS_LIMITS;
  const e: SettingsErrors = {};
  checkInt(e, 'maxSeats', d.maxSeats, L.maxSeats.min, L.maxSeats.max);
  checkInt(e, 'startingStack', d.startingStack, L.startingStack.min, L.startingStack.max);
  checkInt(e, 'smallBlind', d.smallBlind, L.smallBlind.min, L.smallBlind.max);
  checkInt(e, 'bigBlind', d.bigBlind, L.bigBlind.min, L.bigBlind.max);
  if (!e.smallBlind && !e.bigBlind && d.smallBlind > d.bigBlind) e.smallBlind = 'Cannot be more than the big blind.';
  checkInt(e, 'ante', d.ante, L.ante.min, L.ante.max);

  const bs = d.blindSchedule;
  if (bs.mode !== 'off') {
    checkInt(e, 'blindSchedule.interval', bs.interval, L.blindInterval.min, L.blindInterval.max);
    if (!Number.isFinite(bs.multiplier)) e['blindSchedule.multiplier'] = 'Enter a number.';
    else if (bs.multiplier < L.blindMultiplier.min || bs.multiplier > L.blindMultiplier.max) {
      e['blindSchedule.multiplier'] = `Between ×${L.blindMultiplier.min} and ×${L.blindMultiplier.max}.`;
    }
    bs.levels.forEach((level, i) => {
      const k = `blindSchedule.levels.${i}`;
      checkInt(e, `${k}.sb`, level.sb, L.smallBlind.min, L.smallBlind.max);
      checkInt(e, `${k}.bb`, level.bb, L.bigBlind.min, L.bigBlind.max);
      checkInt(e, `${k}.ante`, level.ante, L.ante.min, L.ante.max);
      if (!e[`${k}.sb`] && !e[`${k}.bb`] && level.sb > level.bb) e[`${k}.sb`] = 'SB above BB.';
    });
  }

  if (d.variants.length === 0) e.variants = 'Pick at least one game.';
  // 0 plays the games until the host changes them; plain Hold'em has no run to count.
  if (!isPlainHoldem(d.variants) && d.variantHands !== 0) checkInt(e, 'variantHands', d.variantHands, 1, L.variantHands.max);
  if (d.variants.includes('hollywood')) checkInt(e, 'redrawFeeBB', d.redrawFeeBB, L.redrawFeeBB.min, L.redrawFeeBB.max);

  if (d.turnTimeSec !== 0) checkInt(e, 'turnTimeSec', d.turnTimeSec, L.turnTimeSec.min, L.turnTimeSec.max);
  checkInt(e, 'timeChips', d.timeChips, L.timeChips.min, L.timeChips.max);
  checkInt(e, 'timeChipSec', d.timeChipSec, L.timeChipSec.min, L.timeChipSec.max);
  checkInt(e, 'awayAfterTimeouts', d.awayAfterTimeouts, L.awayAfterTimeouts.min, L.awayAfterTimeouts.max);
  checkInt(e, 'nextHandDelaySec', d.nextHandDelaySec, L.nextHandDelaySec.min, L.nextHandDelaySec.max);
  if (d.rebuy === 'host') checkInt(e, 'rebuyAmount', d.rebuyAmount, L.rebuyAmount.min, L.rebuyAmount.max);
  checkInt(e, 'sevenDeuceBounty', d.sevenDeuceBounty, L.sevenDeuceBounty.min, L.sevenDeuceBounty.max);
  if (!Number.isFinite(d.chipValue)) e.chipValue = 'Enter a number (0 for play money).';
  else if (d.chipValue < L.chipValue.min || d.chipValue > L.chipValue.max) {
    e.chipValue = `Between ${L.chipValue.min} and ${L.chipValue.max.toLocaleString()}.`;
  }
  if (!d.currency.trim()) e.currency = 'Enter a symbol.';
  return e;
}

/**
 * Only the fields that differ from `base`. Lists (the games, blind levels) are
 * compared by value and in order, and sent whole as copies of the draft.
 */
export function settingsPatch(base: RoomSettings, draft: RoomSettings): Partial<RoomSettings> {
  const patch: Partial<RoomSettings> = {};
  for (const key of Object.keys(draft) as (keyof RoomSettings)[]) {
    if (JSON.stringify(draft[key]) !== JSON.stringify(base[key])) {
      (patch as Record<string, unknown>)[key] = key === 'currency' ? draft.currency.trim() : structuredClone(draft[key]);
    }
  }
  return patch;
}

export const SCHEDULE_UNIT: Record<Exclude<BlindScheduleMode, 'off'>, { one: string; many: string }> = {
  hands: { one: 'hand', many: 'hands' },
  orbits: { one: 'orbit', many: 'orbits' },
  minutes: { one: 'minute', many: 'minutes' },
};

/** When 0-based level `index` begins, in words. */
export function levelStart(mode: BlindScheduleMode, interval: number, index: number): string {
  if (mode === 'off' || index === 0) return 'Start';
  const at = index * interval;
  if (mode === 'hands') return `Hand ${at + 1}`;
  if (mode === 'orbits') return `Orbit ${at + 1}`;
  const h = Math.floor(at / 60);
  const m = at % 60;
  return h > 0 ? `${h}h ${m.toString().padStart(2, '0')}m` : `${m} min`;
}
