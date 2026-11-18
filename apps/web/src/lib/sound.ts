/**
 * Table sounds, synthesised with the Web Audio API (no audio files).
 *
 * Browsers only let audio start after a user gesture, so the AudioContext is
 * created (or resumed) on the first pointer or key press. Every sound honours
 * the `sound` and `volume` preferences at the moment it is played.
 */
import { usePrefs } from '../store/prefs';

export type SoundName =
  | 'deal'
  | 'check'
  | 'chips'
  | 'fold'
  | 'allIn'
  | 'board'
  | 'win'
  | 'turn'
  | 'timerLow'
  | 'pop'
  | 'collect'
  | 'chime';

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let noiseBuffer: AudioBuffer | null = null;
let unlockInstalled = false;

function context(): AudioContext | null {
  if (ctx) return ctx;
  const Ctor =
    typeof window === 'undefined'
      ? undefined
      : (window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext);
  if (!Ctor) return null;
  try {
    ctx = new Ctor();
  } catch {
    return null;
  }
  master = ctx.createGain();
  master.connect(ctx.destination);
  return ctx;
}

/** Call once at startup; resumes audio on the first user gesture. Safe to call repeatedly. */
export function installAudioUnlock(): void {
  if (unlockInstalled || typeof window === 'undefined') return;
  unlockInstalled = true;
  const unlock = () => {
    const ac = context();
    if (ac && ac.state !== 'running') void ac.resume().catch(() => undefined);
    if (ac?.state === 'running') {
      window.removeEventListener('pointerdown', unlock, true);
      window.removeEventListener('keydown', unlock, true);
    }
  };
  window.addEventListener('pointerdown', unlock, true);
  window.addEventListener('keydown', unlock, true);
}

function noise(ac: AudioContext): AudioBuffer {
  if (noiseBuffer && noiseBuffer.sampleRate === ac.sampleRate) return noiseBuffer;
  const length = Math.floor(ac.sampleRate * 0.5);
  const buffer = ac.createBuffer(1, length, ac.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
  noiseBuffer = buffer;
  return buffer;
}

interface ToneOpts {
  freq: number;
  /** Frequency at the end of the sound (exponential glide). */
  to?: number;
  type?: OscillatorType;
  start?: number;
  duration: number;
  gain?: number;
  attack?: number;
}

function tone(ac: AudioContext, out: AudioNode, o: ToneOpts): void {
  const t0 = ac.currentTime + (o.start ?? 0);
  const osc = ac.createOscillator();
  const g = ac.createGain();
  osc.type = o.type ?? 'sine';
  osc.frequency.setValueAtTime(o.freq, t0);
  if (o.to) osc.frequency.exponentialRampToValueAtTime(o.to, t0 + o.duration);
  const peak = o.gain ?? 0.3;
  const attack = o.attack ?? 0.005;
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(peak, t0 + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + o.duration);
  osc.connect(g).connect(out);
  osc.start(t0);
  osc.stop(t0 + o.duration + 0.02);
}

interface NoiseOpts {
  start?: number;
  duration: number;
  gain?: number;
  filter: BiquadFilterType;
  freq: number;
  to?: number;
  q?: number;
  attack?: number;
}

function burst(ac: AudioContext, out: AudioNode, o: NoiseOpts): void {
  const t0 = ac.currentTime + (o.start ?? 0);
  const src = ac.createBufferSource();
  src.buffer = noise(ac);
  const filter = ac.createBiquadFilter();
  filter.type = o.filter;
  filter.frequency.setValueAtTime(o.freq, t0);
  if (o.to) filter.frequency.exponentialRampToValueAtTime(o.to, t0 + o.duration);
  filter.Q.value = o.q ?? 1;
  const g = ac.createGain();
  const peak = o.gain ?? 0.3;
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(peak, t0 + (o.attack ?? 0.004));
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + o.duration);
  src.connect(filter).connect(g).connect(out);
  src.start(t0, Math.random() * 0.3);
  src.stop(t0 + o.duration + 0.02);
}

/** A single chip hitting others: a short bright click with a little ring. */
function chipClick(ac: AudioContext, out: AudioNode, start: number, gain: number): void {
  const pitch = 3200 + Math.random() * 1800;
  burst(ac, out, { start, duration: 0.035, gain, filter: 'bandpass', freq: pitch, q: 6 });
  tone(ac, out, { start, freq: pitch * 0.9, duration: 0.05, gain: gain * 0.25, type: 'triangle' });
}

