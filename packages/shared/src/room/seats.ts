/** Taking and leaving seats, stacks, restocks and the ledger fields that go with them. */
import { fmtChips } from './format';
import { inLiveHand, type Ctx, type PlayerRec, type RoomState } from './state';

/** Put `p` in `seat` (already validated: seat exists and is empty, `p` is not seated). */
export function sitPlayer(c: Ctx, p: PlayerRec, seat: number): void {
  const s = c.s;
  p.seat = seat;
  p.away = false;
  p.leaving = null;
  p.kicked = false;
  p.timeouts = 0;
  if (!p.boughtIn) {
    // A new entrant: everyone already eliminated finishes one place lower.
    for (const q of s.players) if (q.place !== null) q.place += 1;
    p.boughtIn = true;
    p.stack = s.settings.startingStack;
    p.buyIn += s.settings.startingStack;
    p.timeChips = s.settings.timeChips;
  }
  s.seatRequests = s.seatRequests.filter((r) => r.playerId !== p.id && r.seat !== seat);
  c.touch();
}

/**
 * Stand `p` up (or kick them). A player dealt into the live hand keeps the
 * seat until it ends and folds the moment action reaches them.
 */
export function standPlayer(c: Ctx, p: PlayerRec, kicked: boolean): void {
  if (p.seat === null) return;
  if (inLiveHand(c.s, p.id)) {
    p.leaving = kicked ? 'kick' : 'stand';
    c.touch();
    return;
  }
  leaveSeat(c, p, kicked);
}

/** Free the seat right now. A kicked bot leaves the room (its ledger row stays). */
export function leaveSeat(c: Ctx, p: PlayerRec, kicked: boolean): void {
  const seat = p.seat;
  p.seat = null;
  p.leaving = null;
  p.away = false;
  p.timeouts = 0;
  if (p.isBot && kicked) p.removed = true;
  else if (seat !== null && kicked) p.kicked = true;
  c.touch();
}

/** Set a stack between hands, recording the difference in the ledger. */
export function applyStack(c: Ctx, p: PlayerRec, stack: number): void {
  const diff = stack - p.stack;
  if (diff > 0) p.buyIn += diff;
  else p.cashOut -= diff;
  p.stack = stack;
  if (stack > 0) clearPlace(c.s, p);
  c.touch();
}

/**
 * `p` is back in the game: forget their finishing place. Everyone eliminated
 * earlier keeps their place; everyone placed ahead of `p` now finishes behind
 * them, one place lower.
 */
export function clearPlace(s: RoomState, p: PlayerRec): void {
  const old = p.place;
  if (old === null) return;
  p.place = null;
  for (const q of s.players) if (q !== p && q.place !== null && q.place < old) q.place += 1;
}

/** Why the host cannot restock `p` right now, or null when they can. */
export function restockRefusal(s: RoomState, p: PlayerRec): string | null {
  if (s.settings.rebuy !== 'host') return 'Restocking is turned off';
  if (s.phase === 'ended') return 'The game is over';
  if (p.seat === null) return 'That player is not seated';
  if (p.stack > 0 || p.pendingStack !== null) return 'That player still has chips';
  if (inLiveHand(s, p.id)) return 'That player is still in the hand';
  return null;
}

/** Give a busted player `settings.rebuyAmount` chips (already checked with `restockRefusal`). */
export function restock(c: Ctx, p: PlayerRec): void {
  const amount = c.s.settings.rebuyAmount;
  p.stack += amount;
  p.buyIn += amount;
  p.rebuys += 1;
  p.boughtIn = true;
  clearPlace(c.s, p);
  c.notice(`${p.name} was restocked with ${fmtChips(amount)}`);
  c.touch();
}

/** Spectators who never sat and have no connection left are forgotten. */
export function dropIfGone(c: Ctx, p: PlayerRec): void {
  const s = c.s;
  if (p.isBot || p.boughtIn || p.seat !== null || p.id === s.hostId) return;
  if (s.conns.some((cn) => cn.playerId === p.id)) return;
  s.players = s.players.filter((q) => q !== p);
  s.seatRequests = s.seatRequests.filter((r) => r.playerId !== p.id);
  c.touch();
}
