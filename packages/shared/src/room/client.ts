/** Server side of every `ClientMessage` except `hello` (see room.ts) and `host` (see host.ts). */
import {
  applyAction,
  applyChoice,
  canRabbitHunt,
  choiceFor,
  rabbitHunt,
  showCards,
  summarizeHand,
  viewHandRecord,
  voteRunItTwice,
  type PlayerAction,
  type StepResult,
  type StoredHandRecord,
} from '../engine';
import { MAX_CHAT_LENGTH, type ChatMessage } from '../protocol';
import type { PlayerChoice } from '../variants';
import {
  CHAT_HISTORY,
  CHAT_RATE_COUNT,
  CHAT_RATE_WINDOW_MS,
  EMOTE_MIN_INTERVAL_MS,
  HANDS_PAGE_DEFAULT,
  HANDS_PAGE_MAX,
  MAX_EMOTE_LENGTH,
  RABBIT_VIEW_MS,
  SHOW_VIEW_MS,
} from './constants';
import { fmtChips } from './format';
import { applyStep, storeHandRecord } from './flow';
import { handleHostCommand } from './host';
import { sitPlayer, standPlayer } from './seats';
import { canSeeChat, findPlayer, handLive, handSeatOf, playerAtSeat, type Ctx, type PlayerRec } from './state';
import { isInt, type Msg } from './validate';

export function handleClientMessage(c: Ctx, connId: string, p: PlayerRec, m: Msg): void {
  switch (m.type) {
    case 'sit':
      return sit(c, connId, p, m);
    case 'cancelSit':
      return cancelSit(c, connId, p);
    case 'stand':
      if (p.seat === null) return c.error(connId, 'not_allowed', 'You are not seated');
      return standPlayer(c, p, false);
    case 'away':
      return away(c, connId, p, m);
    case 'act':
      return act(c, connId, p, m);
    case 'timeChip':
      return timeChip(c, connId, p);
    case 'choose':
      return choose(c, connId, p, m);
    case 'show':
      return show(c, connId, p, m);
    case 'ritVote':
      return ritVote(c, connId, p, m);
    case 'rabbit':
      return rabbit(c, connId, p);
    case 'chat':
      return chat(c, connId, p, m);
    case 'emote':
      return emote(c, connId, p, m);
    case 'getHands':
      return getHands(c, connId, p, m);
    case 'getHand':
      return getHand(c, connId, p, m);
    case 'host':
      return handleHostCommand(c, connId, p, m);
    default:
      return c.error(connId, 'bad_request', 'Unknown message type');
  }
}

function sit(c: Ctx, connId: string, p: PlayerRec, m: Msg): void {
  const s = c.s;
  const seat = m.seat;
  if (!isInt(seat) || seat < 0 || seat >= s.settings.maxSeats) return c.error(connId, 'bad_request', 'No such seat');
  if (s.phase === 'ended') return c.error(connId, 'not_allowed', 'The game is over');
  if (p.seat !== null) return c.error(connId, 'not_allowed', 'You are already seated');
  if (playerAtSeat(s, seat)) return c.error(connId, 'seat_taken', 'That seat is taken');
  // Someone the host removed cannot simply sit straight back down.
  if ((s.settings.seatApproval || p.kicked) && p.id !== s.hostId) {
    s.seatRequests = s.seatRequests.filter((r) => r.playerId !== p.id);
    s.seatRequests.push({ playerId: p.id, seat });
    c.touch();
    return;
  }
  sitPlayer(c, p, seat);
}

function cancelSit(c: Ctx, connId: string, p: PlayerRec): void {
  const s = c.s;
  if (!s.seatRequests.some((r) => r.playerId === p.id)) return c.error(connId, 'not_allowed', 'No seat request to cancel');
  s.seatRequests = s.seatRequests.filter((r) => r.playerId !== p.id);
  c.touch();
}

