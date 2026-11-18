import { MAX_NAME_LENGTH } from '@pwf/shared';

const TOKEN_KEY = 'pwf.token';
const NAME_KEY = 'pwf.name';
const ROOMS_KEY = 'pwf.rooms';

function read(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Private mode or storage disabled: identity then lasts for this page load only.
  }
}

let memoryToken: string | null = null;

/** Secret id for this browser. It is what lets a player reclaim their seat after a refresh. */
export function getToken(): string {
  const existing = read(TOKEN_KEY) ?? memoryToken;
  if (existing) return existing;
  const token = crypto.randomUUID();
  memoryToken = token;
  write(TOKEN_KEY, token);
  return token;
}

export function getName(): string {
  return (read(NAME_KEY) ?? '').slice(0, MAX_NAME_LENGTH);
}

export function setName(name: string): string {
  const clean = cleanName(name);
  write(NAME_KEY, clean);
  return clean;
}

export function cleanName(name: string): string {
  return name.replace(/\s+/g, ' ').trim().slice(0, MAX_NAME_LENGTH);
}

export interface RecentRoom {
  code: string;
  lastVisited: number;
  /** This browser created the room. */
  host: boolean;
}

export function getRecentRooms(): RecentRoom[] {
  try {
    const parsed: unknown = JSON.parse(read(ROOMS_KEY) ?? '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((r): r is RecentRoom => typeof r === 'object' && r !== null && typeof (r as RecentRoom).code === 'string')
      .sort((a, b) => b.lastVisited - a.lastVisited);
  } catch {
    return [];
  }
}

export function rememberRoom(code: string, host = false): void {
  const rooms = getRecentRooms().filter((r) => r.code !== code);
  const previous = getRecentRooms().find((r) => r.code === code);
  rooms.unshift({ code, lastVisited: Date.now(), host: host || previous?.host === true });
  write(ROOMS_KEY, JSON.stringify(rooms.slice(0, 8)));
}

export function forgetRoom(code: string): void {
  write(ROOMS_KEY, JSON.stringify(getRecentRooms().filter((r) => r.code !== code)));
}
