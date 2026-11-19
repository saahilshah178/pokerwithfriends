import type { RoomStore } from './types';

/** In-memory RoomStore for tests and local tools. */
export class MemoryRoomStore implements RoomStore {
  private hands = new Map<number, string>();

  putHand(n: number, json: string): void {
    this.hands.set(n, json);
  }

  getHand(n: number): string | null {
    return this.hands.get(n) ?? null;
  }

  listHands(before: number | null, limit: number): string[] {
    return [...this.hands.keys()]
      .filter((n) => before === null || n < before)
      .sort((a, b) => b - a)
      .slice(0, limit)
      .map((n) => this.hands.get(n)!);
  }

  clear(): void {
    this.hands.clear();
  }
}