function away(c: Ctx, connId: string, p: PlayerRec, m: Msg): void {
  if (typeof m.away !== 'boolean') return c.error(connId, 'bad_request', '`away` must be true or false');
  if (p.seat === null) return c.error(connId, 'not_allowed', 'You are not seated');
  p.timeouts = 0;
  if (p.away === m.away) return;
  p.away = m.away;
  c.touch();
}

function act(c: Ctx, connId: string, p: PlayerRec, m: Msg): void {
  const s = c.s;
  if (!isInt(m.hand) || !isInt(m.seq)) return c.error(connId, 'bad_request', '`act` needs the hand number and seq');
  const h = s.hand;
  // Stale clicks (an old hand or an old decision point) are ignored silently.
  if (!h || !handLive(s) || m.hand !== h.state.n || m.seq !== h.state.seq) return;
  let action: PlayerAction;
  switch (m.action) {
    case 'fold':
    case 'check':
    case 'call':
      action = { type: m.action };
      break;
    case 'raise':
      if (typeof m.amount !== 'number' || !Number.isFinite(m.amount)) return c.error(connId, 'bad_request', 'Raise needs an amount');
      action = { type: 'raise', amount: m.amount };
      break;
    default:
      return c.error(connId, 'bad_request', 'Unknown action');
  }
  const seat = handSeatOf(s, p.id);
  const w = h.state.waiting;
  if (seat === null || w.kind !== 'action' || w.seat !== seat) return c.error(connId, 'not_your_turn', 'It is not your turn');
  const r = applyAction(h.state, seat, action);
  if (!r.ok) return c.error(connId, r.code === 'not_your_turn' ? 'not_your_turn' : 'illegal_action', r.error);
  p.timeouts = 0;
  applyStep(c, r);
}

function choose(c: Ctx, connId: string, p: PlayerRec, m: Msg): void {
  const s = c.s;
  if (!isInt(m.hand)) return c.error(connId, 'bad_request', '`choose` needs the hand number');
  const h = s.hand;
  // Late answers (an old hand, or a decision already made or forced) are ignored silently.
  if (!h || !handLive(s) || m.hand !== h.state.n) return;
  const seat = handSeatOf(s, p.id);
  const ask = seat === null ? null : choiceFor(h.state, seat);
  if (seat === null || !ask) return;
  let choice: PlayerChoice;
  if (ask.kind === 'redraw') {
    if (typeof m.redraw !== 'boolean') return c.error(connId, 'bad_request', '`redraw` must be true or false');
    choice = { kind: 'redraw', redraw: m.redraw };
  } else {
    const cards = m.cards;
    if (!Array.isArray(cards) || cards.length !== ask.count || !cards.every(isInt) || new Set(cards).size !== cards.length) {
      return c.error(connId, 'bad_request', `\`cards\` must list ${ask.count} different card${ask.count === 1 ? '' : 's'}`);
    }
    choice = { kind: ask.kind, cards: cards.slice() };
  }
  const r = applyChoice(h.state, seat, choice, c.deps.randomInt);
  if (!r.ok) return c.error(connId, r.code === 'not_your_turn' ? 'not_your_turn' : 'illegal_action', r.error);
  p.timeouts = 0;
  applyStep(c, r);
}

function timeChip(c: Ctx, connId: string, p: PlayerRec): void {
  const s = c.s;
  const h = s.hand;
  const seat = handSeatOf(s, p.id);
  const w = h?.state.waiting;
  const deciding = seat !== null && w?.kind === 'choice' && w.seats.includes(seat);
  if (!h || !handLive(s) || seat === null || !(deciding || (w?.kind === 'action' && w.seat === seat))) {
    return c.error(connId, 'not_allowed', 'Time chips can only be used on your turn');
  }
  // In a choice phase the fallback deadline is only for players who are offline.
  if (h.deadline === null || (deciding && h.fallback)) return c.error(connId, 'not_allowed', 'There is no clock running');
  if (p.timeChips <= 0) return c.error(connId, 'not_allowed', 'You have no time chips left');
  const extra = s.settings.timeChipSec * 1000;
  p.timeChips -= 1;
  h.deadline += extra;
  h.totalMs = (h.totalMs ?? 0) + extra;
  c.event({ t: 'timeChip', seat });
  c.touch();
}

