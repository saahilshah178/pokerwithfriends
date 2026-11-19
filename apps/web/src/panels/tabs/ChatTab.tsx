import { MAX_CHAT_LENGTH } from '@pwf/shared';
import type { ChatMessage, RoomView } from '@pwf/shared';
import clsx from 'clsx';
import { ArrowDown, Check, ChevronDown, Lock, MessageSquare, Send, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { send } from '../../lib/connection';
import { useRoom } from '../../store/room';
import { useUI } from '../../store/ui';
import { EmptyState, nameColor, timeOfDay } from '../ui';
import { useStickToBottom } from '../useStickToBottom';
import { canWhisper, whisperTargets } from '../whisper';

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

  const whispersOn = view ? canWhisper(view) : false;
  const humans = new Set(view ? whisperTargets(view).map((p) => p.id) : []);
  const whisperTo = useUI((st) => st.whisperTo);
  const setWhisperTo = useUI((st) => st.setWhisperTo);
  // The chosen person left (or whispers were turned off): back to Everyone.
  const recipient = whispersOn && whisperTo !== null && humans.has(whisperTo) ? whisperTo : null;
  useEffect(() => {
    if (whisperTo !== null && recipient === null && view) setWhisperTo(null);
  }, [whisperTo, recipient, view, setWhisperTo]);
  const reply = whispersOn ? (id: string) => (humans.has(id) ? setWhisperTo(id) : undefined) : undefined;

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
              <ChatLine
                key={m.id}
                message={m}
                previous={chat[i - 1]}
                mine={m.playerId !== null && m.playerId === myId}
                reply={reply}
                replyable={humans}
              />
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
      <ChatInput blocked={blocked} recipient={recipient} />
    </div>
  );
}

function ChatLine({
  message,
  previous,
  mine,
  reply,
  replyable,
}: {
  message: ChatMessage;
  previous?: ChatMessage;
  mine: boolean;
  /** Pick someone as the whisper recipient; undefined when whispers are unavailable. */
  reply?: (playerId: string) => void;
  /** Ids of the humans that can be whispered to right now. */
  replyable: Set<string>;
}) {
  if (message.playerId === null) {
    return (
      <li className="my-1.5 px-2 text-center text-[11.5px] leading-snug text-faint" title={timeOfDay(message.t)}>
        {message.text}
      </li>
    );
  }
  const whisper = message.to;
  // Consecutive messages from one person within two minutes share a header.
  const continued =
    previous !== undefined &&
    previous.playerId === message.playerId &&
    previous.to?.playerId === whisper?.playerId &&
    message.t - previous.t < 2 * 60_000;
  const otherId = whisper ? (mine ? whisper.playerId : message.playerId) : message.playerId;
  const otherName = whisper ? (mine ? whisper.name : message.name) : message.name;
  const onReply = reply && replyable.has(otherId) && (whisper || !mine) ? () => reply(otherId) : undefined;
  return (
    <li className={clsx('group flex flex-col', mine ? 'items-end' : 'items-start', !continued && 'mt-2')}>
      {!continued && (
        <div className={clsx('mb-0.5 flex max-w-full items-baseline gap-2 px-1', mine && 'flex-row-reverse')}>
          {whisper ? (
            <WhisperLabel
              text={mine ? `You whispered to ${otherName}` : `${otherName} whispered to you`}
              onClick={onReply}
            />
          ) : onReply ? (
            <button
              type="button"
              onClick={onReply}
              title={`Whisper to ${message.name}`}
              className={clsx('truncate text-xs font-semibold hover:underline', nameColor(message.playerId))}
            >
              {message.name}
            </button>
          ) : (
            <span className={clsx('truncate text-xs font-semibold', mine ? 'text-accent' : nameColor(message.playerId))}>
              {mine ? 'You' : message.name}
            </span>
          )}
          <time className="shrink-0 text-[10px] tabular-nums text-faint">{timeOfDay(message.t)}</time>
        </div>
      )}
      <div
        title={timeOfDay(message.t, true)}
        className={clsx(
          'max-w-[85%] whitespace-pre-wrap break-words rounded-2xl px-3 py-1.5 text-sm leading-snug',
          whisper
            ? clsx('border border-gold/40 bg-gold/[0.12] text-ink', mine ? 'rounded-tr-md' : 'rounded-tl-md')
            : mine
              ? 'rounded-tr-md bg-accent-strong/20 text-ink'
              : 'rounded-tl-md bg-surface-2 text-ink',
        )}
      >
        {message.text}
      </div>
    </li>
  );
}

function WhisperLabel({ text, onClick }: { text: string; onClick?: () => void }) {
  const body = (
    <>
      <Lock size={11} className="shrink-0 self-center" aria-hidden="true" />
      <span className="truncate">{text}</span>
    </>
  );
  const cls = 'inline-flex min-w-0 items-center gap-1 text-xs font-semibold text-gold';
  return onClick ? (
    <button type="button" onClick={onClick} className={clsx(cls, 'hover:underline')} title="Reply privately">
      {body}
    </button>
  ) : (
    <span className={cls}>{body}</span>
  );
}

