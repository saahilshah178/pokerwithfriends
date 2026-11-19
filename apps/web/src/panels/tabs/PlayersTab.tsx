import { MAX_NAME_LENGTH, SETTINGS_LIMITS } from '@pwf/shared';
import type { BotLevel, PlayerView, RoomView } from '@pwf/shared';
import clsx from 'clsx';
import {
  Armchair,
  Bot,
  Check,
  ChevronDown,
  Coffee,
  Crown,
  Hourglass,
  Pencil,
  Plus,
  Shuffle,
  Timer,
  Trophy,
  UserPlus,
  WifiOff,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { send, sendHost } from '../../lib/connection';
import { formatChips } from '../../lib/format';
import { cleanName, setName as saveName } from '../../lib/identity';
import { playerById, useRoom } from '../../store/room';
import { useUI } from '../../store/ui';
import { Avatar, ConfirmButton, NumberInput, SectionTitle, Segmented } from '../ui';

export function PlayersTab() {
  const view = useRoom((s) => s.view);
  const focusedPlayerId = useUI((s) => s.focusedPlayerId);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [flash, setFlash] = useState<{ id: string; n: number } | null>(null);

  // The table asks to focus a player when their seat is clicked.
  useEffect(() => {
    if (!focusedPlayerId) return;
    setExpanded(focusedPlayerId);
    setFlash((f) => ({ id: focusedPlayerId, n: (f?.n ?? 0) + 1 }));
    useUI.getState().focusPlayer(null);
    window.requestAnimationFrame(() => {
      document.getElementById(`pwf-player-${focusedPlayerId}`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    });
  }, [focusedPlayerId]);

  if (!view) return null;
  const isHost = view.you.isHost;
  const seated = view.players.filter((p) => p.seat !== null).sort((a, b) => (a.seat ?? 0) - (b.seat ?? 0));
  const watching = view.players.filter((p) => p.seat === null);
  const hasRequests = view.seatRequests.length > 0 || view.rebuyRequests.length > 0;

  const row = (p: PlayerView) => (
    <PlayerRow
      key={p.id}
      player={p}
      view={view}
      expanded={expanded === p.id}
      onToggle={() => setExpanded(expanded === p.id ? null : p.id)}
      flashKey={flash?.id === p.id ? flash.n : 0}
    />
  );

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <MeCard view={view} />

      {isHost && hasRequests && <Requests view={view} />}
      {!isHost && (view.you.seatRequested || view.you.rebuyRequested) && (
        <p className="mx-3 mt-3 flex items-center gap-2 rounded-lg border border-gold/30 bg-gold/10 px-3 py-2 text-xs text-ink">
          <Hourglass size={14} className="shrink-0 text-gold" />
          {view.you.seatRequested ? 'Waiting for the host to approve your seat.' : 'Waiting for the host to approve your rebuy.'}
        </p>
      )}

      <section className="mt-4">
        <div className="px-3">
          <SectionTitle>
            At the table · {seated.length}/{view.settings.maxSeats}
          </SectionTitle>
        </div>
        {seated.length === 0 ? (
          <p className="px-3 pb-2 text-xs text-muted">Nobody has sat down yet.</p>
        ) : (
          <ul className="divide-y divide-line/60 border-y border-line/60">{seated.map(row)}</ul>
        )}
      </section>

      <section className="mt-5">
        <div className="px-3">
          <SectionTitle>Watching · {watching.length}</SectionTitle>
        </div>
        {watching.length === 0 ? (
          <p className="px-3 pb-2 text-xs text-muted">No spectators.</p>
        ) : (
          <ul className="divide-y divide-line/60 border-y border-line/60">{watching.map(row)}</ul>
        )}
      </section>

      {isHost && <TableTools view={view} />}
      <div className="h-6" />
    </div>
  );
}

function MeCard({ view }: { view: RoomView }) {
  const myName = playerById(view, view.you.playerId)?.name ?? '';
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(myName);
  const clean = cleanName(value);
  const save = () => {
    if (!clean || clean === myName) {
      setEditing(false);
      return;
    }
    if (send({ type: 'setName', name: clean })) {
      saveName(clean);
      setEditing(false);
    }
  };
  return (
    <div className="border-b border-line bg-surface-2/40 px-3 py-3">
      <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-faint">Your name</p>
      {editing ? (
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <input
            className="input min-w-0 flex-1"
            value={value}
            autoFocus
            maxLength={MAX_NAME_LENGTH}
            aria-label="Your name"
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Escape') setEditing(false);
            }}
            onChange={(e) => setValue(e.target.value)}
          />
          <button type="submit" className="btn btn-primary px-3" disabled={!clean} aria-label="Save name">
            <Check size={16} />
          </button>
          <button type="button" className="btn btn-ghost px-3" onClick={() => setEditing(false)} aria-label="Cancel">
            <X size={16} />
          </button>
        </form>
      ) : (
        <div className="flex items-center gap-2">
          <Avatar name={myName} id={view.you.playerId} className="h-7 w-7" />
          <span className="min-w-0 flex-1 truncate text-sm font-semibold">{myName || 'Unnamed'}</span>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => {
              setValue(myName);
              setEditing(true);
            }}
          >
            <Pencil size={13} /> Rename
          </button>
        </div>
      )}
    </div>
  );
}