/**
 * Apply a transition on a completed hand (show / rabbit), refresh its stored
 * record and keep the next deal at least `viewMs` away so everyone can look
 * at the cards. The deal is only ever pushed back, never brought forward.
 */
function afterHandStep(c: Ctx, r: StepResult, viewMs: number): boolean {
  const s = c.s;
  if (!r.ok || !s.hand) return false;
  s.hand.state = r.state;
  for (const e of r.events) c.event(e);
  storeHandRecord(c);
  s.dealNotBefore = Math.max(s.dealNotBefore, c.now + viewMs);
  if (s.nextHandAt !== null) s.nextHandAt = Math.max(s.nextHandAt, s.dealNotBefore);
  c.touch();
  return true;
}

function show(c: Ctx, connId: string, p: PlayerRec, m: Msg): void {
  const s = c.s;
  const which = m.cards;
  if (which !== 'all' && !isInt(which)) return c.error(connId, 'bad_request', '`cards` must be "all" or a card index');
  const h = s.hand;
  const seat = handSeatOf(s, p.id);
  if (!s.settings.allowShowCards || !h || h.state.waiting.kind !== 'complete' || seat === null) {
    return c.error(connId, 'not_allowed', 'You cannot show cards now');
  }
  const held = h.state.seats.find((x) => x.seat === seat)?.cards.length ?? 0;
  if (which !== 'all' && (which < 0 || which >= held)) return c.error(connId, 'bad_request', 'No such card');
  if (!afterHandStep(c, showCards(h.state, seat, which), SHOW_VIEW_MS)) c.error(connId, 'not_allowed', 'Those cards are already shown');
}

function rabbit(c: Ctx, connId: string, p: PlayerRec): void {
  const s = c.s;
  const h = s.hand;
  const seat = handSeatOf(s, p.id);
  if (!s.settings.rabbitHunt || !h || seat === null || !canRabbitHunt(h.state)) {
    return c.error(connId, 'not_allowed', 'No rabbit hunt possible');
  }
  afterHandStep(c, rabbitHunt(h.state), RABBIT_VIEW_MS);
}

function ritVote(c: Ctx, connId: string, p: PlayerRec, m: Msg): void {
  const s = c.s;
  if (typeof m.agree !== 'boolean') return c.error(connId, 'bad_request', '`agree` must be true or false');
  const h = s.hand;
  const seat = handSeatOf(s, p.id);
  const w = h?.state.waiting;
  if (!h || seat === null || w?.kind !== 'ritVote' || !w.seats.includes(seat)) {
    return c.error(connId, 'not_allowed', 'You have no vote to cast');
  }
  if (!applyStep(c, voteRunItTwice(h.state, seat, m.agree))) c.error(connId, 'not_allowed', 'You have no vote to cast');
}

/** Control characters become spaces; the result is trimmed. */
function cleanText(raw: string): string {
  return raw.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' ').trim();
}

