/** Taking and leaving seats, stacks, rebuys and the ledger fields that go with them. */
import { fmtChips } from './format';
import { inLiveHand, isBusted, type Ctx, type PlayerRec, type RoomState } from './state';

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
  c.log('system', `${p.name} sat down in seat ${seat + 1} with ${fmtChips(p.stack)}`);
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
  const s = c.s;
  const seat = p.seat;
  p.seat = null;
  p.leaving = null;
  p.away = false;
  p.timeouts = 0;
  s.rebuyRequests = s.rebuyRequests.filter((id) => id !== p.id);
  if (p.isBot && kicked) {
    p.removed = true;
    c.log('system', `${p.name} was removed from the table`);
  } else if (seat !== null) {
    if (kicked) p.kicked = true;
    c.log('system', `${p.name} left seat ${seat + 1}${kicked ? ' (removed by the host)' : ''}`);
  }
  c.touch();
}

/** Set a stack between hands, recording the difference in the ledger. */
export function applyStack(c: Ctx, p: PlayerRec, stack: number): void {
  const diff = stack - p.stack;
  if (diff > 0) p.buyIn += diff;
  else p.cashOut -= diff;
  p.stack = stack;
  if (stack > 0) {
    p.place = null;
    c.s.rebuyRequests = c.s.rebuyRequests.filter((id) => id !== p.id);
  }
  c.touch();
}

export function rebuyAllowed(s: RoomState, p: PlayerRec): boolean {
  return s.settings.rebuy !== 'off' && (s.settings.maxRebuys === 0 || p.rebuys < s.settings.maxRebuys);
}

/** Busted, seated, and the settings allow a (further) rebuy. */
export function canRebuy(s: RoomState, p: PlayerRec): boolean {
  return !p.removed && s.phase !== 'ended' && isBusted(s, p) && rebuyAllowed(s, p);
}

export function grantRebuy(c: Ctx, p: PlayerRec): void {
  const amount = c.s.settings.rebuyAmount;
  p.stack += amount;
  p.buyIn += amount;
  p.rebuys += 1;
  p.place = null;
  c.s.rebuyRequests = c.s.rebuyRequests.filter((id) => id !== p.id);
  c.log('system', `${p.name} rebought for ${fmtChips(amount)}`);
  c.touch();
}

/** Ask for a rebuy according to the settings. Returns false when not allowed. */
export function requestRebuy(c: Ctx, p: PlayerRec): boolean {
  const s = c.s;
  if (!canRebuy(s, p)) return false;
  if (s.settings.rebuy === 'auto') {
    grantRebuy(c, p);
    return true;
  }
  if (!s.rebuyRequests.includes(p.id)) {
    s.rebuyRequests.push(p.id);
    c.log('system', `${p.name} asked the host for a rebuy`);
    c.touch();
  }
  return true;
}

/** Spectators who never sat and have no connection left are forgotten. */
export function dropIfGone(c: Ctx, p: PlayerRec): void {
  const s = c.s;
  if (p.isBot || p.boughtIn || p.seat !== null || p.id === s.hostId) return;
  if (s.conns.some((cn) => cn.playerId === p.id)) return;
  s.players = s.players.filter((q) => q !== p);
  s.seatRequests = s.seatRequests.filter((r) => r.playerId !== p.id);
  s.rebuyRequests = s.rebuyRequests.filter((id) => id !== p.id);
  c.touch();
}
