import { describe, expect, it } from 'vitest';
import type { ChatMessage, ServerMessage } from '../protocol';
import { CHAT_HISTORY } from './constants';
import { restoreRoom } from './index';
import { Harness, HOST_TOKEN, setupTable } from './testkit';
import type { RoomSnapshot } from './types';

/** Host 'h' and P1/P2 seated, P1 and P2 with a second tab, spectator 'spec'. */
function table(settings: Parameters<typeof setupTable>[0] = {}): Harness {
  const h = setupTable({ others: 2, ...settings });
  h.connect('p1b', 'token-p1-xyz');
  h.connect('p2b', 'token-p2-xyz');
  h.connect('spec', 'spectator-1', 'Spec');
  return h;
}

function lastError(h: Harness, conn: string) {
  return h.errors(conn).at(-1);
}

/** Everything sent to `conns` since `marks` was taken. */
function since(h: Harness, marks: Map<string, number>): Map<string, ServerMessage[]> {
  return new Map([...marks].map(([c, n]) => [c, h.messages(c).slice(n)]));
}

function mark(h: Harness, conns: string[]): Map<string, number> {
  return new Map(conns.map((c) => [c, h.messages(c).length]));
}

const ALL = ['h', 'p1', 'p1b', 'p2', 'p2b', 'spec'];

