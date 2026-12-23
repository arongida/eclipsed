/**
 * Sound effects, synthesised on the fly with the Web Audio API: no audio files to load
 * or license, and each one is a few lines to tweak. Off until the page has been clicked
 * once (browsers block audio before that), and muted with the button in the panel; the
 * choice is remembered in this browser.
 *
 * Safari is the strict one: an audio context made outside a click stays paused, only
 * some events count as a click (not pointerdown), and iOS can interrupt the context
 * later (a call, the lock screen). So the context is only ever made and resumed inside
 * a real gesture, every gesture tries again until it runs, and a silent sample is
 * played to fully wake it, which older iOS needs.
 */

export type Sfx = 'click' | 'turn' | 'round' | 'cube' | 'disc' | 'laser' | 'hit' | 'explode' | 'miss' | 'discovery' | 'error' | 'build' | 'warp';

const KEY = 'eclipsed.muted';

class SoundBoard {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  muted = readMuted();
  private logged = false;

  constructor() {
    // Browsers only allow audio after a user gesture. Listen to every kind Safari and
    // others accept, and keep listening: the context can be interrupted later on iOS.
    // Only events Safari counts as a real click: an audio engine made on pointerdown
    // there can say "running" and still stay silent.
    const unlock = () => this.unlock();
    for (const type of ['click', 'touchend', 'keydown']) {
      window.addEventListener(type, unlock, { capture: true, passive: true });
    }
    // iPhone/iPad (16.4+): play even with the ring/silent switch on, like a game or video.
    const session = (navigator as unknown as { audioSession?: { type: string } }).audioSession;
    if (session && navigator.maxTouchPoints > 0) {
      try {
        session.type = 'playback';
      } catch {
        // Not supported here; the silent switch then mutes the game on iPhone.
      }
    }
  }

  /** True once sound can actually play (after the first click or key press). */
  get ready(): boolean {
    return this.ctx?.state === 'running';
  }

  /** The audio engine, once a click has made one. The music plays through it too. */
  get context(): AudioContext | null {
    return this.ctx;
  }

  private unlock() {
    if (this.ready) return;
    const ctx = this.ensure();
    if (!ctx) return;
    // Resume synchronously inside the gesture, then play one silent sample.
    void ctx.resume().catch(() => undefined);
    try {
      const src = ctx.createBufferSource();
      src.buffer = ctx.createBuffer(1, 1, 22050);
      src.connect(ctx.destination);
      src.start(0);
    } catch {
      // Nothing to wake; resume() alone is enough in modern browsers.
    }
    // Safari can report "running" while its clock stands still, which plays nothing.
    // If the clock hasn't moved shortly after, throw this engine away and make a fresh
    // one on the next click.
    const started = ctx.currentTime;
    setTimeout(() => {
      if (this.ctx !== ctx || ctx.currentTime > started + 0.05) return;
      console.warn(`[sound] audio clock stuck at ${ctx.currentTime.toFixed(3)}s (${ctx.state}); will restart on the next click`);
      void ctx.close().catch(() => undefined);
      this.ctx = null;
      this.master = null;
    }, 500);
  }

  setMuted(m: boolean) {
    this.muted = m;
    try {
      localStorage.setItem(KEY, m ? '1' : '0');
    } catch {
      // Storage can be unavailable (private mode); the choice then lasts for this visit.
    }
    if (this.master) this.master.gain.value = m ? 0 : 0.5;
  }

  play(name: Sfx, delaySeconds = 0) {
    // Never make the context here: one made outside a click stays paused in Safari.
    const ctx = this.ctx;
    if (this.muted || !ctx || ctx.state !== 'running') return;
    // A small lead so nothing is scheduled in the audio thread's past (Safari runs late).
    const t = ctx.currentTime + 0.03 + delaySeconds;
    if (!this.logged) {
      this.logged = true;
      console.info(`[sound] first sound at ${ctx.currentTime.toFixed(2)}s, ${ctx.sampleRate} Hz`);
    }
    EFFECTS[name](ctx, this.master!, t);
  }

  private ensure(): AudioContext | null {
    if (this.ctx) return this.ctx;
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    this.ctx = new Ctor();
    // Say what the audio engine is doing: handy when a browser keeps it quiet.
    const ctx = this.ctx;
    console.info(`[sound] audio ${ctx.state}`);
    ctx.addEventListener('statechange', () => console.info(`[sound] audio ${ctx.state}`));
    this.master = this.ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.5;
    this.master.connect(this.ctx.destination);
    return this.ctx;
  }
}

