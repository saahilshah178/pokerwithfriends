import { DEFAULT_SETTINGS, MAX_NAME_LENGTH, ROOM_CODE_LENGTH, SETTINGS_LIMITS, sanitizeVariants, variantRules } from '@pwf/shared';
import type { BetLimit, BlindScheduleMode, RoomSettings, VariantId } from '@pwf/shared';
import clsx from 'clsx';
import { useId, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { VariantPicker } from '../components/VariantPicker';
import { VariantCue } from '../components/VariantRules';
import { createRoom, getRoomInfo, normalizeRoomCode } from '../lib/api';
import { formatChips } from '../lib/format';
import { cleanName, forgetRoom, getName, getRecentRooms, setName } from '../lib/identity';
import type { RecentRoom } from '../lib/identity';
import { navigate } from '../lib/router';
import { gamesLabel, handsText, isPlainHoldem, suggestsPotLimit } from '../lib/variants';
import { NumberInput, Segmented, Toggle } from '../panels/ui';
import './home.css';

/** Turns fetch failures into one sentence a player can act on. */
function problem(error: unknown, action: string): string {
  if (error instanceof TypeError) return 'Can’t reach the game server. Check your connection and try again.';
  if (error instanceof Error && /\(5\d\d\)/.test(error.message)) return `The game server had a problem ${action}. Try again in a moment.`;
  return error instanceof Error ? error.message : `Something went wrong ${action}.`;
}

/** Landing page at "/": start a table or join one. The page is the form. */
export function Home() {
  const [recent, setRecent] = useState<RecentRoom[]>(getRecentRooms);
  return (
    <div className="home min-h-dvh">
      <main className="home-wrap">
        <header className="home-head">
          <h1 className="home-title">Poker with Friends</h1>
          <p className="home-lede">Hold’em, Omaha and more with your friends. You host, they join with a link.</p>
        </header>

        <div className="home-grid">
          <StartTable />
          <div className="home-side">
            <JoinTable />
            <RecentTables
              rooms={recent}
              onForget={(code) => {
                forgetRoom(code);
                setRecent(getRecentRooms());
              }}
            />
          </div>
        </div>
      </main>
      <footer className="home-foot">No accounts. Your name and tables stay in this browser.</footer>
    </div>
  );
}

// ───────────────────────────── Game options ─────────────────────────────

type TimerMode = 'none' | 'seconds';
/** How long games other than plain Hold'em are played: a number of hands, or the whole game. */
type VariantRun = 'hands' | 'game';

interface GameOptions {
  startingStack: number;
  smallBlind: number;
  bigBlind: number;
  blindMode: BlindScheduleMode;
  blindInterval: number;
  turnTimeSec: number;
  stats: boolean;
  handHistory: boolean;
  variants: VariantId[];
  variantRun: VariantRun;
  /** Hands to play `variants` for when `variantRun` is 'hands'. */
  variantHands: number;
  betLimit: BetLimit;
}

const OPTIONS_KEY = 'pwf.gameOptions';
const L = SETTINGS_LIMITS;
const BLIND_MODES: readonly BlindScheduleMode[] = ['off', 'hands', 'orbits', 'minutes'];

const DEFAULT_OPTIONS: GameOptions = {
  startingStack: DEFAULT_SETTINGS.startingStack,
  smallBlind: DEFAULT_SETTINGS.smallBlind,
  bigBlind: DEFAULT_SETTINGS.bigBlind,
  blindMode: DEFAULT_SETTINGS.blindSchedule.mode,
  blindInterval: DEFAULT_SETTINGS.blindSchedule.interval,
  turnTimeSec: DEFAULT_SETTINGS.turnTimeSec,
  stats: DEFAULT_SETTINGS.stats,
  handHistory: DEFAULT_SETTINGS.handHistory,
  variants: DEFAULT_SETTINGS.variants,
  variantRun: 'hands',
  variantHands: 10,
  betLimit: DEFAULT_SETTINGS.betLimit,
};

const intIn = (v: unknown, min: number, max: number): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;

/** The host's last choices, field by field; anything missing or invalid falls back to the defaults. */
function loadOptions(): GameOptions {
  let saved: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(OPTIONS_KEY) ?? '{}');
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) saved = parsed as Record<string, unknown>;
  } catch {
    // Unreadable or blocked storage: use the defaults.
  }
  const d = DEFAULT_OPTIONS;
  const o: GameOptions = {
    startingStack: intIn(saved.startingStack, L.startingStack.min, L.startingStack.max) ? saved.startingStack : d.startingStack,
    bigBlind: intIn(saved.bigBlind, L.bigBlind.min, L.bigBlind.max) ? saved.bigBlind : d.bigBlind,
    smallBlind: intIn(saved.smallBlind, L.smallBlind.min, L.smallBlind.max) ? saved.smallBlind : d.smallBlind,
    blindMode: BLIND_MODES.includes(saved.blindMode as BlindScheduleMode) ? (saved.blindMode as BlindScheduleMode) : d.blindMode,
    blindInterval: intIn(saved.blindInterval, L.blindInterval.min, L.blindInterval.max) ? saved.blindInterval : d.blindInterval,
    turnTimeSec:
      saved.turnTimeSec === 0 || intIn(saved.turnTimeSec, L.turnTimeSec.min, L.turnTimeSec.max) ? (saved.turnTimeSec as number) : d.turnTimeSec,
    stats: typeof saved.stats === 'boolean' ? saved.stats : d.stats,
    handHistory: typeof saved.handHistory === 'boolean' ? saved.handHistory : d.handHistory,
    variants: sanitizeVariants(saved.variants, d.variants),
    variantRun: saved.variantRun === 'game' ? 'game' : d.variantRun,
    variantHands: intIn(saved.variantHands, 1, L.variantHands.max) ? saved.variantHands : d.variantHands,
    betLimit: saved.betLimit === 'potLimit' ? 'potLimit' : d.betLimit,
  };
  if (o.smallBlind > o.bigBlind) {
    o.smallBlind = d.smallBlind;
    o.bigBlind = d.bigBlind;
  }
  return o;
}

