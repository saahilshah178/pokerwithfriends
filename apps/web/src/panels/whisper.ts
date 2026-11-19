import type { PlayerView, RoomView } from '@pwf/shared';

/** May this viewer chat at all under the room's chat setting? */
export function canChat(view: RoomView): boolean {
  const mode = view.settings.chat;
  return mode === 'everyone' || (mode === 'seated' && view.you.seat !== null);
}

/** Whispers are on and the viewer may chat. */
export function canWhisper(view: RoomView): boolean {
  return view.settings.whispers && canChat(view);
}

/** Humans other than the viewer, seated players first. */
export function whisperTargets(view: RoomView): PlayerView[] {
  return view.players
    .filter((p) => p.id !== view.you.playerId && !p.isBot)
    .sort((a, b) => (a.seat === null ? 1 : 0) - (b.seat === null ? 1 : 0) || (a.seat ?? 0) - (b.seat ?? 0) || a.name.localeCompare(b.name));
}
