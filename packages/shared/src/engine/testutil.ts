// Test helpers (not exported from the engine index).
import type { Card } from '../cards';
import type { GameEvent } from '../protocol';
import { variantRules, type PlayerChoice, type VariantId } from '../variants';
import type { RandomInt } from './deck';
import {
  advance,
  applyAction,
  applyChoice,
  forceChoices,
  declineRunItTwice,
  forceAction,
  legalActionsFor,
  showCards,
  stackedDeck,
  startHand,
  voteRunItTwice,
  type HandBlinds,
  type HandOptions,
  type HandState,
  type PlayerAction,
  type StepResult,
} from './hand';

export interface GameCfg {
  /** [seat, stack] */
  players: [number, number][];
  button: number;
  blinds?: Partial<HandBlinds>;
  options?: Partial<HandOptions>;
  /** Space-separated hole cards per seat, in deal order. */
  holes?: Record<number, string>;
  /** One board, or two (Double Board). Past five cards: red-river extras. */
  board?: string | [string, string];
  /** Cards after the board(s) (second run-it-twice board, redraw stock…). */
  extra?: string;
  deck?: Card[];
  variant?: VariantId;
}

/** Shuffles nothing: `shuffleInPlace` with it keeps the order (used for redraws in tests). */
export const keepOrder: RandomInt = (n) => n - 1;

export const cards = (s: string) => s.split(' ').filter(Boolean) as Card[];

/** A small mutable driver around the pure engine for readable scenario tests. */
export class Game {
  state: HandState;
  events: GameEvent[] = [];
  lastEvents: GameEvent[] = [];

  constructor(cfg: GameCfg) {
    const seats = cfg.players.map(([s]) => s);
    const holes: Record<number, Card[]> = {};
    for (const [k, v] of Object.entries(cfg.holes ?? {})) holes[Number(k)] = cards(v);
    const rules = variantRules(cfg.variant ?? 'holdem');
    const board = Array.isArray(cfg.board) ? cfg.board.map(cards) : cards(cfg.board ?? '');
    const deck =
      cfg.deck ?? stackedDeck(seats, cfg.button, holes, board, cards(cfg.extra ?? ''), { kind: rules.deck, holeCards: rules.holeCards });
    const r = startHand({
      n: 1,
      variant: cfg.variant,
      players: cfg.players.map(([seat, stack]) => ({ seat, playerId: `p${seat}`, stack })),
      buttonSeat: cfg.button,
      blinds: { sb: 5, bb: 10, ante: 0, anteType: 'classic', ...cfg.blinds },
      deck,
      options: { runItTwice: 'off', autoMuck: false, sevenDeuceBounty: 0, ...cfg.options },
    });
    this.state = r.state;
    this.events.push(...r.events);
    this.lastEvents = r.events;
  }

  private take(r: StepResult): this {
    if (!r.ok) throw new Error(`${r.code}: ${r.error}`);
    this.state = r.state;
    this.events.push(...r.events);
    this.lastEvents = r.events;
    return this;
  }

  act(seat: number, a: PlayerAction | 'fold' | 'check' | 'call' | number): this {
    const action: PlayerAction = typeof a === 'number' ? { type: 'raise', amount: a } : typeof a === 'string' ? { type: a } : a;
    return this.take(applyAction(this.state, seat, action));
  }
  try(seat: number, a: PlayerAction) {
    return applyAction(this.state, seat, a);
  }
  force(): this {
    return this.take(forceAction(this.state));
  }
  advance(): this {
    return this.take(advance(this.state));
  }
  vote(seat: number, agree: boolean): this {
    return this.take(voteRunItTwice(this.state, seat, agree));
  }
  decline(): this {
    return this.take(declineRunItTwice(this.state));
  }
  show(seat: number, which: 'all' | 'both' | number): this {
    return this.take(showCards(this.state, seat, which));
  }
  choose(seat: number, choice: PlayerChoice, rnd: RandomInt = keepOrder): this {
    return this.take(applyChoice(this.state, seat, choice, rnd));
  }
  discard(seat: number, ...idx: number[]): this {
    return this.choose(seat, { kind: 'discard', cards: idx });
  }
  expose(seat: number, ...idx: number[]): this {
    return this.choose(seat, { kind: 'expose', cards: idx });
  }
  redraw(seat: number, redraw: boolean, rnd: RandomInt = keepOrder): this {
    return this.choose(seat, { kind: 'redraw', redraw }, rnd);
  }
  forceChoices(rnd: RandomInt = keepOrder): this {
    return this.take(forceChoices(this.state, rnd));
  }
  /** Check/call every action and advance until the hand needs something else. */
  checkDown(): this {
    for (let i = 0; i < 300; i++) {
      const w = this.state.waiting;
      if (w.kind === 'action') {
        const l = this.legal(w.seat)!;
        this.act(w.seat, l.canCheck ? 'check' : 'call');
      } else if (w.kind === 'advance') this.advance();
      else return this;
    }
    throw new Error('checkDown did not finish');
  }
  /** Calls advance until the hand needs something else. */
  advanceAll(): this {
    while (this.state.waiting.kind === 'advance') this.advance();
    return this;
  }
  legal(seat: number) {
    return legalActionsFor(this.state, seat);
  }
  get toAct(): number | null {
    return this.state.waiting.kind === 'action' ? this.state.waiting.seat : null;
  }
  seat(seat: number) {
    return this.state.seats.find((p) => p.seat === seat)!;
  }
  stacks(): Record<number, number> {
    return Object.fromEntries(this.state.seats.map((p) => [p.seat, p.stack]));
  }
  ofType<T extends GameEvent['t']>(t: T): Extract<GameEvent, { t: T }>[] {
    return this.events.filter((e): e is Extract<GameEvent, { t: T }> => e.t === t);
  }
}