function saveOptions(o: GameOptions): void {
  try {
    window.localStorage.setItem(OPTIONS_KEY, JSON.stringify(o));
  } catch {
    // Private mode: the choices last for this page load only.
  }
}

function validate(o: GameOptions): Partial<Record<keyof GameOptions, string>> {
  const errors: Partial<Record<keyof GameOptions, string>> = {};
  if (!intIn(o.startingStack, L.startingStack.min, L.startingStack.max)) errors.startingStack = 'Enter a stack size.';
  if (!intIn(o.bigBlind, L.bigBlind.min, L.bigBlind.max)) errors.bigBlind = 'Enter the big blind.';
  if (!intIn(o.smallBlind, L.smallBlind.min, L.smallBlind.max)) errors.smallBlind = 'Enter the small blind.';
  else if (!errors.bigBlind && o.smallBlind > o.bigBlind) errors.smallBlind = 'At most the big blind.';
  if (o.blindMode !== 'off' && !intIn(o.blindInterval, L.blindInterval.min, L.blindInterval.max)) {
    errors.blindInterval = `Between ${L.blindInterval.min} and ${L.blindInterval.max}.`;
  }
  if (o.turnTimeSec !== 0 && !intIn(o.turnTimeSec, L.turnTimeSec.min, L.turnTimeSec.max)) {
    errors.turnTimeSec = `Between ${L.turnTimeSec.min} and ${L.turnTimeSec.max} seconds.`;
  }
  if (!isPlainHoldem(o.variants) && o.variantRun === 'hands' && !intIn(o.variantHands, 1, L.variantHands.max)) {
    errors.variantHands = `Between 1 and ${L.variantHands.max} hands.`;
  }
  return errors;
}

