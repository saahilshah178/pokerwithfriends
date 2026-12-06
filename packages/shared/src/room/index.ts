import { upgradeHandState } from '../engine';
import { applySettingsPatch, DEFAULT_SETTINGS } from '../settings';
import { DEFAULT_PLAYER_NAME, SNAPSHOT_VERSION } from './constants';
import { cleanName } from './format';
import { Room } from './room';
import { initialState, newPlayer, randomId, type RoomState } from './state';
import type { RoomApi, RoomDeps, RoomInit, RoomSnapshot } from './types';

export * from './types';
export { MemoryRoomStore } from './memoryStore';

/** Create a brand-new room with `init.hostToken` as its host. */
export function createRoom(init: RoomInit, deps: RoomDeps): RoomApi {
  const settings = applySettingsPatch(DEFAULT_SETTINGS, init.settings);
  const s = initialState(init.code, settings, init.now);
  const room = new Room(s, deps);
  room.run(init.now, () => {
    const host = newPlayer(randomId(room, 'p'), init.hostToken, cleanName(init.hostName) || DEFAULT_PLAYER_NAME);
    s.players.push(host);
    s.hostId = host.id;
  });
  return room;
}

/** Rebuild a room from a snapshot taken earlier with `RoomApi.snapshot()`, bringing older ones up to date. */
export function restoreRoom(snapshot: RoomSnapshot, deps: RoomDeps): RoomApi {
  const v = typeof snapshot === 'object' && snapshot !== null ? (snapshot as { v?: unknown }).v : undefined;
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 1 || v > SNAPSHOT_VERSION) {
    throw new Error(`restoreRoom: unsupported snapshot version ${String(v)}`);
  }
  return new Room(fillLateFields(v === SNAPSHOT_VERSION ? (snapshot as unknown as RoomState) : upgradeSnapshot(snapshot)), deps);
}

/**
 * Fields added without a version bump: snapshots saved before them lack
 * them. Chat messages without `to` are table chat; `settings.whispers`
 * gets its default.
 */
function fillLateFields(s: RoomState): RoomState {
  if (Array.isArray(s.chat)) {
    for (const m of s.chat) if (m.to === undefined) m.to = null;
  }
  if (s.settings && typeof s.settings.whispers !== 'boolean') s.settings.whispers = DEFAULT_SETTINGS.whispers;
  return s;
}

/**
 * Version 1 or 2 → current. Version 1 → 2: rebuy requests and the game log
 * dropped, old rebuy modes become 'host'. Version 2 → 3 (poker variants):
 * the settings get the game settings' defaults (plain no-limit Hold'em), the
 * rotation starts from the beginning, and a live hand is brought up to the
 * current engine. Settings are re-validated, new fields defaulted.
 */
function upgradeSnapshot(old: RoomSnapshot): RoomState {
  const {
    rebuyRequests: _rebuyRequests,
    log: _log,
    nextLogId: _nextLogId,
    ...rest
  } = JSON.parse(JSON.stringify(old)) as Record<string, unknown>;
  const s = rest as unknown as RoomState;
  s.v = SNAPSHOT_VERSION;
  s.settings = applySettingsPatch(DEFAULT_SETTINGS, rest.settings);
  if (typeof s.dealNotBefore !== 'number') s.dealNotBefore = 0;
  s.variantDealt = 0;
  const players = Array.isArray(s.players) ? s.players : [];
  s.players = players.map((p) => ({ ...newPlayer(p.id, p.token, p.name), ...p }));
  if (s.hand) {
    s.hand.state = upgradeHandState(s.hand.state);
    s.hand.botChoices = [];
  }
  return s;
}