function readMuted(): boolean {
  try {
    return localStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
}

type Effect = (ctx: AudioContext, out: AudioNode, t: number) => void;

/** A note: oscillator through an envelope, optionally sliding in pitch. */
function tone(ctx: AudioContext, out: AudioNode, t: number, o: { type?: OscillatorType; from: number; to?: number; dur: number; vol?: number; attack?: number }) {
  const osc = ctx.createOscillator();
  const env = ctx.createGain();
  osc.type = o.type ?? 'sine';
  osc.frequency.setValueAtTime(o.from, t);
  if (o.to) osc.frequency.exponentialRampToValueAtTime(o.to, t + o.dur);
  const vol = o.vol ?? 0.3;
  env.gain.setValueAtTime(0.0001, t);
  env.gain.exponentialRampToValueAtTime(vol, t + (o.attack ?? 0.005));
  env.gain.exponentialRampToValueAtTime(0.0001, t + o.dur);
  osc.connect(env).connect(out);
  osc.start(t);
  osc.stop(t + o.dur + 0.02);
}

/** A burst of filtered noise, for impacts and explosions. */
function noise(ctx: AudioContext, out: AudioNode, t: number, o: { dur: number; vol?: number; from?: number; to?: number; q?: number }) {
  const length = Math.ceil(ctx.sampleRate * o.dur);
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.Q.value = o.q ?? 1;
  filter.frequency.setValueAtTime(o.from ?? 3000, t);
  filter.frequency.exponentialRampToValueAtTime(o.to ?? 200, t + o.dur);
  const env = ctx.createGain();
  env.gain.setValueAtTime(o.vol ?? 0.4, t);
  env.gain.exponentialRampToValueAtTime(0.0001, t + o.dur);
  src.connect(filter).connect(env).connect(out);
  src.start(t);
  src.stop(t + o.dur);
}

const EFFECTS: Record<Sfx, Effect> = {
  click: (c, o, t) => tone(c, o, t, { type: 'triangle', from: 880, to: 660, dur: 0.06, vol: 0.12 }),
  turn: (c, o, t) => {
    // A rising three-note chime.
    [523.25, 659.25, 783.99].forEach((f, i) => tone(c, o, t + i * 0.11, { type: 'sine', from: f, dur: 0.5, vol: 0.18 }));
  },
  round: (c, o, t) => {
    tone(c, o, t, { type: 'sine', from: 392, dur: 0.7, vol: 0.15 });
    tone(c, o, t + 0.14, { type: 'sine', from: 587.33, dur: 0.9, vol: 0.13 });
  },
  cube: (c, o, t) => tone(c, o, t, { type: 'square', from: 300, to: 520, dur: 0.09, vol: 0.06 }),
  disc: (c, o, t) => {
    tone(c, o, t, { type: 'triangle', from: 220, to: 180, dur: 0.12, vol: 0.2 });
    noise(c, o, t, { dur: 0.05, vol: 0.08, from: 2000, to: 600 });
  },
  laser: (c, o, t) => tone(c, o, t, { type: 'sawtooth', from: 1400, to: 180, dur: 0.18, vol: 0.07 }),
  hit: (c, o, t) => {
    noise(c, o, t, { dur: 0.18, vol: 0.25, from: 2500, to: 300 });
    tone(c, o, t, { type: 'square', from: 160, to: 60, dur: 0.15, vol: 0.08 });
  },
  explode: (c, o, t) => {
    noise(c, o, t, { dur: 0.9, vol: 0.5, from: 1800, to: 60, q: 0.7 });
    tone(c, o, t, { type: 'sine', from: 90, to: 30, dur: 0.8, vol: 0.3 });
  },
  miss: (c, o, t) => tone(c, o, t, { type: 'sine', from: 600, to: 900, dur: 0.12, vol: 0.05 }),
  discovery: (c, o, t) => {
    [659.25, 783.99, 987.77, 1318.5].forEach((f, i) => tone(c, o, t + i * 0.07, { type: 'triangle', from: f, dur: 0.35, vol: 0.1 }));
  },
  error: (c, o, t) => {
    tone(c, o, t, { type: 'square', from: 220, dur: 0.12, vol: 0.06 });
    tone(c, o, t + 0.13, { type: 'square', from: 165, dur: 0.18, vol: 0.06 });
  },
  build: (c, o, t) => {
    noise(c, o, t, { dur: 0.12, vol: 0.12, from: 4000, to: 1500, q: 4 });
    tone(c, o, t + 0.08, { type: 'triangle', from: 330, to: 440, dur: 0.25, vol: 0.12 });
  },
  warp: (c, o, t) => tone(c, o, t, { type: 'sine', from: 180, to: 900, dur: 0.45, vol: 0.12, attack: 0.08 }),
};

export const sound = new SoundBoard();