const UNIT: Record<BlindScheduleMode, string> = { off: '', hands: 'hands', orbits: 'orbits', minutes: 'min' };
const UNIT_LONG: Record<BlindScheduleMode, string> = { off: '', hands: 'hands', orbits: 'orbits', minutes: 'minutes' };

const num = (n: number) => (Number.isFinite(n) ? formatChips(n) : '–');

// ───────────────────────────── Start a table ─────────────────────────────

function StartTable() {
  const [name, setNameValue] = useState(getName);
  const [opts, setOpts] = useState<GameOptions>(loadOptions);
  const [editing, setEditing] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const editorId = useId();

  const errors = validate(opts);
  const valid = Object.keys(errors).length === 0;
  const set = <K extends keyof GameOptions>(key: K, value: GameOptions[K]) => {
    setOpts((o) => ({ ...o, [key]: value }));
    setError(null);
  };

  const submit = async () => {
    const clean = cleanName(name);
    if (!clean) {
      setError('Enter your name first.');
      nameRef.current?.focus();
      return;
    }
    if (!valid) {
      if (errors.variantHands) setChoosing(true);
      else setEditing(true);
      setError('Some rules need fixing.');
      return;
    }
    setBusy(true);
    setError(null);
    setName(clean);
    saveOptions(opts);
    const plain = isPlainHoldem(opts.variants);
    const settings: Partial<RoomSettings> = {
      startingStack: opts.startingStack,
      smallBlind: opts.smallBlind,
      bigBlind: opts.bigBlind,
      blindSchedule: { ...DEFAULT_SETTINGS.blindSchedule, mode: opts.blindMode, interval: opts.blindInterval },
      turnTimeSec: opts.turnTimeSec,
      rebuyAmount: opts.startingStack,
      stats: opts.stats,
      handHistory: opts.handHistory,
      variants: opts.variants,
      variantHands: plain || opts.variantRun === 'game' ? 0 : opts.variantHands,
      // Pot limit is offered with the other games; plain Hold'em starts no-limit.
      betLimit: plain ? 'noLimit' : opts.betLimit,
    };
    try {
      const code = await createRoom(clean, settings);
      navigate(`/room/${code}`);
    } catch (e) {
      setError(problem(e, 'creating the table'));
      setBusy(false);
    }
  };

  const depth =
    !errors.startingStack && !errors.bigBlind ? Math.floor(opts.startingStack / opts.bigBlind) : null;
  const levels =
    opts.blindMode === 'off'
      ? 'Blinds stay the same all game.'
      : `Blinds go up ${DEFAULT_SETTINGS.blindSchedule.multiplier}× every ${Number.isFinite(opts.blindInterval) ? opts.blindInterval : '–'} ${UNIT_LONG[opts.blindMode]}.`;

  return (
    <section className="home-start" aria-labelledby="home-start-h">
      <h2 id="home-start-h" className="home-h2">
        Start a table
      </h2>
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <label className="label" htmlFor="home-name">
          Your name
        </label>
        <input
          ref={nameRef}
          id="home-name"
          className="input home-field"
          value={name}
          maxLength={MAX_NAME_LENGTH}
          placeholder="What your friends call you"
          autoComplete="nickname"
          onChange={(e) => {
            setNameValue(e.target.value);
            setError(null);
          }}
        />

        <GameChoice opts={opts} set={set} error={errors.variantHands} open={choosing} onOpen={setChoosing} />

        <div className="home-rules-head">
          <span className="label mb-0">Rules</span>
          <button
            type="button"
            className="home-link"
            aria-expanded={editing}
            aria-controls={editorId}
            onClick={() => setEditing(!editing)}
          >
            {editing ? 'Done' : 'Edit rules'}
          </button>
        </div>

        <div className={clsx('home-sheet', editing && 'is-open')}>
          <dl className="home-clock" hidden={editing}>
            <Reading label="Stack" value={num(opts.startingStack)} bad={!!errors.startingStack} />
            <Reading
              label="Blinds"
              value={`${num(opts.smallBlind)}/${num(opts.bigBlind)}`}
              bad={!!errors.smallBlind || !!errors.bigBlind}
            />
            <Reading
              label="Level"
              value={opts.blindMode === 'off' ? 'Fixed' : `${Number.isFinite(opts.blindInterval) ? opts.blindInterval : '–'} ${UNIT[opts.blindMode]}`}
              bad={!!errors.blindInterval}
            />
            <Reading
              label="Timer"
              value={opts.turnTimeSec === 0 ? 'None' : `${Number.isFinite(opts.turnTimeSec) ? opts.turnTimeSec : '–'} s`}
              off={opts.turnTimeSec === 0}
              bad={!!errors.turnTimeSec}
            />
            <Reading label="Stats" value={opts.stats ? 'On' : 'Off'} off={!opts.stats} />
            <Reading label="History" value={opts.handHistory ? 'On' : 'Off'} off={!opts.handHistory} />
          </dl>

          {editing && (
            <div id={editorId} className="home-editor">
              <div className="home-editor-row grid grid-cols-3 gap-3">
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

              <div className="home-editor-row">
                <span className="label">Blind increases</span>
                <div className="home-inline">
                  <Segmented<BlindScheduleMode>
                    size="sm"
                    className="home-seg"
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
                    <span className="home-every">
                      every
                      <NumberInput
                        className="w-[4.5rem]"
                        value={opts.blindInterval}
                        onChange={(v) => set('blindInterval', v)}
                        invalid={!!errors.blindInterval}
                        ariaLabel={`Blinds go up every how many ${UNIT_LONG[opts.blindMode]}`}
                      />
                    </span>
                  )}
                </div>
                {errors.blindInterval && <p className="home-err-sm">{errors.blindInterval}</p>}
              </div>

              <div className="home-editor-row">
                <span className="label">Turn timer</span>
                <div className="home-inline">
                  <Segmented<TimerMode>
                    size="sm"
                    className="home-seg"
                    ariaLabel="Turn timer"
                    value={opts.turnTimeSec === 0 ? 'none' : 'seconds'}
                    onChange={(v) => set('turnTimeSec', v === 'none' ? 0 : DEFAULT_SETTINGS.turnTimeSec || 30)}
                    options={[
                      { value: 'none', label: 'No limit' },
                      { value: 'seconds', label: 'Seconds' },
                    ]}
                  />
                  {opts.turnTimeSec !== 0 && (
                    <NumberInput
                      className="w-[4.5rem]"
                      value={opts.turnTimeSec}
                      onChange={(v) => set('turnTimeSec', v)}
                      invalid={!!errors.turnTimeSec}
                      ariaLabel="Seconds per turn"
                    />
                  )}
                </div>
                {errors.turnTimeSec && <p className="home-err-sm">{errors.turnTimeSec}</p>}
              </div>

              <div className="home-editor-row home-toggles">
                <Toggle label="Player stats" help="VPIP, aggression and more for everyone." checked={opts.stats} onChange={(v) => set('stats', v)} />
                <Toggle label="Hand history" help="Every hand kept for replay." checked={opts.handHistory} onChange={(v) => set('handHistory', v)} />
              </div>
            </div>
          )}

          <p className="home-sheet-note">
            {depth !== null && <>{formatChips(depth)} big blinds deep. </>}
            {levels}
          </p>
        </div>
        <p className="home-host-note">You set the rules as host and can change them at the table.</p>

        <button type="submit" className="btn btn-primary btn-lg home-create" disabled={busy}>
          {busy ? 'Creating table…' : 'Create table'}
        </button>
        {error && (
          <p className="home-err" role="alert">
            {error}
          </p>
        )}
      </form>
    </section>
  );
}

