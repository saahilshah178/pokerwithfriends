import { DEFAULT_SETTINGS, MAX_NAME_LENGTH, ROOM_CODE_LENGTH, SETTINGS_LIMITS } from '@pwf/shared';
import type { BlindScheduleMode, RoomSettings } from '@pwf/shared';
import clsx from 'clsx';
import {
  ArrowRight,
  Bot,
  ChartColumn,
  ChevronDown,
  Clock,
  Crown,
  History,
  Link2,
  Loader2,
  LogIn,
  Plus,
  Smartphone,
  Spade,
  Wallet,
  X,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useState } from 'react';
import type { ReactNode } from 'react';
import { PlayingCard } from '../components/PlayingCard';
import { createRoom, getRoomInfo, normalizeRoomCode } from '../lib/api';
import { formatChips } from '../lib/format';
import { cleanName, forgetRoom, getName, getRecentRooms, setName } from '../lib/identity';
import type { RecentRoom } from '../lib/identity';
import { navigate } from '../lib/router';
import '../panels/panels.css';
import { NumberInput, Segmented } from '../panels/ui';

/** Turns fetch failures into one sentence a player can act on. */
function problem(error: unknown, action: string): string {
  if (error instanceof TypeError) return 'Can’t reach the game server. Check your connection and try again.';
  if (error instanceof Error && /\(5\d\d\)/.test(error.message)) return `The game server had a problem ${action}. Try again in a moment.`;
  return error instanceof Error ? error.message : `Something went wrong ${action}.`;
}

/** Landing page at "/": create a room or join one by code. */
export function Home() {
  const [recent, setRecent] = useState<RecentRoom[]>(getRecentRooms);
  return (
    <div className="pwf-home-glow min-h-dvh overflow-x-hidden">
      <div className="mx-auto max-w-5xl px-4 pb-16 pt-5 sm:px-6">
        <header className="flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-accent-strong text-accent-ink shadow-pop">
            <Spade size={19} fill="currentColor" />
          </span>
          <span className="text-[15px] font-bold tracking-tight">Poker with Friends</span>
        </header>

        <section className="mt-10 grid grid-cols-1 items-center gap-8 sm:mt-14 md:grid-cols-[1.1fr_1fr]">
          <div>
            <p className="pill mb-4 border-accent/30 bg-accent/10 text-accent">No-Limit Texas Hold’em</p>
            <h1 className="text-[2.15rem] font-extrabold leading-[1.08] tracking-tight sm:text-5xl">
              Your home game,
              <br />
              <span className="text-accent">one link away.</span>
            </h1>
            <p className="mt-4 max-w-md text-base text-muted sm:text-lg">
              Start a private table, send your friends the link, and deal. No sign-ups, no downloads.
            </p>
          </div>
          <HeroCards />
        </section>

        <section className="mt-10 grid grid-cols-1 gap-4 md:grid-cols-[1.25fr_1fr]">
          <CreateCard />
          <div className="flex min-w-0 flex-col gap-4">
            <JoinCard />
            <RecentRooms
              rooms={recent}
              onForget={(code) => {
                forgetRoom(code);
                setRecent(getRecentRooms());
              }}
            />
          </div>
        </section>

        <Features />

        <footer className="mt-14 border-t border-line pt-5 text-xs text-faint">
          Poker with Friends · private No-Limit Hold’em tables for you and your friends.
        </footer>
      </div>
    </div>
  );
}

function HeroCards() {
  return (
    <div className="relative mx-auto hidden h-44 w-full max-w-sm select-none sm:block md:h-56" aria-hidden="true">
      <div className="pwf-felt-swatch absolute inset-x-6 bottom-0 top-8 rounded-[999px] shadow-pop" />
      <div className="absolute left-1/2 top-2 flex -translate-x-1/2 items-end">
        <PlayingCard card="As" size="xl" className="-rotate-12 translate-y-2" />
        <PlayingCard card="Kh" size="xl" className="-ml-6 rotate-6" />
      </div>
      <div className="absolute bottom-7 left-1/2 flex -translate-x-1/2 gap-1.5">
        {(['Qs', 'Jh', 'Ts'] as const).map((c) => (
          <PlayingCard key={c} card={c} size="sm" />
        ))}
        <PlayingCard card={null} size="sm" />
        <PlayingCard card={null} size="sm" />
      </div>
    </div>
  );
}

