import type { CreateRoomRequest, CreateRoomResponse, RoomInfoResponse, RoomSettings } from '@pwf/shared';
import { SERVER_URL } from './config';
import { getToken } from './identity';

export async function createRoom(name: string, settings?: Partial<RoomSettings>): Promise<string> {
  const body: CreateRoomRequest = { token: getToken(), name, settings };
  const res = await fetch(`${SERVER_URL}/api/rooms`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`Could not create the room (${res.status})`);
  const data = (await res.json()) as CreateRoomResponse;
  return data.code;
}

export async function getRoomInfo(code: string): Promise<RoomInfoResponse> {
  const res = await fetch(`${SERVER_URL}/api/rooms/${encodeURIComponent(code)}`);
  if (!res.ok) throw new Error(`Could not look up the room (${res.status})`);
  return (await res.json()) as RoomInfoResponse;
}

/** Room codes are shown in upper case and never contain look-alike characters. */
export function normalizeRoomCode(input: string): string {
  const fromLink = input.trim().match(/\/room\/([A-Za-z0-9]+)/);
  return (fromLink?.[1] ?? input).replace(/[^A-Za-z0-9]/g, '').toUpperCase();
}