describe('whispers', () => {
  it('reach every tab of the sender and the recipient and nobody else', () => {
    const h = table();
    const m = mark(h, ALL);
    h.send('p1', { type: 'chat', text: '  meet me after  ', to: h.playerId('p2') });
    const got = since(h, m);
    const expected: ChatMessage = {
      id: expect.any(Number) as unknown as number,
      t: h.now,
      playerId: h.playerId('p1'),
      name: 'P1',
      text: 'meet me after',
      to: { playerId: h.playerId('p2'), name: 'P2' },
    };
    for (const c of ['p1', 'p1b', 'p2', 'p2b']) {
      expect(got.get(c)).toEqual([{ type: 'chat', message: expected }]);
    }
    for (const c of ['h', 'spec']) {
      expect(JSON.stringify(got.get(c))).not.toContain('meet me after');
      expect(got.get(c)!.filter((x) => x.type === 'chat')).toEqual([]);
    }
    // Nothing about it in any later state or welcome either.
    h.host({ cmd: 'start' });
    h.connect('spec2', 'spectator-2', 'Spec2');
    h.connect('h2', HOST_TOKEN);
    for (const c of ['h', 'h2', 'spec', 'spec2']) expect(JSON.stringify(h.messages(c))).not.toContain('meet me after');
    // A spectator can be whispered to as well, and the host can whisper.
    const m2 = mark(h, ALL);
    h.send('h', { type: 'chat', text: 'welcome aboard', to: h.playerId('spec') });
    const got2 = since(h, m2);
    for (const c of ['h', 'spec']) expect(got2.get(c)).toEqual([{ type: 'chat', message: expect.objectContaining({ text: 'welcome aboard' }) }]);
    for (const c of ['p1', 'p1b', 'p2', 'p2b']) expect(JSON.stringify(got2.get(c))).not.toContain('welcome aboard');
  });

  it('table chat carries to: null', () => {
    const h = table();
    h.send('p1', { type: 'chat', text: 'hello all' });
    for (const c of ALL) expect(h.last(c, 'chat')!.message.to).toBeNull();
  });

  it('welcome shows a whisper only to its two parties, also after a snapshot round trip', () => {
    const h = table();
    h.send('p1', { type: 'chat', text: 'public one' });
    h.send('p1', { type: 'chat', text: 'secret one', to: h.playerId('p2') });
    const check = () => {
      for (const c of ['p1', 'p2']) {
        h.connect(`${c}-re`, `token-${c}-xyz`);
        expect(h.last(`${c}-re`, 'welcome')!.chat.map((x) => x.text)).toEqual(['public one', 'secret one']);
      }
      for (const [c, token] of [['h-re', HOST_TOKEN], ['spec-re', 'spectator-1']] as const) {
        h.connect(c, token);
        const w = h.last(c, 'welcome')!;
        expect(w.chat.map((x) => x.text)).toEqual(['public one']);
        expect(JSON.stringify(w)).not.toContain('secret one');
      }
    };
    check();
    const snap = JSON.parse(JSON.stringify(h.room.snapshot())) as RoomSnapshot;
    h.room = restoreRoom(snap, h.deps);
    h.room.syncConnections([...h.live.keys()], h.now);
    h.room.takeOutgoing();
    h.clearInbox();
    check();
    expect(h.state.chat.find((x) => x.text === 'secret one')!.to).toEqual({ playerId: h.playerId('p2'), name: 'P2' });
  });

  it('whispers share the capped history with table chat', () => {
    const h = table();
    for (let i = 0; i < CHAT_HISTORY + 5; i++) {
      h.now += 1001;
      h.send('p1', { type: 'chat', text: `w${i}`, to: h.playerId('p2') });
    }
    expect(h.state.chat.length).toBe(CHAT_HISTORY);
    expect(h.state.chat.every((x) => x.to !== null)).toBe(true);
    h.connect('h-re', HOST_TOKEN);
    expect(h.last('h-re', 'welcome')!.chat).toEqual([]);
  });

  it('refusals', () => {
    const h = table({ sit: true });
    h.host({ cmd: 'addBot', level: 'easy' });
    const bot = h.state.players.find((p) => p.isBot)!.id;
    const nothingSent = (conn: string, msg: Record<string, unknown>, code: string, message: string) => {
      const m = mark(h, ALL);
      h.send(conn, { type: 'chat', text: 'nope nope', ...msg });
      expect(lastError(h, conn)).toEqual({ type: 'error', code, message, fatal: false });
      for (const [c, list] of since(h, m)) expect(list.filter((x) => x.type === 'chat'), c).toEqual([]);
    };
    nothingSent('p1', { to: h.playerId('p1') }, 'bad_request', 'You cannot whisper to yourself');
    nothingSent('p1', { to: bot }, 'not_allowed', 'You cannot whisper to a bot');
    nothingSent('p1', { to: 'p-nobody' }, 'bad_request', 'No such player');
    nothingSent('p1', { to: 42 }, 'bad_request', '`to` must be a player id');
    nothingSent('p1', { to: { id: h.playerId('p2') } }, 'bad_request', '`to` must be a player id');
    nothingSent('p1', { to: '' }, 'bad_request', 'No such player');
    // A kicked bot is gone from the room.
    h.host({ cmd: 'kick', playerId: bot });
    nothingSent('p1', { to: bot }, 'bad_request', 'No such player');

    h.host({ cmd: 'updateSettings', patch: { whispers: false } });
    nothingSent('p1', { to: h.playerId('p2') }, 'not_allowed', 'Whispers are turned off');
    h.send('p1', { type: 'chat', text: 'table chat still works' });
    expect(h.last('spec', 'chat')!.message.text).toBe('table chat still works');

    h.host({ cmd: 'updateSettings', patch: { whispers: true, chat: 'off' } });
    nothingSent('p1', { to: h.playerId('p2') }, 'not_allowed', 'Chat is turned off');

    h.host({ cmd: 'updateSettings', patch: { chat: 'seated' } });
    nothingSent('spec', { to: h.playerId('p1') }, 'not_allowed', 'Only seated players can chat');
    // A seated player may still whisper to a spectator.
    h.now += 6000;
    h.send('p1', { type: 'chat', text: 'you can watch', to: h.playerId('spec') });
    expect(h.last('spec', 'chat')!.message).toMatchObject({ text: 'you can watch', to: { playerId: h.playerId('spec') } });
    expect(JSON.stringify(h.messages('p2'))).not.toContain('you can watch');
    // A whisper to an absent (disconnected) player still lands in history for them.
    h.drop('p2');
    h.drop('p2b');
    h.send('p1', { type: 'chat', text: 'read this later', to: h.playerId('p2') });
    expect(h.last('p1', 'chat')!.message.text).toBe('read this later');
    h.connect('p2c', 'token-p2-xyz');
    expect(h.last('p2c', 'welcome')!.chat.map((x) => x.text)).toContain('read this later');
  });

  it('rate limiting is shared with table chat', () => {
    const h = table();
    for (let i = 0; i < 3; i++) h.send('p1', { type: 'chat', text: `t${i}` });
    for (let i = 0; i < 2; i++) h.send('p1', { type: 'chat', text: `w${i}`, to: h.playerId('p2') });
    h.send('p1', { type: 'chat', text: 'one too many', to: h.playerId('p2') });
    expect(lastError(h, 'p1')).toMatchObject({ code: 'rate_limited' });
    h.send('p1', { type: 'chat', text: 'table too' });
    expect(h.errors('p1').length).toBe(2);
    expect(JSON.stringify(h.messages('p2'))).not.toContain('one too many');
    h.now += 5001;
    h.send('p1', { type: 'chat', text: 'later', to: h.playerId('p2') });
    expect(h.last('p2', 'chat')!.message.text).toBe('later');
  });

  it('old snapshots: chat without `to` loads as table chat; missing whispers setting gets its default', () => {
    const h = table();
    h.send('p1', { type: 'chat', text: 'from before' });
    const snap = JSON.parse(JSON.stringify(h.room.snapshot())) as { chat: Record<string, unknown>[]; settings: Record<string, unknown> };
    for (const m of snap.chat) delete m.to;
    delete snap.settings.whispers;
    h.room = restoreRoom(snap as unknown as RoomSnapshot, h.deps);
    h.room.syncConnections([...h.live.keys()], h.now);
    h.room.takeOutgoing();
    expect(h.state.chat.map((m) => m.to)).toEqual([null]);
    expect(h.state.settings.whispers).toBe(true);
    h.connect('spec-re', 'spectator-1');
    expect(h.last('spec-re', 'welcome')!.chat).toEqual([expect.objectContaining({ text: 'from before', to: null })]);
    h.send('p1', { type: 'chat', text: 'still private', to: h.playerId('p2') });
    expect(h.last('p2', 'chat')!.message.text).toBe('still private');
  });
});
