/**
 * Every tunable number of the room layer in one place: pacing delays, timers,
 * history caps and input limits.
 */

/** Version tag of `RoomSnapshot`; bump when the stored shape changes incompatibly. */
export const SNAPSHOT_VERSION = 3;

// ───────── Pacing (lets clients animate) ─────────

/** After a betting round ends, before the next street is dealt. */
export const STREET_DELAY_MS = 600;
/** Between streets of an all-in runout (hands face up). */
export const RUNOUT_STREET_DELAY_MS = 1500;
/** Before hands are shown and pots awarded. */
export const SHOWDOWN_DELAY_MS = 1000;
/** Added to `settings.nextHandDelaySec` after a hand that was run twice. */
export const RUN_TWICE_EXTRA_DELAY_MS = 2000;
/** When dealing becomes possible again (game started or resumed, someone sat, returned or reconnected). */
export const DEAL_RESUME_DELAY_MS = 1500;
/** After a rabbit hunt is revealed, the next deal waits at least this long so everyone can look at the cards. */
export const RABBIT_VIEW_MS = 5000;
/** After a player shows cards once the hand is over, the next deal waits at least this long. */
export const SHOW_VIEW_MS = 3000;

// ───────── Timers ─────────

/** Decision deadline for a disconnected player when there is no turn timer. */
export const DISCONNECTED_FALLBACK_MS = 30_000;
/** How long the all-in players have to vote on running it twice. */
export const RIT_VOTE_MS = 10_000;
/**
 * When a bot answers a choice phase: `min` plus up to `spread` ms, plus
 * `stagger` per bot before it, so a table of bots does not flip at once.
 * Picking cards to throw away looks slower than a yes/no or a single card.
 */
export const BOT_DISCARD_MS = { min: 900, spread: 700, stagger: 120 } as const;
export const BOT_QUICK_CHOICE_MS = { min: 600, spread: 500, stagger: 120 } as const;

// ───────── History caps ─────────

/** Chat messages kept in the snapshot and sent in `welcome`. */
export const CHAT_HISTORY = 100;

// ───────── Rate limits ─────────

export const CHAT_RATE_COUNT = 5;
export const CHAT_RATE_WINDOW_MS = 5000;
export const EMOTE_MIN_INTERVAL_MS = 1000;

// ───────── Input limits ─────────

export const TOKEN_MIN_LENGTH = 8;
export const TOKEN_MAX_LENGTH = 200;
export const MAX_EMOTE_LENGTH = 16;
export const HANDS_PAGE_DEFAULT = 20;
export const HANDS_PAGE_MAX = 50;
/** Largest stack the host may set. */
export const MAX_STACK = 1_000_000_000;
/** Highest level the host may jump to. */
export const MAX_BLIND_LEVEL = 200;
/** Generated blinds are capped here so they stay whole, finite numbers. */
export const MAX_BLIND = 1_000_000_000_000;
/** Safety bound on timer steps processed in one call. */
export const MAX_STEPS_PER_CALL = 2000;
/** Settings changes listed by name in a notice; more are summarised as "and N more". */
export const NOTICE_MAX_CHANGES = 3;
/** Name used when a new player gives none. */
export const DEFAULT_PLAYER_NAME = 'Player';