/** The game to deal: Texas Hold'em unless the host picks other games, for some hands or the whole game. */
function GameChoice({
  opts,
  set,
  error,
  open,
  onOpen,
}: {
  opts: GameOptions;
  set: <K extends keyof GameOptions>(key: K, value: GameOptions[K]) => void;
  error?: string;
  open: boolean;
  onOpen: (open: boolean) => void;
}) {
  const editorId = useId();
  const plain = isPlainHoldem(opts.variants);
  const single = opts.variants.length === 1 ? variantRules(opts.variants[0]) : null;
  const run =
    opts.variantRun === 'game'
      ? 'Whole game.'
      : `First ${Number.isFinite(opts.variantHands) ? handsText(opts.variantHands) : '–'}, then Texas Hold’em.`;
  const potLimitGames = opts.variants.filter((id) => suggestsPotLimit([id])).map((id) => variantRules(id).name);
  const limit = opts.betLimit === 'potLimit' ? 'Pot limit.' : 'No limit.';
  const feeChips = Number.isFinite(opts.bigBlind) ? ` (${formatChips(DEFAULT_SETTINGS.redrawFeeBB * opts.bigBlind)} chips)` : '';

  return (
    <>
      <div className="home-rules-head">
        <span className="label mb-0">Game</span>
        <button type="button" className="home-link" aria-expanded={open} aria-controls={editorId} onClick={() => onOpen(!open)}>
          {open ? 'Done' : 'Change game'}
        </button>
      </div>

      {open ? (
        <div id={editorId} className="home-game-editor">
          <VariantPicker value={opts.variants} onChange={(v) => set('variants', v)} />
          {!plain && (
            <div className="home-sheet home-game-opts">
              <div className="home-editor-row">
                <span className="label">How long</span>
                <div className="home-inline">
                  <Segmented<VariantRun>
                    size="sm"
                    className="home-seg"
                    ariaLabel="How long to play these games"
                    value={opts.variantRun}
                    onChange={(v) => set('variantRun', v)}
                    options={[
                      { value: 'hands', label: 'Number of hands' },
                      { value: 'game', label: 'Whole game' },
                    ]}
                  />
                  {opts.variantRun === 'hands' && (
                    <NumberInput
                      className="w-[6.5rem]"
                      value={opts.variantHands}
                      onChange={(v) => set('variantHands', v)}
                      invalid={!!error}
                      suffix="hands"
                      ariaLabel="Number of hands"
                    />
                  )}
                </div>
                {error ? (
                  <p className="home-err-sm">{error}</p>
                ) : (
                  <p className="home-help">
                    {opts.variantRun === 'hands' ? 'Then the table goes back to Texas Hold’em by itself.' : 'Until you change it at the table.'}
                  </p>
                )}
              </div>
              <div className="home-editor-row">
                <span className="label">Betting</span>
                <Segmented<BetLimit>
                  size="sm"
                  className="home-seg"
                  ariaLabel="Betting limit"
                  value={opts.betLimit}
                  onChange={(v) => set('betLimit', v)}
                  options={[
                    { value: 'noLimit', label: 'No limit' },
                    { value: 'potLimit', label: 'Pot limit' },
                  ]}
                />
                <p className="home-help">
                  {suggestsPotLimit(opts.variants) && opts.betLimit === 'noLimit'
                    ? `${potLimitGames.join(' and ')} ${potLimitGames.length > 1 ? 'are' : 'is'} usually played pot limit.`
                    : opts.betLimit === 'potLimit'
                      ? 'No bet or raise can be bigger than the pot.'
                      : 'Any bet up to all-in.'}
                </p>
              </div>
              {opts.variants.includes('hollywood') && (
                <p className="home-help home-editor-row">
                  Trading in costs {DEFAULT_SETTINGS.redrawFeeBB} big blind{feeChips} in Hollywood Hold’em. You can change that at the table.
                </p>
              )}
            </div>
          )}
        </div>
      ) : (
        <button
          type="button"
          className={clsx('home-sheet home-game', error && 'is-bad')}
          aria-controls={editorId}
          aria-expanded={false}
          onClick={() => onOpen(true)}
        >
          <span className="home-game-main">
            <span className="min-w-0">
              <span className="home-game-name">{gamesLabel(opts.variants)}</span>
              <span className="home-game-tag">{single ? single.tagline : 'A different game each hand, in turn.'}</span>
            </span>
            {single && <VariantCue id={single.id} />}
          </span>
          {!plain && (
            <span className="home-sheet-note">
              {run} {limit}
            </span>
          )}
        </button>
      )}
    </>
  );
}

