/** Server side of every `HostCommand`. Only the host may send them. */
import { shuffleInPlace } from '../engine';
import { BOT_NAMES } from '../bots';
import type { BotLevel } from '../protocol';
import { applySettingsPatch, SETTINGS_LIMITS } from '../settings';
import { MAX_BLIND_LEVEL, MAX_STACK } from './constants';
import { blindsText, cleanName, describeSettingsChanges, fmtChips, uniqueName } from './format';
import { endGame, resetBlindProgress } from './flow';
import { applyStack, canRebuy, dropIfGone, grantRebuy, rebuyAllowed, sitPlayer, standPlayer } from './seats';
import {
  emptyBlindProgress,
  findPlayer,
  handLive,
  inLiveHand,
  levelBlinds,
  newPlayer,
  playerAtSeat,
  randomId,
  seatedPlayers,
  type Ctx,
  type PlayerRec,
} from './state';
import { hasOwn, isInt, isObject, type Msg } from './validate';

const BOT_LEVELS: readonly BotLevel[] = ['easy', 'medium', 'hard'];

export function handleHostCommand(c: Ctx, connId: string, p: PlayerRec, m: Msg): void {
  if (p.id !== c.s.hostId) return c.error(connId, 'not_host', 'Only the host can do that');
  const s = c.s;
  const notAllowed = (message: string) => c.error(connId, 'not_allowed', message);
  const bad = (message: string) => c.error(connId, 'bad_request', message);
  const target = (): PlayerRec | null => {
    const t = findPlayer(s, m.playerId);
    if (!t) bad('No such player');
    return t ?? null;
  };

  switch (m.cmd) {
    case 'updateSettings':
      return updateSettings(c, connId, m);

    case 'start': {
      if (s.phase !== 'lobby') return notAllowed('The game has already started');
      if (seatedPlayers(s).filter((q) => q.stack > 0).length < 2) return notAllowed('At least two seated players with chips are needed');
      s.phase = 'running';
      s.result = null;
      c.log('host', 'The host started the game');
      c.touch();
      return;
    }

    case 'pause':
      if (s.phase !== 'running') return notAllowed('The game is not running');
      s.phase = 'paused';
      s.stopAfterHand = false;
      c.log('host', handLive(s) ? 'The host paused the game (the current hand will finish)' : 'The host paused the game');
      c.touch();
      return;

    case 'resume':
      if (s.phase !== 'paused') return notAllowed('The game is not paused');
      s.phase = 'running';
      c.log('host', 'The host resumed the game');
      c.touch();
      return;

    case 'stopAfterHand': {
      if (typeof m.value !== 'boolean') return bad('`value` must be true or false');
      if (!m.value) {
        if (s.stopAfterHand) {
          s.stopAfterHand = false;
          c.log('host', 'The host cancelled the pause after this hand');
          c.touch();
        }
        return;
      }
      if (s.phase !== 'running') return notAllowed('The game is not running');
      if (!handLive(s)) {
        s.phase = 'paused';
        c.log('host', 'The host paused the game');
      } else {
        s.stopAfterHand = true;
        c.log('host', 'The host will pause the game after this hand');
      }
      c.touch();
      return;
    }

    case 'endGame':
      if (s.phase !== 'running' && s.phase !== 'paused') return notAllowed('No game in progress');
      if (handLive(s)) {
        if (!s.endAfterHand) {
          s.endAfterHand = true;
          c.log('host', 'The host will end the game after this hand');
          c.touch();
        }
        return;
      }
      c.log('host', 'The host ended the game');
      endGame(c);
      return;

    case 'newGame':
      if (handLive(s)) return notAllowed('Wait for the hand to finish');
      return newGame(c);

    case 'approveSeat': {
      const req = s.seatRequests.find((r) => r.playerId === m.playerId);
      if (!req) return notAllowed('No such seat request');
      s.seatRequests = s.seatRequests.filter((r) => r !== req);
      const t = findPlayer(s, req.playerId);
      c.touch();
      if (!t || t.seat !== null || playerAtSeat(s, req.seat) || req.seat >= s.settings.maxSeats || s.phase === 'ended') {
        return notAllowed('That seat is no longer available');
      }
      c.log('host', `The host let ${t.name} sit down`);
      sitPlayer(c, t, req.seat);
      return;
    }

    case 'denySeat': {
      const req = s.seatRequests.find((r) => r.playerId === m.playerId);
      if (!req) return notAllowed('No such seat request');
      s.seatRequests = s.seatRequests.filter((r) => r !== req);
      c.log('host', `The host declined ${findPlayer(s, req.playerId)?.name ?? 'a player'}'s seat request`);
      c.touch();
      return;
    }

    case 'approveRebuy': {
      if (typeof m.playerId !== 'string' || !s.rebuyRequests.includes(m.playerId)) return notAllowed('No such rebuy request');
      s.rebuyRequests = s.rebuyRequests.filter((id) => id !== m.playerId);
      c.touch();
      const t = findPlayer(s, m.playerId);
      if (!t || !canRebuy(s, t)) return notAllowed('That player cannot rebuy now');
      c.log('host', `The host approved ${t.name}'s rebuy`);
      grantRebuy(c, t);
      return;
    }

    case 'denyRebuy': {
      if (typeof m.playerId !== 'string' || !s.rebuyRequests.includes(m.playerId)) return notAllowed('No such rebuy request');
      s.rebuyRequests = s.rebuyRequests.filter((id) => id !== m.playerId);
      const t = findPlayer(s, m.playerId);
      c.log('host', `The host declined ${t?.name ?? 'a player'}'s rebuy`);
      c.touch();
      return;
    }

    case 'kick': {
      const t = target();
      if (!t) return;
      if (t.seat === null) return notAllowed('That player is not seated');
      c.log('host', `The host removed ${t.name} from the table${inLiveHand(s, t.id) ? ' (after this hand)' : ''}`);
      standPlayer(c, t, true);
      return;
    }

    case 'setStack': {
      const t = target();
      if (!t) return;
      if (!isInt(m.stack) || m.stack < 0 || m.stack > MAX_STACK) return bad('Invalid stack');
      if (s.phase === 'ended') return notAllowed('The game is over. Start a new game to change stacks.');
      if (!t.boughtIn) return notAllowed('That player has not bought in');
      if (inLiveHand(s, t.id)) {
        t.pendingStack = m.stack;
        c.log('host', `The host will set ${t.name}'s stack to ${fmtChips(m.stack)} after this hand`);
        c.touch();
        return;
      }
      c.log('host', `The host set ${t.name}'s stack to ${fmtChips(m.stack)}`);
      applyStack(c, t, m.stack);
      return;
    }

    case 'setAway': {
      const t = target();
      if (!t) return;
      if (typeof m.away !== 'boolean') return bad('`away` must be true or false');
      if (t.seat === null) return notAllowed('That player is not seated');
      t.timeouts = 0;
      if (t.away === m.away) return;
      t.away = m.away;
      c.log('host', m.away ? `The host marked ${t.name} as away` : `The host marked ${t.name} as back`);
      c.touch();
      return;
    }

    case 'setTimeChips': {
      const t = target();
      if (!t) return;
      if (!isInt(m.count) || m.count < 0 || m.count > SETTINGS_LIMITS.timeChips.max) return bad('Invalid time chip count');
      t.timeChips = m.count;
      c.log('host', `The host gave ${t.name} ${m.count} time chip${m.count === 1 ? '' : 's'}`);
      c.touch();
      return;
    }

    case 'moveSeat': {
      const t = target();
      if (!t) return;
      if (!isInt(m.seat) || m.seat < 0 || m.seat >= s.settings.maxSeats) return bad('No such seat');
      if (t.seat === null) return notAllowed('That player is not seated');
      if (handLive(s)) return notAllowed('Seats can only be changed between hands');
      if (t.seat === m.seat) return;
      if (playerAtSeat(s, m.seat)) return c.error(connId, 'seat_taken', 'That seat is taken');
      const seat = m.seat;
      c.log('host', `The host moved ${t.name} from seat ${t.seat + 1} to seat ${seat + 1}`);
      t.seat = seat;
      s.seatRequests = s.seatRequests.filter((r) => r.seat !== seat);
      c.touch();
      return;
    }

    case 'shuffleSeats': {
      if (s.phase !== 'lobby' || handLive(s)) return notAllowed('Seats can only be shuffled before the game starts');
      const seated = seatedPlayers(s);
      const seats = Array.from({ length: s.settings.maxSeats }, (_, i) => i);
      shuffleInPlace(seats, c.deps.randomInt);
      seated.forEach((q, i) => (q.seat = seats[i]!));
      const taken = new Set(seated.map((q) => q.seat));
      s.seatRequests = s.seatRequests.filter((r) => !taken.has(r.seat));
      c.log('host', 'The host shuffled the seats');
      c.touch();
      return;
    }

    case 'transferHost': {
      const t = target();
      if (!t) return;
      if (t.isBot) return notAllowed('A bot cannot be the host');
      if (t.id === s.hostId) return;
      const old = p;
      s.hostId = t.id;
      c.log('host', `${old.name} made ${t.name} the host`);
      c.touch();
      dropIfGone(c, old);
      return;
    }

    case 'addBot':
      return addBot(c, connId, m);

    case 'setBlindLevel': {
      if (!isInt(m.level) || m.level < 1 || m.level > MAX_BLIND_LEVEL) return bad(`Level must be 1 to ${MAX_BLIND_LEVEL}`);
      resetBlindProgress(c, m.level - 1);
      const lvl = levelBlinds(s.settings, m.level - 1);
      c.event({ t: 'blindsUp', level: m.level, sb: lvl.sb, bb: lvl.bb, ante: lvl.ante });
      c.log('host', `The host set the blinds to level ${m.level}: ${blindsText(lvl.sb, lvl.bb, lvl.ante)}${handLive(s) ? ' from the next hand' : ''}`);
      return;
    }

    default:
      return bad('Unknown host command');
  }
}