function Requests({ view }: { view: RoomView }) {
  return (
    <section className="mx-3 mt-3 overflow-hidden rounded-xl border border-gold/35 bg-gold/[0.06]">
      <h3 className="flex items-center gap-2 border-b border-gold/20 px-3 py-2 text-xs font-semibold text-gold">
        <Hourglass size={13} /> Waiting for you
      </h3>
      <ul className="divide-y divide-gold/15">
        {view.seatRequests.map((r) => (
          <RequestRow
            key={`seat-${r.playerId}`}
            name={r.name}
            detail={`wants seat ${r.seat + 1}`}
            onApprove={() => sendHost({ cmd: 'approveSeat', playerId: r.playerId })}
            onDeny={() => sendHost({ cmd: 'denySeat', playerId: r.playerId })}
          />
        ))}
        {view.rebuyRequests.map((id) => (
          <RequestRow
            key={`rebuy-${id}`}
            name={playerById(view, id)?.name ?? 'A player'}
            detail={`wants to rebuy for ${formatChips(view.settings.rebuyAmount)}`}
            onApprove={() => sendHost({ cmd: 'approveRebuy', playerId: id })}
            onDeny={() => sendHost({ cmd: 'denyRebuy', playerId: id })}
          />
        ))}
      </ul>
    </section>
  );
}

function RequestRow({ name, detail, onApprove, onDeny }: { name: string; detail: string; onApprove: () => void; onDeny: () => void }) {
  return (
    <li className="flex items-center gap-2 px-3 py-2">
      <p className="min-w-0 flex-1 text-sm leading-tight">
        <span className="block truncate font-semibold">{name}</span>
        <span className="block truncate text-xs text-muted">{detail}</span>
      </p>
      <button type="button" className="btn btn-ghost btn-sm" onClick={onDeny}>
        Deny
      </button>
      <button type="button" className="btn btn-primary btn-sm" onClick={onApprove}>
        Approve
      </button>
    </li>
  );
}

function Badge({ children, className, title }: { children: ReactNode; className?: string; title?: string }) {
  return (
    <span
      title={title}
      className={clsx('inline-flex items-center gap-1 rounded px-1.5 py-[1px] text-[10.5px] font-semibold leading-4', className)}
    >
      {children}
    </span>
  );
}

const BOT_LABEL: Record<BotLevel, string> = { easy: 'Easy', medium: 'Medium', hard: 'Hard' };

