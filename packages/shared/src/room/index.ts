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
    room.log('system', `${host.name} created the room`);
  });
  return room;
}

/** Rebuild a room from a snapshot taken earlier with `RoomApi.snapshot()`. */
export function restoreRoom(snapshot: RoomSnapshot, deps: RoomDeps): RoomApi {
  if (typeof snapshot !== 'object' || snapshot === null || snapshot.v !== SNAPSHOT_VERSION) {
    throw new Error(`restoreRoom: unsupported snapshot version ${String((snapshot as { v?: unknown } | null)?.v)}`);
  }
  return new Room(snapshot as unknown as RoomState, deps);
}