function updateSettings(c: Ctx, connId: string, m: Msg): void {
  const s = c.s;
  if (!isObject(m.patch)) return c.error(connId, 'bad_request', '`patch` must be an object');
  const patch = m.patch;
  const before = s.settings;
  const next = applySettingsPatch(before, patch);
  if (next.maxSeats < before.maxSeats && s.players.some((q) => !q.removed && q.seat !== null && q.seat >= next.maxSeats)) {
    next.maxSeats = before.maxSeats;
    c.error(connId, 'not_allowed', 'Seats cannot be removed while someone sits in them');
  }
  if (next.startingStack !== before.startingStack && before.rebuyAmount === before.startingStack && !hasOwn(patch, 'rebuyAmount')) {
    next.rebuyAmount = next.startingStack;
  }
  const changes = describeSettingsChanges(before, next);
  if (changes.length === 0) return;
  s.settings = next;
  s.seatRequests = s.seatRequests.filter((r) => r.seat < next.maxSeats);
  s.rebuyRequests = s.rebuyRequests.filter((id) => {
    const q = findPlayer(s, id);
    return !!q && rebuyAllowed(s, q);
  });

  // Before the first hand, the host can still set up the table for everyone who has sat down.
  if (s.phase === 'lobby' && s.handCount === 0 && s.hand === null) {
    for (const q of s.players.filter((x) => x.boughtIn)) {
      if (next.startingStack !== before.startingStack) {
        q.stack = next.startingStack;
        q.buyIn = next.startingStack;
        q.cashOut = 0;
      }
      if (next.timeChips !== before.timeChips) q.timeChips = next.timeChips;
    }
  }

  const inGame = s.phase === 'running' || s.phase === 'paused';
  const baseChanged = next.smallBlind !== before.smallBlind || next.bigBlind !== before.bigBlind || next.ante !== before.ante;
  if (baseChanged && inGame) resetBlindProgress(c, 0);
  else if (next.blindSchedule.mode !== before.blindSchedule.mode) resetBlindProgress(c, s.blinds.level);

  c.log('host', `The host changed ${changes.join(', ')}`);
  c.touch();
}