const SYNTHS: Record<SoundName, (ac: AudioContext, out: AudioNode) => void> = {
  deal: (ac, out) => {
    burst(ac, out, { duration: 0.09, gain: 0.35, filter: 'bandpass', freq: 2400, to: 5200, q: 0.8, attack: 0.01 });
    burst(ac, out, { start: 0.11, duration: 0.09, gain: 0.3, filter: 'bandpass', freq: 2400, to: 5200, q: 0.8, attack: 0.01 });
  },
  board: (ac, out) => {
    burst(ac, out, { duration: 0.08, gain: 0.3, filter: 'bandpass', freq: 1800, to: 4200, q: 0.9, attack: 0.01 });
    tone(ac, out, { start: 0.05, freq: 180, to: 120, duration: 0.06, gain: 0.25 });
  },
  check: (ac, out) => {
    tone(ac, out, { freq: 190, to: 110, duration: 0.09, gain: 0.55 });
    tone(ac, out, { start: 0.12, freq: 190, to: 110, duration: 0.09, gain: 0.5 });
    burst(ac, out, { duration: 0.03, gain: 0.12, filter: 'lowpass', freq: 900 });
    burst(ac, out, { start: 0.12, duration: 0.03, gain: 0.1, filter: 'lowpass', freq: 900 });
  },
  chips: (ac, out) => {
    for (let i = 0; i < 4; i++) chipClick(ac, out, i * 0.035 + Math.random() * 0.015, 0.22 - i * 0.03);
  },
  collect: (ac, out) => {
    for (let i = 0; i < 7; i++) chipClick(ac, out, 0.02 + i * 0.03 + Math.random() * 0.02, 0.12);
  },
  allIn: (ac, out) => {
    for (let i = 0; i < 9; i++) chipClick(ac, out, i * 0.028 + Math.random() * 0.02, 0.2);
    tone(ac, out, { start: 0.05, freq: 220, to: 440, duration: 0.35, gain: 0.12, type: 'sawtooth', attack: 0.04 });
    tone(ac, out, { start: 0.05, freq: 330, to: 660, duration: 0.35, gain: 0.08, type: 'triangle', attack: 0.04 });
  },
  fold: (ac, out) => {
    burst(ac, out, { duration: 0.18, gain: 0.22, filter: 'lowpass', freq: 2200, to: 400, q: 0.7, attack: 0.02 });
  },
  win: (ac, out) => {
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((f, i) => tone(ac, out, { start: i * 0.075, freq: f, duration: 0.45, gain: 0.16, type: 'triangle' }));
    tone(ac, out, { start: 0.3, freq: 1046.5 * 1.5, duration: 0.5, gain: 0.05, type: 'sine' });
  },
  turn: (ac, out) => {
    tone(ac, out, { freq: 784, duration: 0.22, gain: 0.22, type: 'sine' });
    tone(ac, out, { start: 0.13, freq: 1175, duration: 0.35, gain: 0.22, type: 'sine' });
  },
  timerLow: (ac, out) => {
    tone(ac, out, { freq: 1320, duration: 0.07, gain: 0.12, type: 'square' });
  },
  pop: (ac, out) => {
    tone(ac, out, { freq: 900, to: 500, duration: 0.09, gain: 0.18, type: 'sine' });
  },
  chime: (ac, out) => {
    tone(ac, out, { freq: 660, duration: 0.3, gain: 0.14, type: 'triangle' });
    tone(ac, out, { start: 0.1, freq: 990, duration: 0.4, gain: 0.12, type: 'triangle' });
  },
};

const lastPlayed = new Map<SoundName, number>();
/** Minimum gap between two plays of the same sound, so a burst of events does not clip. */
const MIN_GAP_MS: Partial<Record<SoundName, number>> = { chips: 60, deal: 120, board: 70, win: 400, pop: 80, collect: 200 };

/** Play a sound now (or after `delayMs`), if sound is on. */
export function playSound(name: SoundName, delayMs = 0): void {
  const { sound, volume } = usePrefs.getState();
  if (!sound || volume <= 0) return;
  if (delayMs > 0) {
    window.setTimeout(() => playSound(name), delayMs);
    return;
  }
  const now = performance.now();
  const gap = MIN_GAP_MS[name] ?? 0;
  if (now - (lastPlayed.get(name) ?? -Infinity) < gap) return;
  lastPlayed.set(name, now);

  // Creating an AudioContext before any user gesture only produces a browser warning.
  const activated = (navigator as Navigator & { userActivation?: { hasBeenActive: boolean } }).userActivation?.hasBeenActive;
  if (!ctx && activated === false) return;
  const ac = context();
  if (!ac || !master) return;
  if (ac.state !== 'running') {
    // Not unlocked yet: no gesture has happened, so stay silent rather than queueing sounds.
    void ac.resume().catch(() => undefined);
    return;
  }
  // Perceived loudness is roughly logarithmic; square the slider for a natural feel.
  master.gain.setValueAtTime(Math.min(1, volume) ** 2 * 1.2, ac.currentTime);
  try {
    SYNTHS[name](ac, master);
  } catch {
    // Audio failures must never break the table.
  }
}