function PlayerRow({
  player: p,
  view,
  expanded,
  onToggle,
  flashKey,
}: {
  player: PlayerView;
  view: RoomView;
  expanded: boolean;
  onToggle: () => void;
  flashKey: number;
}) {
  const isHost = view.you.isHost;
  const isMe = p.id === view.you.playerId;
  const seatedRow = p.seat !== null;
  const canExpand = isHost && (seatedRow || (!isMe && !p.isBot));

  const details: ReactNode[] = [];
  if (seatedRow) details.push(`Seat ${(p.seat ?? 0) + 1}`);
  if (seatedRow) {
    details.push(
      <span key="tc" className="inline-flex items-center gap-0.5" title="Time chips left">
        <Timer size={11} />
        {p.timeChips}
      </span>,
    );
  }
  if (p.rebuys > 0) details.push(`${p.rebuys} rebuy${p.rebuys === 1 ? '' : 's'}`);

  return (
    <li id={`pwf-player-${p.id}`} key={flashKey} className={clsx(flashKey > 0 && 'pwf-focus-flash', expanded && 'bg-surface-2/50')}>
      <div
        className={clsx('flex items-center gap-2.5 px-3 py-2', canExpand && 'cursor-pointer hover:bg-surface-2/60')}
        onClick={canExpand ? onToggle : undefined}
        role={canExpand ? 'button' : undefined}
        tabIndex={canExpand ? 0 : undefined}
        aria-expanded={canExpand ? expanded : undefined}
        onKeyDown={(e) => {
          if (canExpand && (e.key === 'Enter' || e.key === ' ')) {
            e.preventDefault();
            onToggle();
          }
        }}
      >
        <div className="relative">
          <Avatar name={p.name} id={p.id} className={clsx(!p.connected && !p.isBot && 'opacity-50')} />
          {p.isBot && (
            <span className="absolute -bottom-1 -right-1 flex h-4 w-4 items-center justify-center rounded-full border border-surface bg-surface-3 text-info">
              <Bot size={10} />
            </span>
          )}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-1.5">
            <span className={clsx('truncate text-sm font-semibold', p.status === 'busted' && 'text-muted')}>{p.name}</span>
            {isMe && <span className="shrink-0 text-[11px] text-faint">(you)</span>}
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[11px] text-muted">
            {p.id === view.hostId && (
              <Badge className="bg-gold/15 text-gold">
                <Crown size={10} /> Host
              </Badge>
            )}
            {p.isBot && <Badge className="bg-info/15 text-info">Bot{p.botLevel ? ` · ${BOT_LABEL[p.botLevel]}` : ''}</Badge>}
            {p.status === 'away' && (
              <Badge className="bg-warn/15 text-warn">
                <Coffee size={10} /> Away
              </Badge>
            )}
            {p.status === 'busted' && <Badge className="bg-danger/15 text-danger">Busted</Badge>}
            {p.leaving && <Badge className="bg-warn/15 text-warn">Leaving after this hand</Badge>}
            {p.waitingForBigBlind && <Badge className="bg-surface-3 text-muted">Waiting for big blind</Badge>}
            {!p.connected && !p.isBot && (
              <Badge className="bg-surface-3 text-muted" title="Not connected right now">
                <WifiOff size={10} /> Offline
              </Badge>
            )}
            {p.place !== null && (
              <Badge className="bg-surface-3 text-ink">
                <Trophy size={10} /> #{p.place}
              </Badge>
            )}
            {details.map((d, i) => (
              <span key={i} className="inline-flex items-center gap-1.5 tabular-nums">
                {i > 0 && <span className="text-faint">·</span>}
                {d}
              </span>
            ))}
          </div>
        </div>
        {seatedRow && (
          <span className={clsx('chips shrink-0 text-right text-sm', p.stack === 0 ? 'text-faint' : 'text-ink')}>
            {formatChips(p.stack)}
          </span>
        )}
        {canExpand && (
          <ChevronDown size={15} className={clsx('shrink-0 text-faint transition-transform', expanded && 'rotate-180')} />
        )}
      </div>
      {canExpand && expanded && <HostActions player={p} view={view} />}
    </li>
  );
}

