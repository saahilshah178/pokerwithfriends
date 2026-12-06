import { SETTINGS_LIMITS, blindLevelAt, blindLevels, variantRules } from '@pwf/shared';
import type { BetLimit, BlindLevel, BlindScheduleMode, RoomSettings, RoomView, VariantId } from '@pwf/shared';
import clsx from 'clsx';
import { Lock, Plus, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { Modal } from '../components/Modal';
import { VariantPicker } from '../components/VariantPicker';
import { sendHost } from '../lib/connection';
import { formatChips } from '../lib/format';
import { handsText, isPlainHoldem, suggestsPotLimit } from '../lib/variants';
import { useRoom } from '../store/room';
import { useUI } from '../store/ui';
import './panels.css';
import { SCHEDULE_UNIT, levelStart, settingsPatch, validateSettings } from './settingsForm';
import type { SettingsErrors } from './settingsForm';
import { Field, NumberInput, Segmented, Toggle } from './ui';

const L = SETTINGS_LIMITS;
const MULTIPLIER_PRESETS = [1.25, 1.5, 2];
const PREVIEW_LEVELS = 12;

/** Host-only game settings. Rendered by RoomPage while useUI().modal === 'settings'. */
export function HostSettingsModal() {
  const view = useRoom((s) => s.view);
  const closeModal = useUI((s) => s.closeModal);
  if (!view) return null;
  return <SettingsDialog view={view} onClose={closeModal} />;
}

function SettingsDialog({ view, onClose }: { view: RoomView; onClose: () => void }) {
  const isHost = view.you.isHost;
  const base = view.settings;
  const [draft, setDraft] = useState<RoomSettings>(() => structuredClone(base));
  // The settings the draft was started from. When the server sends different
  // ones (saved from another tab, or adjusted by the server), fields the host
  // has not touched follow them, so saving never reverts them by accident.
  const [start, setStart] = useState<RoomSettings>(base);
  if (JSON.stringify(start) !== JSON.stringify(base)) {
    const edits: Partial<RoomSettings> = {};
    for (const key of Object.keys(draft) as (keyof RoomSettings)[]) {
      if (JSON.stringify(draft[key]) !== JSON.stringify(start[key])) (edits as Record<string, unknown>)[key] = draft[key];
    }
    setStart(base);
    setDraft({ ...structuredClone(base), ...edits });
  }
  // A run of games lasts a number of hands or the whole game; the number is kept while "whole game" is on.
  const [run, setRun] = useState<GameRun>(base.variantHands === 0 && !isPlainHoldem(base.variants) ? 'game' : 'hands');
  const [runHands, setRunHands] = useState(base.variantHands || DEFAULT_RUN);
  const highestSeat = view.seats.reduce((max, id, i) => (id !== null ? i : max), -1);
  const errors = useMemo(() => {
    const e = validateSettings(draft);
    if (!e.maxSeats && highestSeat + 1 > draft.maxSeats) e.maxSeats = `Seat ${highestSeat + 1} is taken, so that player must move first.`;
    if (run === 'hands' && draft.variantHands === 0 && !isPlainHoldem(draft.variants)) e.variantHands = 'At least 1 hand.';
    return e;
  }, [draft, highestSeat, run]);
  const patch = useMemo(() => settingsPatch(base, draft), [base, draft]);
  const changed = Object.keys(patch).length;
  const valid = Object.keys(errors).length === 0;

  const set = <K extends keyof RoomSettings>(key: K, value: RoomSettings[K]) => setDraft((d) => ({ ...d, [key]: value }));
  const setSchedule = (patch: Partial<RoomSettings['blindSchedule']>) =>
    setDraft((d) => ({ ...d, blindSchedule: { ...d.blindSchedule, ...patch } }));

  const game: GameControls = {
    run,
    setRun: (r) => {
      setRun(r);
      set('variantHands', r === 'game' ? 0 : runHands);
    },
    setHands: (n) => {
      setRunHands(n);
      set('variantHands', n);
    },
    setVariants: (v) => {
      // Plain Hold'em has no run; any other game starts with the run chosen above.
      setDraft((d) => ({ ...d, variants: v, variantHands: isPlainHoldem(v) || run === 'game' ? 0 : runHands }));
    },
  };

  const save = () => {
    if (!valid || changed === 0) return;
    if (sendHost({ cmd: 'updateSettings', patch })) {
      useRoom.getState().toast('Settings saved. They apply from the next hand.', 'success');
      onClose();
    }
  };

  const num = (key: keyof RoomSettings & string, opts: { suffix?: ReactNode; decimals?: boolean } = {}) => ({
    id: `set-${key}`,
    value: draft[key] as number,
    onChange: (v: number) => set(key, v as never),
    invalid: Boolean(errors[key]),
    ...opts,
  });

  return (
    <Modal
      title={isHost ? 'Game settings' : 'Game settings (view only)'}
      onClose={onClose}
      size="lg"
      footer={
        isHost ? (
          <>
            <p className="mr-auto hidden text-xs text-muted sm:block">
              {changed > 0 ? `${changed} change${changed === 1 ? '' : 's'} · ` : ''}Changes apply from the next hand.
            </p>
            <button type="button" className="btn btn-ghost" onClick={onClose}>
              Cancel
            </button>
            <button type="button" className="btn btn-primary" disabled={!valid || changed === 0} onClick={save}>
              Save changes
            </button>
          </>
        ) : (
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Close
          </button>
        )
      }
    >
      {!isHost && (
        <div className="mb-4 flex items-start gap-2.5 rounded-lg border border-gold/30 bg-gold/10 px-3 py-2.5 text-sm">
          <Lock size={16} className="mt-0.5 shrink-0 text-gold" />
          <p>
            <span className="font-semibold">Controlled by the host.</span>{' '}
            <span className="text-muted">You can see how this game is set up, but only the host can change it.</span>
          </p>
        </div>
      )}
      {isHost && (
        <p className="mb-4 rounded-lg bg-surface-2/70 px-3 py-2 text-xs text-muted sm:hidden">
          Changes apply from the next hand.
        </p>
      )}
      {isHost && !valid && changed > 0 && (
        <p className="mb-4 rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 text-xs text-ink">
          Some values need fixing before you can save. They are marked in red below.
        </p>
      )}

      <GameSection draft={draft} errors={errors} view={view} controls={game} set={set} />

      <fieldset
        disabled={!isHost}
        className="mt-7 min-w-0 space-y-7 [&_input:disabled]:opacity-80 [&_select:disabled]:opacity-80"
      >
        <Section title="Table">
          <Grid>
            <Field
              label="Seats at the table"
              htmlFor="set-maxSeats"
              error={errors.maxSeats}
              help={`${L.maxSeats.min} to ${L.maxSeats.max}.`}
            >
              <NumberInput {...num('maxSeats')} />
            </Field>
            <Field label="Starting stack" htmlFor="set-startingStack" error={errors.startingStack} help={bbHint(draft.startingStack, draft.bigBlind)}>
              <NumberInput {...num('startingStack', { suffix: 'chips' })} />
            </Field>
          </Grid>
        </Section>

        <Section title="Blinds" note="Level 1 of the blind schedule.">
          <Grid cols={3}>
            <Field label="Small blind" htmlFor="set-smallBlind" error={errors.smallBlind}>
              <NumberInput {...num('smallBlind')} />
            </Field>
            <Field label="Big blind" htmlFor="set-bigBlind" error={errors.bigBlind}>
              <NumberInput {...num('bigBlind')} />
            </Field>
            <Field label="Ante" htmlFor="set-ante" error={errors.ante} help="0 for no ante.">
              <NumberInput {...num('ante')} />
            </Field>
          </Grid>
          {draft.ante > 0 && (
            <div className="mt-3">
              <span className="label">Who pays the ante</span>
              <Segmented
                ariaLabel="Ante type"
                value={draft.anteType}
                onChange={(v) => set('anteType', v)}
                options={[
                  { value: 'classic', label: 'Everyone' },
                  { value: 'bigBlind', label: 'Big blind only' },
                ]}
              />
              <p className="mt-1 text-xs text-faint">
                {draft.anteType === 'classic'
                  ? 'Every player dealt in posts the ante.'
                  : 'The big blind posts one ante for the whole table. Faster to deal.'}
              </p>
            </div>
          )}
        </Section>

        <BlindSchedule draft={draft} errors={errors} view={view} setSchedule={setSchedule} />

        <Section title="Timing">
          <Toggle
            label="Turn time limit"
            help="Players who run out of time check if they can, otherwise fold."
            checked={draft.turnTimeSec !== 0}
            onChange={(on) => set('turnTimeSec', on ? (base.turnTimeSec || 30) : 0)}
          />
          <Grid>
            {draft.turnTimeSec !== 0 && (
              <Field label="Seconds per decision" htmlFor="set-turnTimeSec" error={errors.turnTimeSec} help={`${L.turnTimeSec.min} to ${L.turnTimeSec.max}.`}>
                <NumberInput {...num('turnTimeSec', { suffix: 'sec' })} />
              </Field>
            )}
            <Field label="Time chips per player" htmlFor="set-timeChips" error={errors.timeChips} help="Each one buys extra thinking time, once.">
              <NumberInput {...num('timeChips')} />
            </Field>
            <Field label="Seconds per time chip" htmlFor="set-timeChipSec" error={errors.timeChipSec}>
              <NumberInput {...num('timeChipSec', { suffix: 'sec' })} />
            </Field>
            <Field
              label="Mark away after"
              htmlFor="set-awayAfterTimeouts"
              error={errors.awayAfterTimeouts}
              help={draft.awayAfterTimeouts === 0 ? 'Never mark players away automatically.' : 'Timeouts in a row. 0 = never.'}
            >
              <NumberInput {...num('awayAfterTimeouts', { suffix: 'timeouts' })} />
            </Field>
            <Field label="Pause between hands" htmlFor="set-nextHandDelaySec" error={errors.nextHandDelaySec} help="Time to look at the result before the next deal.">
              <NumberInput {...num('nextHandDelaySec', { suffix: 'sec' })} />
            </Field>
          </Grid>
        </Section>

        <Section title="Joining and chips">
          <Toggle
            label="Approve seat requests"
            help="You decide who sits down. Otherwise anyone with the link can take an empty seat."
            checked={draft.seatApproval}
            onChange={(v) => set('seatApproval', v)}
          />
          <div className="mt-2">
            <span className="label">Rebuys</span>
            <Segmented
              ariaLabel="Rebuys"
              value={draft.rebuy}
              onChange={(v) => set('rebuy', v)}
              options={[
                { value: 'off', label: 'Off (elimination game)' },
                { value: 'host', label: 'Host restocks' },
              ]}
            />
            <p className="mt-1 text-xs text-faint">Busted players wait until the host restocks them.</p>
          </div>
          {draft.rebuy === 'host' && (
            <Grid className="mt-3">
              <Field label="Chips per restock" htmlFor="set-rebuyAmount" error={errors.rebuyAmount}>
                <NumberInput {...num('rebuyAmount', { suffix: 'chips' })} />
              </Field>
            </Grid>
          )}
          <Toggle
            label="Tournament-style sit-out"
            help="Away players stay dealt in: they post blinds and fold automatically."
            checked={draft.dealAwayPlayers}
            onChange={(v) => set('dealAwayPlayers', v)}
          />
        </Section>

        <Section title="Extras">
          <div>
            <span className="label">Run it twice</span>
            <Segmented
              ariaLabel="Run it twice"
              value={draft.runItTwice}
              onChange={(v) => set('runItTwice', v)}
              options={[
                { value: 'off', label: 'Off' },
                { value: 'ask', label: 'Players vote' },
                { value: 'always', label: 'Always' },
              ]}
            />
            <p className="mt-1 text-xs text-faint">
              When players are all-in, deal the rest of the board twice and split the pot between the two runs.
              {draft.runItTwice === 'ask' ? ' Every all-in player must agree.' : ''}
            </p>
          </div>
          <div className="mt-2 divide-y divide-line/60">
            <Toggle label="Rabbit hunt" help="After a hand ends early, players can reveal the cards that would have come." checked={draft.rabbitHunt} onChange={(v) => set('rabbitHunt', v)} />
            <Toggle label="Auto-muck losing hands" help="Losing hands at showdown stay hidden." checked={draft.autoMuck} onChange={(v) => set('autoMuck', v)} />
            <Toggle label="Players may show their cards" help="Reveal cards voluntarily after a hand." checked={draft.allowShowCards} onChange={(v) => set('allowShowCards', v)} />
            <Toggle label="Show all-in equity" help="Win percentages when players are all-in with cards face up." checked={draft.showEquity} onChange={(v) => set('showEquity', v)} />
          </div>
          <Grid className="mt-2">
            <Field
              label="7-2 bounty"
              htmlFor="set-sevenDeuceBounty"
              error={errors.sevenDeuceBounty}
              help={draft.sevenDeuceBounty > 0 ? 'Every player dealt in pays this to whoever wins a pot holding 7-2.' : '0 = off. Paid to anyone who wins a pot with 7-2.'}
            >
              <NumberInput {...num('sevenDeuceBounty', { suffix: 'chips' })} />
            </Field>
          </Grid>
        </Section>

        <Section title="Stats and history">
          <div className="divide-y divide-line/60">
            <Toggle
              label="Player stats"
              help="Track VPIP, PFR and other numbers, shown in the Stats tab."
              checked={draft.stats}
              onChange={(v) => set('stats', v)}
            />
            <Toggle
              label="Hand history"
              help="Keep finished hands so players can replay them."
              checked={draft.handHistory}
              onChange={(v) => set('handHistory', v)}
            />
          </div>
        </Section>

        <Section title="Chat and money">
          <div>
            <span className="label">Who can chat</span>
            <Segmented
              ariaLabel="Chat"
              value={draft.chat}
              onChange={(v) => set('chat', v)}
              options={[
                { value: 'everyone', label: 'Everyone' },
                { value: 'seated', label: 'Seated players' },
                { value: 'off', label: 'Nobody' },
              ]}
            />
          </div>
          <div className="mt-2" />
          <Toggle
            label="Whispers"
            help={draft.chat === 'off' ? 'Unavailable while chat is off.' : 'Players can send private messages to each other.'}
            checked={draft.whispers && draft.chat !== 'off'}
            disabled={draft.chat === 'off'}
            onChange={(v) => set('whispers', v)}
          />
          <Grid className="mt-3">
            <Field
              label="Value of one chip"
              htmlFor="set-chipValue"
              error={errors.chipValue}
              help={
                draft.chipValue > 0 && Number.isFinite(draft.startingStack)
                  ? `A starting stack is worth ${draft.currency}${(draft.chipValue * draft.startingStack).toFixed(2)}.`
                  : '0 = play money. Used only by the ledger to work out who owes whom.'
              }
            >
              <NumberInput {...num('chipValue', { decimals: true })} />
            </Field>
            <Field label="Currency symbol" htmlFor="set-currency" error={errors.currency}>
              <input
                id="set-currency"
                className={clsx('input', errors.currency && 'border-danger')}
                value={draft.currency}
                maxLength={3}
                onChange={(e) => set('currency', e.target.value)}
              />
            </Field>
          </Grid>
        </Section>
      </fieldset>
    </Modal>
  );
}

type GameRun = 'hands' | 'game';
const DEFAULT_RUN = 10;

interface GameControls {
  run: GameRun;
  setRun: (run: GameRun) => void;
  setHands: (hands: number) => void;
  setVariants: (variants: VariantId[]) => void;
}

/** What is dealt, for how long, and how betting works. Kept out of the read-only fieldset so players can still open the rules. */
function GameSection({
  draft,
  errors,
  view,
  controls,
  set,
}: {
  draft: RoomSettings;
  errors: SettingsErrors;
  view: RoomView;
  controls: GameControls;
  set: <K extends keyof RoomSettings>(key: K, value: RoomSettings[K]) => void;
}) {
  const isHost = view.you.isHost;
  const plain = isPlainHoldem(draft.variants);
  const bb = view.blinds.bb;
  const fee = draft.redrawFeeBB;
  const potLimitGames = draft.variants.filter((id) => suggestsPotLimit([id])).map((id) => variantRules(id).name);
  // The full list, with every game explained, is long: it opens when the host asks for it, so the other settings stay in reach.
  const [choosing, setChoosing] = useState(false);

  return (
    <Section title="Game">
      <NowPlaying view={view} />
      {choosing ? (
        <VariantPicker value={draft.variants} onChange={controls.setVariants} listClassName="max-h-[min(56dvh,30rem)]" />
      ) : (
        <>
          <VariantPicker value={draft.variants} readOnly />
          {isHost && (
            <button type="button" className="btn btn-secondary btn-sm mt-2" onClick={() => setChoosing(true)}>
              Change game
            </button>
          )}
        </>
      )}

      <Grid className="mt-4">
        {!plain && (
          <Field
            label="How long"
            htmlFor="set-variantHands"
            error={errors.variantHands}
            help={controls.run === 'hands' ? 'Counted from when you save. Then back to Texas Hold’em.' : 'Until you change it.'}
          >
            {isHost ? (
              <div className="flex gap-2">
                <Segmented<GameRun>
                  ariaLabel="How long to play these games"
                  className="min-w-0 flex-1"
                  value={controls.run}
                  onChange={controls.setRun}
                  options={[
                    { value: 'hands', label: 'Hands' },
                    { value: 'game', label: 'Whole game' },
                  ]}
                />
                {controls.run === 'hands' && (
                  <NumberInput
                    id="set-variantHands"
                    className="w-28 shrink-0"
                    value={draft.variantHands}
                    onChange={controls.setHands}
                    invalid={Boolean(errors.variantHands)}
                    suffix="hands"
                  />
                )}
              </div>
            ) : (
              <p className="input bg-transparent">{draft.variantHands === 0 ? 'Whole game' : `${handsText(draft.variantHands)} in all`}</p>
            )}
          </Field>
        )}
        <Field
          label="Betting"
          help={
            potLimitGames.length > 0 && draft.betLimit === 'noLimit'
              ? `${potLimitGames.join(' and ')} ${potLimitGames.length > 1 ? 'are' : 'is'} usually played pot limit.`
              : draft.betLimit === 'potLimit'
                ? 'No bet or raise can be bigger than the pot.'
                : 'Any bet up to all-in.'
          }
        >
          <Segmented<BetLimit>
            ariaLabel="Betting limit"
            disabled={!isHost}
            value={draft.betLimit}
            onChange={(v) => set('betLimit', v)}
            options={[
              { value: 'noLimit', label: 'No limit' },
              { value: 'potLimit', label: 'Pot limit' },
            ]}
          />
        </Field>
        {draft.variants.includes('hollywood') && (
          <Field
            label="Hollywood trade-in fee"
            htmlFor="set-redrawFeeBB"
            error={errors.redrawFeeBB}
            help={
              Number.isFinite(fee)
                ? fee === 0
                  ? 'Free. Trading in your cards costs nothing.'
                  : `${formatChips(fee * bb)} chips at the current big blind of ${formatChips(bb)}. Goes into the pot.`
                : undefined
            }
          >
            <NumberInput
              id="set-redrawFeeBB"
              value={fee}
              onChange={(v) => set('redrawFeeBB', v)}
              invalid={Boolean(errors.redrawFeeBB)}
              disabled={!isHost}
              suffix="big blinds"
            />
          </Field>
        )}
      </Grid>
    </Section>
  );
}

/** Where the table is now: the game of this hand, what comes next and how many hands are left. */
function NowPlaying({ view }: { view: RoomView }) {
  const current = view.hand?.variant ?? view.variant.next;
  const { next, handsLeft } = view.variant;
  if (isPlainHoldem([current]) && next === current && handsLeft === null) return null;
  const parts: string[] = [];
  if (view.hand) parts.push(`This hand: ${variantRules(current).name}`);
  if (!view.hand || next !== current) parts.push(`Next hand: ${variantRules(next).name}`);
  if (handsLeft) parts.push(`${handsText(handsLeft)} left before Texas Hold’em`);
  return <p className="mb-3 rounded-lg bg-surface-2/60 px-3 py-2 text-xs text-muted">{parts.join(' · ')}</p>;
}

function bbHint(stack: number, bb: number): string {
  if (!Number.isFinite(stack) || !Number.isFinite(bb) || bb <= 0) return '';
  const n = stack / bb;
  return `${n >= 10 ? Math.round(n) : n.toFixed(1)} big blinds.`;
}

function Section({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <section>
      <div className="mb-3 flex items-baseline justify-between gap-3 border-b border-line pb-1.5">
        <h3 className="text-sm font-semibold text-ink">{title}</h3>
        {note && <span className="text-xs text-faint">{note}</span>}
      </div>
      {children}
    </section>
  );
}

function Grid({ children, cols = 2, className }: { children: ReactNode; cols?: 2 | 3; className?: string }) {
  return (
    <div className={clsx('grid gap-x-4 gap-y-3', cols === 3 ? 'grid-cols-3' : 'grid-cols-1 sm:grid-cols-2', className)}>
      {children}
    </div>
  );
}

function BlindSchedule({
  draft,
  errors,
  view,
  setSchedule,
}: {
  draft: RoomSettings;
  errors: SettingsErrors;
  view: RoomView;
  setSchedule: (patch: Partial<RoomSettings['blindSchedule']>) => void;
}) {
  const bs = draft.blindSchedule;
  const isHost = view.you.isHost;
  const blindsValid = !errors.smallBlind && !errors.bigBlind && !errors.ante && !errors['blindSchedule.multiplier'];
  const levelsValid = !Object.keys(errors).some((k) => k.startsWith('blindSchedule.levels'));
  const preview = useMemo(
    () => (blindsValid && levelsValid ? blindLevels(draft, PREVIEW_LEVELS) : null),
    [draft, blindsValid, levelsValid],
  );
  const unit = bs.mode === 'off' ? null : SCHEDULE_UNIT[bs.mode];
  const currentLevel = view.settings.blindSchedule.mode !== 'off' ? view.blinds.level : null;

  const setLevel = (i: number, patch: Partial<BlindLevel>) =>
    setSchedule({ levels: bs.levels.map((l, j) => (j === i ? { ...l, ...patch } : l)) });
  const addLevel = () => {
    const next = blindsValid && levelsValid ? blindLevelAt(draft, bs.levels.length + 1) : { sb: 0, bb: 0, ante: 0 };
    setSchedule({ levels: [...bs.levels, next] });
  };

  return (
    <Section title="Blind increases">
      <Segmented<BlindScheduleMode>
        ariaLabel="Blind increases"
        value={bs.mode}
        onChange={(mode) => setSchedule({ mode })}
        options={[
          { value: 'off', label: 'Off' },
          { value: 'hands', label: 'Hands' },
          { value: 'orbits', label: 'Orbits' },
          { value: 'minutes', label: 'Minutes' },
        ]}
      />
      {bs.mode === 'off' ? (
        <p className="mt-1.5 text-xs text-faint">Blinds stay the same all game.</p>
      ) : (
        <>
          <p className="mt-1.5 text-xs text-faint">
            {bs.mode === 'orbits'
              ? 'An orbit is one full trip of the button around the table.'
              : bs.mode === 'minutes'
                ? 'The clock stops while the game is paused.'
                : 'Counts every hand dealt.'}
          </p>
          <Grid className="mt-3">
            <Field label={`Raise blinds every`} htmlFor="set-interval" error={errors['blindSchedule.interval']}>
              <NumberInput
                id="set-interval"
                value={bs.interval}
                onChange={(interval) => setSchedule({ interval })}
                invalid={Boolean(errors['blindSchedule.interval'])}
                suffix={unit ? (bs.interval === 1 ? unit.one : unit.many) : undefined}
              />
            </Field>
            <Field
              label="Growth per level"
              htmlFor="set-multiplier"
              error={errors['blindSchedule.multiplier']}
              help="Used once your custom levels run out."
            >
              <div className="flex gap-2">
                <Segmented<number>
                  size="sm"
                  ariaLabel="Growth presets"
                  className="min-w-0 flex-[3]"
                  value={bs.multiplier}
                  onChange={(multiplier) => setSchedule({ multiplier })}
                  options={MULTIPLIER_PRESETS.map((m) => ({ value: m, label: `×${m}` }))}
                />
                <NumberInput
                  id="set-multiplier"
                  className="min-w-0 flex-[2]"
                  decimals
                  value={bs.multiplier}
                  onChange={(multiplier) => setSchedule({ multiplier })}
                  invalid={Boolean(errors['blindSchedule.multiplier'])}
                  ariaLabel="Custom growth multiplier"
                  suffix="×"
                />
              </div>
            </Field>
          </Grid>

          <div className="mt-4">
            <div className="mb-1.5 flex items-center justify-between">
              <span className="label mb-0">Custom levels</span>
              <span className="text-xs text-faint">Optional. Level 1 is the base blinds above.</span>
            </div>
            {bs.levels.length === 0 && !isHost && <p className="text-xs text-muted">None. Blinds grow by the multiplier.</p>}
            {bs.levels.length > 0 && (
              <div className="mb-2 space-y-1.5">
                <div className="grid grid-cols-[3.25rem_1fr_1fr_1fr_2.25rem] gap-1.5 px-0.5 text-[10.5px] uppercase tracking-wider text-faint">
                  <span>Level</span>
                  <span>SB</span>
                  <span>BB</span>
                  <span>Ante</span>
                  <span />
                </div>
                {bs.levels.map((level, i) => {
                  const k = `blindSchedule.levels.${i}`;
                  const err = errors[`${k}.sb`] ?? errors[`${k}.bb`] ?? errors[`${k}.ante`];
                  return (
                    <div key={i}>
                      <div className="grid grid-cols-[3.25rem_1fr_1fr_1fr_2.25rem] items-center gap-1.5">
                        <span className="pl-1 text-sm tabular-nums text-muted">{i + 2}</span>
                        <NumberInput value={level.sb} onChange={(sb) => setLevel(i, { sb })} invalid={Boolean(errors[`${k}.sb`])} ariaLabel={`Level ${i + 2} small blind`} />
                        <NumberInput value={level.bb} onChange={(bb) => setLevel(i, { bb })} invalid={Boolean(errors[`${k}.bb`])} ariaLabel={`Level ${i + 2} big blind`} />
                        <NumberInput value={level.ante} onChange={(ante) => setLevel(i, { ante })} invalid={Boolean(errors[`${k}.ante`])} ariaLabel={`Level ${i + 2} ante`} />
                        {isHost ? (
                        <button
                          type="button"
                          className="btn-icon h-9 w-9 hover:text-danger"
                          aria-label={`Remove level ${i + 2}`}
                          onClick={() => setSchedule({ levels: bs.levels.filter((_, j) => j !== i) })}
                        >
                          <Trash2 size={15} />
                        </button>
                        ) : (
                          <span />
                        )}
                      </div>
                      {err && <p className="mt-0.5 pl-[3.6rem] text-xs text-danger">{err}</p>}
                    </div>
                  );
                })}
              </div>
            )}
            {isHost && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={addLevel}
              disabled={bs.levels.length >= SETTINGS_LIMITS.blindLevels.max}
            >
              <Plus size={14} /> Add level {bs.levels.length + 2}
            </button>
            )}
          </div>

          <div className="mt-4 overflow-hidden rounded-lg border border-line">
            <div className="flex items-center justify-between bg-surface-2 px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted">
              <span>Preview</span>
              <span className="font-normal normal-case tracking-normal text-faint">First {PREVIEW_LEVELS} levels</span>
            </div>
            {preview ? (
              <table className="w-full text-sm tabular-nums">
                <tbody>
                  {preview.map((level, i) => (
                    <tr
                      key={i}
                      className={clsx(
                        'border-t border-line/60',
                        currentLevel === i + 1 && 'bg-accent/10',
                        i >= bs.levels.length + 1 && 'text-ink/85',
                      )}
                    >
                      <td className="w-14 py-1 pl-3 text-muted">{i + 1}</td>
                      <td className="py-1 font-medium">
                        {formatChips(level.sb)} / {formatChips(level.bb)}
                        {level.ante > 0 && <span className="ml-2 text-xs text-muted">ante {formatChips(level.ante)}</span>}
                      </td>
                      <td className="py-1 pr-3 text-right text-xs text-faint">
                        {currentLevel === i + 1 ? <span className="font-semibold text-accent">Now</span> : levelStart(bs.mode, bs.interval, i)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="px-3 py-3 text-xs text-muted">Fix the blind values above to see the schedule.</p>
            )}
          </div>
        </>
      )}

      {isHost && currentLevel !== null && <JumpToLevel current={currentLevel} view={view} />}
    </Section>
  );
}

function JumpToLevel({ current, view }: { current: number; view: RoomView }) {
  const [level, setLevel] = useState(current);
  const options = blindLevels(view.settings, Math.max(20, current + 5));
  return (
    <div className="mt-4 rounded-lg bg-surface-2/60 p-3">
      <p className="text-sm font-medium">
        Now at level {current}{' '}
        <span className="font-normal text-muted">
          ({formatChips(view.blinds.sb)}/{formatChips(view.blinds.bb)})
        </span>
      </p>
      <div className="mt-2 flex gap-2">
        <select
          className="input min-w-0 flex-1"
          value={level}
          aria-label="Blind level to jump to"
          onChange={(e) => setLevel(Number(e.target.value))}
        >
          {options.map((l, i) => (
            <option key={i} value={i + 1}>
              Level {i + 1}: {formatChips(l.sb)}/{formatChips(l.bb)}
              {l.ante > 0 ? ` (ante ${formatChips(l.ante)})` : ''}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="btn btn-secondary shrink-0"
          disabled={level === current}
          onClick={() => {
            if (sendHost({ cmd: 'setBlindLevel', level })) {
              useRoom.getState().toast(`Blinds move to level ${level} from the next hand.`, 'success');
            }
          }}
        >
          Jump
        </button>
      </div>
      <p className="mt-1 text-xs text-faint">Takes effect from the next hand, using the saved schedule.</p>
    </div>
  );
}