function addBot(c: Ctx, connId: string, m: Msg): void {
  const s = c.s;
  if (!BOT_LEVELS.includes(m.level as BotLevel)) return c.error(connId, 'bad_request', 'Bot level must be easy, medium or hard');
  if (m.name !== undefined && m.name !== null && typeof m.name !== 'string') return c.error(connId, 'bad_request', 'Invalid bot name');
  if (s.phase === 'ended') return c.error(connId, 'not_allowed', 'The game is over');
  let seat: number;
  if (m.seat !== undefined && m.seat !== null) {
    if (!isInt(m.seat) || m.seat < 0 || m.seat >= s.settings.maxSeats) return c.error(connId, 'bad_request', 'No such seat');
    if (playerAtSeat(s, m.seat)) return c.error(connId, 'seat_taken', 'That seat is taken');
    seat = m.seat;
  } else {
    const free = Array.from({ length: s.settings.maxSeats }, (_, i) => i).find((i) => !playerAtSeat(s, i));
    if (free === undefined) return c.error(connId, 'room_full', 'Every seat is taken');
    seat = free;
  }
  const inUse = new Set(s.players.filter((q) => !q.removed).map((q) => q.name));
  let name = cleanName(m.name);
  if (name) name = uniqueName(name, [...inUse]);
  if (!name) {
    name = BOT_NAMES.find((n) => !inUse.has(n)) ?? '';
    for (let k = 1; !name; k++) if (!inUse.has(`Bot ${k}`)) name = `Bot ${k}`;
  }
  const bot = newPlayer(randomId(c, 'b'), null, name);
  bot.isBot = true;
  bot.botLevel = m.level as BotLevel;
  s.players.push(bot);
  c.log('host', `The host added ${name} (${bot.botLevel} bot)`);
  sitPlayer(c, bot, seat);
}

function newGame(c: Ctx): void {
  const s = c.s;
  const st = s.settings;
  s.players = s.players.filter((q) => !q.removed);
  for (const q of s.players) {
    q.buyIn = 0;
    q.cashOut = 0;
    q.rebuys = 0;
    q.place = null;
    q.boughtIn = false;
    q.pendingStack = null;
    q.leaving = null;
    q.timeouts = 0;
    if (q.seat !== null) {
      q.boughtIn = true;
      q.stack = st.startingStack;
      q.buyIn = st.startingStack;
      q.timeChips = st.timeChips;
    } else {
      q.stack = 0;
      q.timeChips = 0;
    }
  }
  for (const q of [...s.players]) dropIfGone(c, q);
  s.stats = {};
  s.handCount = 0;
  s.hand = null;
  s.buttonSeat = null;
  s.blinds = emptyBlindProgress();
  s.result = null;
  s.rebuyRequests = [];
  s.stopAfterHand = false;
  s.endAfterHand = false;
  s.nextHandAt = null;
  s.phase = 'lobby';
  c.resetHistory();
  c.log('host', 'The host started a new game');
  c.touch();
}