function Card({ title, icon: Icon, children, className }: { title: string; icon: LucideIcon; children: ReactNode; className?: string }) {
  return (
    <div className={clsx('panel min-w-0 p-5 shadow-pop sm:p-6', className)}>
      <h2 className="flex items-center gap-2 text-lg font-semibold">
        <Icon size={18} className="text-accent" /> {title}
      </h2>
      <div className="mt-4">{children}</div>
    </div>
  );
}

type GameOptions = Pick<RoomSettings, 'startingStack' | 'smallBlind' | 'bigBlind' | 'turnTimeSec'> & {
  blindMode: BlindScheduleMode;
  blindInterval: number;
};

const TIMER_OPTIONS = [0, 15, 30, 60];

function CreateCard() {
  const [name, setNameValue] = useState(getName);
  const [open, setOpen] = useState(false);
  const [opts, setOpts] = useState<GameOptions>({
    startingStack: DEFAULT_SETTINGS.startingStack,
    smallBlind: DEFAULT_SETTINGS.smallBlind,
    bigBlind: DEFAULT_SETTINGS.bigBlind,
    turnTimeSec: DEFAULT_SETTINGS.turnTimeSec,
    blindMode: DEFAULT_SETTINGS.blindSchedule.mode,
    blindInterval: DEFAULT_SETTINGS.blindSchedule.interval,
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const clean = cleanName(name);
  const L = SETTINGS_LIMITS;

  const errors: Partial<Record<keyof GameOptions, string>> = {};
  const intIn = (v: number, min: number, max: number) => Number.isInteger(v) && v >= min && v <= max;
  if (!intIn(opts.startingStack, L.startingStack.min, L.startingStack.max)) errors.startingStack = 'Enter a stack size.';
  if (!intIn(opts.bigBlind, L.bigBlind.min, L.bigBlind.max)) errors.bigBlind = 'Enter the big blind.';
  if (!intIn(opts.smallBlind, L.smallBlind.min, L.smallBlind.max)) errors.smallBlind = 'Enter the small blind.';
  else if (!errors.bigBlind && opts.smallBlind > opts.bigBlind) errors.smallBlind = 'Must not exceed the big blind.';
  if (opts.blindMode !== 'off' && !intIn(opts.blindInterval, L.blindInterval.min, L.blindInterval.max)) {
    errors.blindInterval = `${L.blindInterval.min}–${L.blindInterval.max}.`;
  }
  if (opts.turnTimeSec !== 0 && !intIn(opts.turnTimeSec, L.turnTimeSec.min, L.turnTimeSec.max)) {
    errors.turnTimeSec = `${L.turnTimeSec.min}–${L.turnTimeSec.max} seconds.`;
  }
  const valid = Object.keys(errors).length === 0;
  const set = <K extends keyof GameOptions>(key: K, value: GameOptions[K]) => setOpts((o) => ({ ...o, [key]: value }));

  const submit = async () => {
    if (!clean) {
      setError('Enter your name first.');
      return;
    }
    if (!valid) {
      setOpen(true);
      return;
    }
    setBusy(true);
    setError(null);
    setName(clean);
    const settings: Partial<RoomSettings> = {
      startingStack: opts.startingStack,
      smallBlind: opts.smallBlind,
      bigBlind: opts.bigBlind,
      turnTimeSec: opts.turnTimeSec,
      rebuyAmount: opts.startingStack,
      blindSchedule: { ...DEFAULT_SETTINGS.blindSchedule, mode: opts.blindMode, interval: opts.blindInterval },
    };
    try {
      const code = await createRoom(clean, settings);
      navigate(`/room/${code}`);
    } catch (e) {
      setError(problem(e, 'creating the room'));
      setBusy(false);
    }
  };

  const unit = opts.blindMode === 'hands' ? 'hands' : opts.blindMode === 'orbits' ? 'orbits' : 'minutes';
  const summary = `${formatChips(opts.startingStack || 0)} chips · blinds ${formatChips(opts.smallBlind || 0)}/${formatChips(opts.bigBlind || 0)} · ${
    opts.blindMode === 'off' ? 'fixed blinds' : `up every ${opts.blindInterval || '?'} ${unit}`
  } · ${opts.turnTimeSec === 0 ? 'no timer' : `${opts.turnTimeSec}s timer`}`;

  return (
    <Card title="Host a game" icon={Plus}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <label className="label" htmlFor="home-name">
          Your name
        </label>
        <input
          id="home-name"
          className="input h-11 text-base sm:text-sm"
          value={name}
          maxLength={MAX_NAME_LENGTH}
          placeholder="e.g. Alex"
          autoComplete="nickname"
          onChange={(e) => {
            setNameValue(e.target.value);
            setError(null);
          }}
        />

        <div className="mt-4 rounded-xl border border-line bg-bg/50">
          <button
            type="button"
            className="flex w-full items-center gap-3 px-4 py-3 text-left"
            aria-expanded={open}
            onClick={() => setOpen(!open)}
          >
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium">Game options</span>
              <span className="block truncate text-xs text-muted">{summary}</span>
            </span>
            <ChevronDown size={17} className={clsx('shrink-0 text-muted transition-transform', open && 'rotate-180')} />
          </button>
          {open && (
            <div className="space-y-4 border-t border-line px-4 pb-4 pt-3.5">
              <div className="grid grid-cols-3 gap-3">
                <Opt label="Starting stack" error={errors.startingStack}>
                  <NumberInput value={opts.startingStack} onChange={(v) => set('startingStack', v)} invalid={!!errors.startingStack} ariaLabel="Starting stack" />
                </Opt>
                <Opt label="Small blind" error={errors.smallBlind}>
                  <NumberInput value={opts.smallBlind} onChange={(v) => set('smallBlind', v)} invalid={!!errors.smallBlind} ariaLabel="Small blind" />
                </Opt>
                <Opt label="Big blind" error={errors.bigBlind}>
                  <NumberInput value={opts.bigBlind} onChange={(v) => set('bigBlind', v)} invalid={!!errors.bigBlind} ariaLabel="Big blind" />
                </Opt>
              </div>
              {!errors.startingStack && !errors.bigBlind && (
                <p className="-mt-2 text-xs text-faint">
                  That is {Math.round(opts.startingStack / opts.bigBlind)} big blinds each.
                </p>
              )}
              <div>
                <span className="label">Blind increases</span>
                <Segmented<BlindScheduleMode>
                  size="sm"
                  ariaLabel="Blind increases"
                  value={opts.blindMode}
                  onChange={(v) => set('blindMode', v)}
                  options={[
                    { value: 'off', label: 'Off' },
                    { value: 'hands', label: 'Hands' },
                    { value: 'orbits', label: 'Orbits' },
                    { value: 'minutes', label: 'Minutes' },
                  ]}
                />
                {opts.blindMode !== 'off' && (
                  <div className="mt-2 flex items-center gap-2 text-sm text-muted">
                    <span>Every</span>
                    <NumberInput
                      className="w-20"
                      value={opts.blindInterval}
                      onChange={(v) => set('blindInterval', v)}
                      invalid={!!errors.blindInterval}
                      ariaLabel="Blind interval"
                    />
                    <span>{unit}, blinds go up ×{DEFAULT_SETTINGS.blindSchedule.multiplier}.</span>
                  </div>
                )}
              </div>
              <div>
                <span className="label">Turn timer</span>
                <Segmented<number>
                  size="sm"
                  ariaLabel="Turn timer"
                  value={TIMER_OPTIONS.includes(opts.turnTimeSec) ? opts.turnTimeSec : -1}
                  onChange={(v) => set('turnTimeSec', v)}
                  options={TIMER_OPTIONS.map((s) => ({ value: s, label: s === 0 ? 'No limit' : `${s}s` }))}
                />
              </div>
              <p className="text-xs text-faint">Everything else, like rebuys, antes and run it twice, can be changed from the table.</p>
            </div>
          )}
        </div>

        {error && (
          <p className="mt-3 rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 text-sm text-ink" role="alert">
            {error}
          </p>
        )}
        <button type="submit" className="btn btn-primary btn-lg mt-4 w-full" disabled={busy}>
          {busy ? <Loader2 size={18} className="animate-spin" /> : <Plus size={18} />}
          {busy ? 'Creating room…' : 'Create room'}
        </button>
        <p className="mt-2 text-center text-xs text-faint">You will be the host and control every setting.</p>
      </form>
    </Card>
  );
}

function Opt({ label, error, children }: { label: string; error?: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <span className="label truncate">{label}</span>
      {children}
      {error && <p className="mt-1 text-[11px] leading-tight text-danger">{error}</p>}
    </div>
  );
}

function JoinCard() {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ready = code.length === ROOM_CODE_LENGTH;

  const submit = async () => {
    if (!ready) {
      setError(`Room codes have ${ROOM_CODE_LENGTH} characters.`);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const info = await getRoomInfo(code);
      if (!info.exists) {
        setError(`There is no room ${code}. Check the code with your host.`);
        setBusy(false);
        return;
      }
      navigate(`/room/${code}`);
    } catch (e) {
      setError(problem(e, 'looking up the room'));
      setBusy(false);
    }
  };

  return (
    <Card title="Join a game" icon={LogIn}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <label className="label" htmlFor="home-code">
          Room code or invite link
        </label>
        <div className="flex gap-2">
          <input
            id="home-code"
            className={clsx(
              'input h-11 min-w-0 flex-1 font-mono text-base uppercase tracking-[0.25em] placeholder:tracking-normal placeholder:normal-case placeholder:font-sans',
              error && 'border-danger',
            )}
            value={code}
            placeholder="ABC123 or paste a link"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            onChange={(e) => {
              setCode(normalizeRoomCode(e.target.value).slice(0, ROOM_CODE_LENGTH));
              setError(null);
            }}
            onPaste={(e) => {
              // A pasted invite link becomes its code.
              const text = e.clipboardData.getData('text');
              if (text.includes('/')) {
                e.preventDefault();
                setCode(normalizeRoomCode(text).slice(0, ROOM_CODE_LENGTH));
                setError(null);
              }
            }}
          />
          <button type="submit" className="btn btn-secondary h-11 shrink-0 px-4" disabled={busy || code.length === 0}>
            {busy ? <Loader2 size={17} className="animate-spin" /> : <ArrowRight size={17} />}
            <span className="hidden sm:inline">Join</span>
          </button>
        </div>
        {error && (
          <p className="mt-2 text-sm text-danger" role="alert">
            {error}
          </p>
        )}
      </form>
    </Card>
  );
}

function ago(t: number): string {
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86_400) return `${Math.floor(s / 3600)} h ago`;
  const d = Math.floor(s / 86_400);
  return d === 1 ? 'yesterday' : `${d} days ago`;
}

function RecentRooms({ rooms, onForget }: { rooms: RecentRoom[]; onForget: (code: string) => void }) {
  if (rooms.length === 0) return null;
  return (
    <div className="panel p-5 sm:p-6">
      <h2 className="flex items-center gap-2 text-sm font-semibold">
        <History size={16} className="text-muted" /> Recent rooms
      </h2>
      <ul className="mt-3 divide-y divide-line/60">
        {rooms.map((r) => (
          <li key={r.code} className="flex items-center gap-2 py-1.5">
            <button
              type="button"
              onClick={() => navigate(`/room/${r.code}`)}
              className="flex min-w-0 flex-1 items-center gap-3 rounded-lg px-2 py-1.5 text-left hover:bg-surface-2"
            >
              <span className="font-mono text-sm font-semibold tracking-[0.15em]">{r.code}</span>
              {r.host && (
                <span className="pill border-gold/30 bg-gold/10 py-0 text-[10.5px] text-gold">
                  <Crown size={10} /> Host
                </span>
              )}
              <span className="ml-auto shrink-0 text-xs text-faint">{ago(r.lastVisited)}</span>
            </button>
            <button type="button" className="btn-icon h-8 w-8 shrink-0" aria-label={`Forget room ${r.code}`} title="Forget" onClick={() => onForget(r.code)}>
              <X size={15} />
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

const FEATURES: { icon: LucideIcon; title: string; body: string }[] = [
  { icon: Link2, title: 'Share a link', body: 'Friends open it and sit down. No accounts, nothing to install.' },
  { icon: Crown, title: 'You run the table', body: 'Blinds, timers, rebuys, seat approval: the host decides everything.' },
  { icon: Clock, title: 'Blind levels', body: 'Fixed blinds, or increases by hands, orbits or minutes.' },
  { icon: Wallet, title: 'Ledger & settle up', body: 'Track buy-ins and see who owes whom when the night ends.' },
  { icon: ChartColumn, title: 'Stats & hand replays', body: 'VPIP, aggression and a step-by-step replay of every hand.' },
  { icon: Bot, title: 'Bots to fill seats', body: 'Short a player? Add an easy, medium or hard bot.' },
  { icon: Spade, title: 'Run it twice & more', body: 'Rabbit hunts, 7-2 bounty, time chips and all-in equity.' },
  { icon: Smartphone, title: 'Plays on phones', body: 'Built for small screens as much as big ones.' },
];

function Features() {
  return (
    <section className="mt-14">
      <h2 className="text-xl font-bold tracking-tight">Everything a home game needs</h2>
      <ul className="mt-5 grid gap-x-6 gap-y-5 sm:grid-cols-2 lg:grid-cols-4">
        {FEATURES.map(({ icon: Icon, title, body }) => (
          <li key={title} className="flex gap-3">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-line bg-surface-2 text-accent">
              <Icon size={17} />
            </span>
            <div>
              <p className="text-sm font-semibold">{title}</p>
              <p className="mt-0.5 text-sm text-muted">{body}</p>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
