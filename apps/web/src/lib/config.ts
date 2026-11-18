const raw = (import.meta.env.VITE_SERVER_URL as string | undefined) ?? 'http://localhost:8787';

/** Base HTTP URL of the room server, no trailing slash. */
export const SERVER_URL = raw.replace(/\/+$/, '');

export function roomSocketUrl(code: string): string {
  return `${SERVER_URL.replace(/^http/, 'ws')}/api/rooms/${encodeURIComponent(code)}/ws`;
}

export function roomLink(code: string): string {
  return `${window.location.origin}/room/${code}`;
}
