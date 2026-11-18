import type { RoomApi, RoomDeps, RoomInit, RoomSnapshot } from './types';

export * from './types';
export { MemoryRoomStore } from './memoryStore';

/** Create a brand-new room with `init.hostToken` as its host. */
export function createRoom(_init: RoomInit, _deps: RoomDeps): RoomApi {
  throw new Error('room logic not implemented yet');
}

/** Rebuild a room from a snapshot taken earlier with `RoomApi.snapshot()`. */
export function restoreRoom(_snapshot: RoomSnapshot, _deps: RoomDeps): RoomApi {
  throw new Error('room logic not implemented yet');
}