function chat(c: Ctx, connId: string, p: PlayerRec, m: Msg): void {
  const s = c.s;
  if (typeof m.text !== 'string') return c.error(connId, 'bad_request', '`text` must be a string');
  const text = cleanText(m.text);
  if (text.length === 0 || text.length > MAX_CHAT_LENGTH) {
    return c.error(connId, 'bad_request', `Messages must be 1 to ${MAX_CHAT_LENGTH} characters`);
  }
  const whisper = m.to !== undefined && m.to !== null;
  if (whisper && typeof m.to !== 'string') return c.error(connId, 'bad_request', '`to` must be a player id');
  if (s.settings.chat === 'off') return c.error(connId, 'not_allowed', 'Chat is turned off');
  if (s.settings.chat === 'seated' && p.seat === null) return c.error(connId, 'not_allowed', 'Only seated players can chat');
  let to: PlayerRec | null = null;
  if (whisper) {
    if (!s.settings.whispers) return c.error(connId, 'not_allowed', 'Whispers are turned off');
    const target = findPlayer(s, m.to);
    if (!target) return c.error(connId, 'bad_request', 'No such player');
    if (target.id === p.id) return c.error(connId, 'bad_request', 'You cannot whisper to yourself');
    if (target.isBot) return c.error(connId, 'not_allowed', 'You cannot whisper to a bot');
    to = target;
  }
  p.chatTimes = p.chatTimes.filter((t) => t > c.now - CHAT_RATE_WINDOW_MS && t <= c.now);
  if (p.chatTimes.length >= CHAT_RATE_COUNT) return c.error(connId, 'rate_limited', 'You are sending messages too fast');
  p.chatTimes.push(c.now);
  const message: ChatMessage = {
    id: s.nextChatId++,
    t: c.now,
    playerId: p.id,
    name: p.name,
    text,
    to: to ? { playerId: to.id, name: to.name } : null,
  };
  s.chat.push(message);
  if (s.chat.length > CHAT_HISTORY) s.chat.splice(0, s.chat.length - CHAT_HISTORY);
  for (const conn of s.conns) {
    if (canSeeChat(message, conn.playerId)) c.send(conn.id, { type: 'chat', message });
  }
}

function emote(c: Ctx, connId: string, p: PlayerRec, m: Msg): void {
  const emoji = m.emoji;
  if (typeof emoji !== 'string' || emoji.length === 0 || emoji.length > MAX_EMOTE_LENGTH || cleanText(emoji) !== emoji) {
    return c.error(connId, 'bad_request', 'Invalid emote');
  }
  if (m.target !== undefined && m.target !== null && typeof m.target !== 'string') return c.error(connId, 'bad_request', 'Invalid target');
  const target = findPlayer(c.s, m.target)?.id ?? null;
  if (c.now - p.lastEmoteAt < EMOTE_MIN_INTERVAL_MS && c.now >= p.lastEmoteAt) {
    return c.error(connId, 'rate_limited', 'Slow down');
  }
  p.lastEmoteAt = c.now;
  c.event({ t: 'emote', playerId: p.id, emoji, target });
}

function parseRecord(json: string): StoredHandRecord | null {
  try {
    return JSON.parse(json) as StoredHandRecord;
  } catch {
    return null;
  }
}

function getHands(c: Ctx, connId: string, p: PlayerRec, m: Msg): void {
  if (!c.s.settings.handHistory) return c.error(connId, 'not_allowed', 'Hand history is turned off');
  let before: number | null = null;
  if (m.before !== undefined && m.before !== null) {
    if (!isInt(m.before) || m.before < 1) return c.error(connId, 'bad_request', '`before` must be a hand number');
    before = m.before;
  }
  let limit = HANDS_PAGE_DEFAULT;
  if (m.limit !== undefined && m.limit !== null) {
    if (!isInt(m.limit) || m.limit < 1) return c.error(connId, 'bad_request', '`limit` must be a positive whole number');
    limit = Math.min(HANDS_PAGE_MAX, m.limit);
  }
  const raw = c.deps.store.listHands(before, limit + 1);
  const hands = raw
    .slice(0, limit)
    .map(parseRecord)
    .filter((r): r is StoredHandRecord => r !== null)
    .map((r) => summarizeHand(r, p.id));
  c.send(connId, { type: 'hands', hands, more: raw.length > limit });
}

function getHand(c: Ctx, connId: string, p: PlayerRec, m: Msg): void {
  if (!c.s.settings.handHistory) return c.error(connId, 'not_allowed', 'Hand history is turned off');
  if (!isInt(m.n) || m.n < 1) return c.error(connId, 'bad_request', '`n` must be a hand number');
  const raw = c.deps.store.getHand(m.n);
  const record = raw === null ? null : parseRecord(raw);
  if (!record) return c.error(connId, 'bad_request', `Hand #${fmtChips(m.n)} was not found`);
  c.send(connId, { type: 'hand', record: viewHandRecord(record, p.id) });
}