function Reading({ label, value, off, bad }: { label: string; value: string; off?: boolean; bad?: boolean }) {
  return (
    <div className={clsx('home-reading', off && 'is-off', bad && 'is-bad')}>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

function Opt({ label, error, children }: { label: string; error?: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <span className="label truncate">{label}</span>
      {children}
      {error && <p className="home-err-sm">{error}</p>}
    </div>
  );
}

// ───────────────────────────── Join a table ─────────────────────────────

function JoinTable() {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const update = (text: string) => {
    setCode(normalizeRoomCode(text).slice(0, ROOM_CODE_LENGTH));
    setError(null);
  };

  const submit = async () => {
    if (code.length !== ROOM_CODE_LENGTH) {
      setError(`Table codes have ${ROOM_CODE_LENGTH} characters.`);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const info = await getRoomInfo(code);
      if (!info.exists) {
        setError('No table with that code.');
        setBusy(false);
        return;
      }
      navigate(`/room/${code}`);
    } catch (e) {
      setError(problem(e, 'looking up the table'));
      setBusy(false);
    }
  };

  return (
    <section aria-labelledby="home-join-h">
      <h2 id="home-join-h" className="home-h2">
        Join a table
      </h2>
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <label className="label" htmlFor="home-code">
          Table code or invite link
        </label>
        <div className="flex gap-2">
          <input
            id="home-code"
            className={clsx('input home-field home-code', error && 'border-danger focus:border-danger')}
            value={code}
            placeholder="Code or paste a link"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? 'home-join-err' : undefined}
            onChange={(e) => update(e.target.value)}
            onPaste={(e) => {
              // A pasted invite link becomes its code.
              const text = e.clipboardData.getData('text');
              if (text.includes('/')) {
                e.preventDefault();
                update(text);
              }
            }}
          />
          <button type="submit" className="btn btn-secondary home-join" disabled={busy || code.length === 0}>
            {busy ? 'Joining…' : 'Join'}
          </button>
        </div>
        {error && (
          <p id="home-join-err" className="home-err" role="alert">
            {error}
          </p>
        )}
      </form>
    </section>
  );
}

// ───────────────────────────── Recent tables ─────────────────────────────

function ago(t: number): string {
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86_400) return `${Math.floor(s / 3600)} h ago`;
  const d = Math.floor(s / 86_400);
  return d === 1 ? 'yesterday' : `${d} days ago`;
}

function RecentTables({ rooms, onForget }: { rooms: RecentRoom[]; onForget: (code: string) => void }) {
  if (rooms.length === 0) return null;
  return (
    <section className="home-recent" aria-labelledby="home-recent-h">
      <h2 id="home-recent-h" className="home-h2">
        Your recent tables
      </h2>
      <ul>
        {rooms.map((r) => (
          <li key={r.code} className="home-recent-row">
            <span className="home-recent-code">{r.code}</span>
            <span className="home-recent-meta">
              {r.host ? 'Hosted' : 'Joined'} {ago(r.lastVisited)}
            </span>
            <span className="home-recent-actions">
              <button type="button" className="btn btn-secondary btn-sm home-small" aria-label={`Rejoin ${r.code}`} onClick={() => navigate(`/room/${r.code}`)}>
                Rejoin
              </button>
              <button type="button" className="btn btn-ghost btn-sm home-small" aria-label={`Forget ${r.code}`} onClick={() => onForget(r.code)}>
                Forget
              </button>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