function ChatInput({ blocked, recipient }: { blocked: string | null; recipient: string | null }) {
  const [text, setText] = useState('');
  const view = useRoom((s) => s.view);
  const setWhisperTo = useUI((s) => s.setWhisperTo);
  const trimmed = text.trim();
  const target = recipient && view ? view.players.find((p) => p.id === recipient) : undefined;
  const submit = () => {
    if (!trimmed || blocked) return;
    const body = trimmed.slice(0, MAX_CHAT_LENGTH);
    if (send(target ? { type: 'chat', text: body, to: target.id } : { type: 'chat', text: body })) setText('');
  };
  const left = MAX_CHAT_LENGTH - text.length;
  return (
    <form
      className={clsx('border-t p-2.5', target ? 'border-gold/40 bg-gold/[0.07]' : 'border-line')}
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      {blocked ? (
        <p className="rounded-lg bg-surface-2 px-3 py-2.5 text-center text-xs text-muted">{blocked}</p>
      ) : (
        <>
          {target && (
            <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-gold">
              <Lock size={12} className="shrink-0" aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate">Private to {target.name}</span>
              <button
                type="button"
                className="inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-muted hover:bg-surface-3 hover:text-ink"
                onClick={() => setWhisperTo(null)}
                aria-label="Back to Everyone"
              >
                <X size={11} /> Everyone
              </button>
            </div>
          )}
          <div className="flex items-end gap-2">
            {view && canWhisper(view) && <RecipientPicker view={view} recipient={recipient} />}
            <div className="relative min-w-0 flex-1">
              <textarea
                rows={1}
                value={text}
                maxLength={MAX_CHAT_LENGTH}
                placeholder={target ? `Whisper to ${target.name}` : 'Message the table'}
                aria-label={target ? `Whisper to ${target.name}` : 'Chat message'}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => {
                  // Keep game hotkeys from firing while typing.
                  e.stopPropagation();
                  if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    submit();
                  }
                }}
                className={clsx(
                  'input block max-h-28 min-h-[38px] resize-none py-2 leading-snug [field-sizing:content]',
                  target && 'border-gold/50 focus:border-gold',
                )}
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
            <button
              type="submit"
              className="btn btn-primary h-[38px] w-[38px] shrink-0 p-0"
              disabled={!trimmed}
              aria-label={target ? 'Send whisper' : 'Send'}
            >
              {target ? <Lock size={15} /> : <Send size={16} />}
            </button>
          </div>
        </>
      )}
    </form>
  );
}

/** Compact "To" control: a button opening a list of Everyone plus each other human player. */
function RecipientPicker({ view, recipient }: { view: RoomView; recipient: string | null }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const setWhisperTo = useUI((s) => s.setWhisperTo);
  const targets = whisperTargets(view);
  const current = targets.find((p) => p.id === recipient);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [open]);

  const pick = (id: string | null) => {
    setWhisperTo(id);
    setOpen(false);
  };
  const option = (id: string | null, label: string, hint?: string) => {
    const selected = id === recipient;
    return (
      <li key={id ?? 'everyone'} role="presentation">
        <button
          type="button"
          role="option"
          aria-selected={selected}
          onClick={() => pick(id)}
          className={clsx(
            'flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-surface-3',
            selected && 'bg-surface-3/60',
          )}
        >
          {id !== null && <Lock size={12} className="shrink-0 text-gold" aria-hidden="true" />}
          <span className="min-w-0 flex-1 truncate">{label}</span>
          {hint && <span className="shrink-0 text-[10.5px] text-faint">{hint}</span>}
          {selected && <Check size={13} className="shrink-0 text-accent" />}
        </button>
      </li>
    );
  };

  return (
    <div ref={ref} className="relative shrink-0">
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`Send to: ${current?.name ?? 'Everyone'}`}
        onClick={() => setOpen((o) => !o)}
        className={clsx(
          'flex h-[38px] max-w-[7.5rem] items-center gap-1 rounded-lg border px-2 text-xs font-medium transition',
          current ? 'border-gold/50 bg-gold/15 text-gold' : 'border-line bg-surface-2 text-muted hover:text-ink',
        )}
      >
        {current ? <Lock size={12} className="shrink-0" aria-hidden="true" /> : <span className="text-faint">To</span>}
        <span className="min-w-0 truncate">{current?.name ?? 'Everyone'}</span>
        <ChevronDown size={12} className="shrink-0" />
      </button>
      {open && (
        <ul
          role="listbox"
          aria-label="Send to"
          className="absolute bottom-full left-0 z-20 mb-1.5 max-h-60 w-56 overflow-y-auto rounded-xl border border-line bg-surface py-1 shadow-pop animate-pop-in"
        >
          {option(null, 'Everyone', 'table chat')}
          {targets.map((p) => option(p.id, p.name, p.seat === null ? 'watching' : `seat ${p.seat + 1}`))}
          {targets.length === 0 && <li className="px-3 py-2 text-xs text-muted">No other players to whisper to.</li>}
        </ul>
      )}
    </div>
  );
}
