/**
 * Background music: one track after another in a shuffled order, with a pause between them.
 *
 * It plays through one <audio> element, so tracks stream instead of being loaded whole, and
 * the browser's permission to play (given by the first click) carries over to later tracks.
 * The element is wired into the sound effects' audio engine because iPhones ignore an
 * element's own volume. Music stops while the tab is hidden: games run for days, and nobody
 * wants a forgotten tab humming along.
 */
import { shuffled, type Track } from './playlist';
import { sound } from './sound';

const KEY = 'eclipsed.music';
/** Low enough to sit under the sound effects. */
const VOLUME = 0.4;
const PAUSE_BETWEEN_MS = 7000;
const FADE_SECONDS = 1.5;

class Music {
  on = readOn();
  private el: HTMLAudioElement | null = null;
  private ctx: AudioContext | null = null;
  private gain: GainNode | null = null;
  private queue: Track[] = [];
  private last: Track | null = null;
  private timer = 0;
  private failures = 0;

  constructor() {
    // Registered after the sound board's own listeners, so its audio engine exists by now.
    for (const type of ['click', 'touchend', 'keydown']) {
      window.addEventListener(type, () => this.resume(), { capture: true, passive: true });
    }
    document.addEventListener('visibilitychange', () => (document.hidden ? this.el?.pause() : this.resume()));
  }

  setOn(on: boolean) {
    this.on = on;
    try {
      localStorage.setItem(KEY, on ? '1' : '0');
    } catch {
      // Not remembered then; it still holds for this visit.
    }
    if (on) this.resume();
    else {
      window.clearTimeout(this.timer);
      this.timer = 0;
      this.el?.pause();
    }
  }

  /** Play on from where it was, or start the first track. Does nothing if it's already playing. */
  private resume() {
    if (!this.on || document.hidden || this.timer) return;
    const ctx = sound.context;
    if (!ctx) return;
    // The sound board replaces an engine that got stuck; an element can't move to another one.
    if (this.ctx !== ctx) this.connect(ctx);
    const el = this.el!;
    if (!el.src || el.ended) this.next();
    else if (el.paused) this.play();
  }

  private connect(ctx: AudioContext) {
    const at = this.el?.currentTime ?? 0;
    const src = this.el?.src;
    this.el?.pause();
    this.ctx = ctx;
    const el = new Audio();
    el.preload = 'auto';
    this.el = el;
    this.gain = ctx.createGain();
    this.gain.gain.value = 0;
    ctx.createMediaElementSource(el).connect(this.gain).connect(ctx.destination);
    el.addEventListener('playing', () => (this.failures = 0));
    el.addEventListener('ended', () => this.later());
    el.addEventListener('error', () => {
      if (this.el !== el) return;
      console.warn(`[music] could not play ${this.last}`);
      // Skip a broken track, but don't keep trying forever while offline.
      if (++this.failures < 3) this.later();
    });
    if (src) {
      el.src = src;
      el.currentTime = at;
    }
  }

  private later() {
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => {
      this.timer = 0;
      if (this.on && !document.hidden) this.next();
    }, PAUSE_BETWEEN_MS);
  }

  private next() {
    if (this.queue.length === 0) this.queue = shuffled(this.last);
    this.last = this.queue.shift()!;
    this.el!.src = `/music/${this.last}.mp3`;
    this.play();
  }

  private play() {
    const { ctx, gain } = this;
    if (!ctx || !gain) return;
    gain.gain.cancelScheduledValues(ctx.currentTime);
    gain.gain.setValueAtTime(0, ctx.currentTime);
    gain.gain.linearRampToValueAtTime(VOLUME, ctx.currentTime + FADE_SECONDS);
    // Refused before the first real click: the next one tries again.
    this.el!.play().catch(() => undefined);
  }
}

function readOn(): boolean {
  try {
    return localStorage.getItem(KEY) !== '0';
  } catch {
    return true;
  }
}

export const music = new Music();
