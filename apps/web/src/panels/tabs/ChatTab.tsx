import { MAX_CHAT_LENGTH } from '@pwf/shared';
import type { ChatMessage } from '@pwf/shared';
import clsx from 'clsx';
import { ArrowDown, MessageSquare, Send } from 'lucide-react';
import { useEffect, useState } from 'react';
import { send } from '../../lib/connection';
import { useRoom } from '../../store/room';
import { EmptyState, nameColor, timeOfDay } from '../ui';
import { useStickToBottom } from '../useStickToBottom';

export function ChatTab() {
  const chat = useRoom((s) => s.chat);
  const markChatRead = useRoom((s) => s.markChatRead);
  const view = useRoom((s) => s.view);
  const myId = view?.you.playerId;
  const { ref, onScroll, pinned, unseen, scrollToBottom } = useStickToBottom<HTMLDivElement>(chat.length);

  // This tab is mounted only while visible, so everything that arrives is read.
  useEffect(() => {
    markChatRead();
  }, [chat.length, markChatRead]);

  const mode = view?.settings.chat ?? 'everyone';
  const blocked =
    mode === 'off'
      ? 'The host has turned chat off.'
      : mode === 'seated' && view?.you.seat === null
        ? 'Only seated players can chat. Take a seat to join in.'
        : null;

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div ref={ref} onScroll={onScroll} className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
        {chat.length === 0 ? (
          <EmptyState icon={MessageSquare} title="No messages yet" body="Say hi to the table." />
        ) : (
          <ol className="flex flex-col gap-0.5">
            {chat.map((m, i) => (
              <ChatLine key={m.id} message={m} previous={chat[i - 1]} mine={m.playerId !== null && m.playerId === myId} />
            ))}
          </ol>
        )}
      </div>
      {!pinned && unseen > 0 && (
        <button
          type="button"
          onClick={() => scrollToBottom(true)}
          className="btn btn-secondary btn-sm absolute bottom-[4.5rem] left-1/2 -translate-x-1/2 shadow-pop"
        >
          <ArrowDown size={13} /> New messages
        </button>
      )}
      <ChatInput blocked={blocked} />
    </div>
  );
}

function ChatLine({ message, previous, mine }: { message: ChatMessage; previous?: ChatMessage; mine: boolean }) {
  if (message.playerId === null) {
    return (
      <li className="my-1.5 px-2 text-center text-[11.5px] leading-snug text-faint" title={timeOfDay(message.t)}>
        {message.text}
      </li>
    );
  }
  // Consecutive messages from one person within two minutes share a header.
  const continued =
    previous !== undefined && previous.playerId === message.playerId && message.t - previous.t < 2 * 60_000;
  return (
    <li className={clsx('group flex flex-col', mine ? 'items-end' : 'items-start', !continued && 'mt-2')}>
      {!continued && (
        <div className={clsx('mb-0.5 flex max-w-full items-baseline gap-2 px-1', mine && 'flex-row-reverse')}>
          <span className={clsx('truncate text-xs font-semibold', mine ? 'text-accent' : nameColor(message.playerId))}>
            {mine ? 'You' : message.name}
          </span>
          <time className="shrink-0 text-[10px] tabular-nums text-faint">{timeOfDay(message.t)}</time>
        </div>
      )}
      <div
        title={timeOfDay(message.t, true)}
        className={clsx(
          'max-w-[85%] whitespace-pre-wrap break-words rounded-2xl px-3 py-1.5 text-sm leading-snug',
          mine ? 'rounded-tr-md bg-accent-strong/20 text-ink' : 'rounded-tl-md bg-surface-2 text-ink',
        )}
      >
        {message.text}
      </div>
    </li>
  );
}

function ChatInput({ blocked }: { blocked: string | null }) {
  const [text, setText] = useState('');
  const trimmed = text.trim();
  const submit = () => {
    if (!trimmed || blocked) return;
    if (send({ type: 'chat', text: trimmed.slice(0, MAX_CHAT_LENGTH) })) setText('');
  };
  const left = MAX_CHAT_LENGTH - text.length;
  return (
    <form
      className="border-t border-line p-2.5"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      {blocked ? (
        <p className="rounded-lg bg-surface-2 px-3 py-2.5 text-center text-xs text-muted">{blocked}</p>
      ) : (
        <div className="flex items-end gap-2">
          <div className="relative min-w-0 flex-1">
            <textarea
              rows={1}
              value={text}
              maxLength={MAX_CHAT_LENGTH}
              placeholder="Message the table"
              aria-label="Chat message"
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                // Keep game hotkeys from firing while typing.
                e.stopPropagation();
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  submit();
                }
              }}
              className="input block max-h-28 min-h-[38px] resize-none py-2 leading-snug [field-sizing:content]"
            />
            {left <= 50 && (
              <span
                className={clsx(
                  'pointer-events-none absolute bottom-1 right-2 text-[10px] tabular-nums',
                  left <= 10 ? 'text-danger' : 'text-faint',
                )}
              >
                {left}
              </span>
            )}
          </div>
          <button type="submit" className="btn btn-primary h-[38px] w-[38px] shrink-0 p-0" disabled={!trimmed} aria-label="Send">
            <Send size={16} />
          </button>
        </div>
      )}
    </form>
  );
}