function HostActions({ player: p, view }: { player: PlayerView; view: RoomView }) {
  const isMe = p.id === view.you.playerId;
  const [stack, setStack] = useState(p.stack);
  const [chips, setChips] = useState(p.timeChips);
  // Follow the live values (hands played, time chips used) unless the host is editing them.
  const [shown, setShown] = useState({ stack: p.stack, chips: p.timeChips });
  if (shown.stack !== p.stack || shown.chips !== p.timeChips) {
    if (stack === shown.stack) setStack(p.stack);
    if (chips === shown.chips) setChips(p.timeChips);
    setShown({ stack: p.stack, chips: p.timeChips });
  }
  const emptySeats = view.seats.map((id, i) => (id === null ? i : -1)).filter((i) => i >= 0);
  const [seat, setSeat] = useState<number | ''>('');
  const L = SETTINGS_LIMITS;
  const stackOk = Number.isInteger(stack) && stack >= 0 && stack <= L.startingStack.max;
  const chipsOk = Number.isInteger(chips) && chips >= 0 && chips <= L.timeChips.max;

  return (
    <div className="space-y-2.5 px-3 pb-3 pt-1" onClick={(e) => e.stopPropagation()}>
      {p.seat !== null && (
        <>
          <ActionLine label="Stack" help="Applies between hands.">
            <NumberInput value={stack} onChange={setStack} invalid={!stackOk} ariaLabel={`Stack for ${p.name}`} className="min-w-0 flex-1" />
            <button
              type="button"
              className="btn btn-secondary shrink-0"
              disabled={!stackOk || stack === p.stack}
              onClick={() => sendHost({ cmd: 'setStack', playerId: p.id, stack })}
            >
              Set
            </button>
          </ActionLine>
          <ActionLine label="Time chips">
            <NumberInput value={chips} onChange={setChips} invalid={!chipsOk} ariaLabel={`Time chips for ${p.name}`} className="min-w-0 flex-1" />
            <button
              type="button"
              className="btn btn-secondary shrink-0"
              disabled={!chipsOk || chips === p.timeChips}
              onClick={() => sendHost({ cmd: 'setTimeChips', playerId: p.id, count: chips })}
            >
              Set
            </button>
          </ActionLine>
          <ActionLine label="Move to">
            <select
              className="input min-w-0 flex-1"
              value={seat}
              disabled={emptySeats.length === 0}
              aria-label={`Move ${p.name} to seat`}
              onChange={(e) => setSeat(e.target.value === '' ? '' : Number(e.target.value))}
            >
              <option value="">{emptySeats.length === 0 ? 'No empty seats' : 'Choose an empty seat'}</option>
              {emptySeats.map((s) => (
                <option key={s} value={s}>
                  Seat {s + 1}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="btn btn-secondary shrink-0"
              disabled={seat === ''}
              onClick={() => {
                if (seat === '') return;
                sendHost({ cmd: 'moveSeat', playerId: p.id, seat });
                setSeat('');
              }}
            >
              Move
            </button>
          </ActionLine>
        </>
      )}
      <div className="flex flex-wrap gap-2 pt-1">
        {p.seat !== null && (
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => sendHost({ cmd: 'setAway', playerId: p.id, away: p.status !== 'away' })}
          >
            <Coffee size={13} /> {p.status === 'away' ? 'Sit in' : 'Sit out'}
          </button>
        )}
        {!isMe && !p.isBot && (
          <ConfirmButton
            className="btn btn-secondary btn-sm"
            confirmLabel={`Make ${shortName(p.name)} host?`}
            onConfirm={() => sendHost({ cmd: 'transferHost', playerId: p.id })}
          >
            <Crown size={13} /> Make host
          </ConfirmButton>
        )}
        {p.seat !== null && (
          <ConfirmButton
            className="btn btn-sm border-danger/40 text-danger hover:bg-danger/10"
            confirmLabel={p.isBot ? 'Remove bot?' : `Remove ${shortName(p.name)}?`}
            onConfirm={() => sendHost({ cmd: 'kick', playerId: p.id })}
          >
            <X size={13} /> {p.isBot ? 'Remove bot' : isMe ? 'Stand up' : 'Remove from seat'}
          </ConfirmButton>
        )}
      </div>
    </div>
  );
}

function shortName(name: string): string {
  return name.length > 12 ? `${name.slice(0, 11)}…` : name;
}

function ActionLine({ label, help, children }: { label: string; help?: string; children: ReactNode }) {
  return (
    <div>
      <div className="mb-1 flex items-baseline justify-between">
        <span className="text-xs font-medium text-muted">{label}</span>
        {help && <span className="text-[10.5px] text-faint">{help}</span>}
      </div>
      <div className="flex gap-2">{children}</div>
    </div>
  );
}

function TableTools({ view }: { view: RoomView }) {
  const [level, setLevel] = useState<BotLevel>('medium');
  const [name, setName] = useState('');
  const free = view.seats.filter((s) => s === null).length;
  const lobby = view.phase === 'lobby';
  return (
    <section className="mx-3 mt-5 rounded-xl border border-line bg-surface-2/40 p-3">
      <SectionTitle>Table tools</SectionTitle>
      <div className="space-y-2">
        <p className="flex items-center gap-1.5 text-sm font-medium">
          <UserPlus size={15} className="text-muted" /> Add a bot
        </p>
        <Segmented
          size="sm"
          ariaLabel="Bot level"
          value={level}
          onChange={setLevel}
          options={[
            { value: 'easy', label: 'Easy' },
            { value: 'medium', label: 'Medium' },
            { value: 'hard', label: 'Hard' },
          ]}
        />
        <div className="flex gap-2">
          <input
            className="input min-w-0 flex-1"
            placeholder="Name (optional)"
            value={name}
            maxLength={MAX_NAME_LENGTH}
            aria-label="Bot name"
            onKeyDown={(e) => e.stopPropagation()}
            onChange={(e) => setName(e.target.value)}
          />
          <button
            type="button"
            className="btn btn-primary shrink-0"
            disabled={free === 0}
            title={free === 0 ? 'The table is full' : undefined}
            onClick={() => {
              const clean = cleanName(name);
              if (sendHost({ cmd: 'addBot', level, ...(clean ? { name: clean } : {}) })) setName('');
            }}
          >
            <Plus size={15} /> Add
          </button>
        </div>
        {free === 0 && <p className="text-xs text-faint">The table is full.</p>}
      </div>
      <div className="mt-4 border-t border-line pt-3">
        <button
          type="button"
          className="btn btn-secondary w-full"
          disabled={!lobby}
          onClick={() => sendHost({ cmd: 'shuffleSeats' })}
        >
          <Shuffle size={15} /> Shuffle seats
        </button>
        <p className="mt-1.5 flex items-center gap-1 text-xs text-faint">
          <Armchair size={12} className="shrink-0" />
          {lobby ? 'Randomly reorders everyone who is seated.' : 'Only before the game starts.'}
        </p>
      </div>
    </section>
  );
}
