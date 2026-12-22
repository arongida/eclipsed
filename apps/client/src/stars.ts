/** The maths of the starfield, free of Phaser so it can be tested. */

export type StarColor = 'white' | 'blue' | 'warm';

export interface Star {
  /** Position as a fraction of the field, 0 to 1. */
  x: number;
  y: number;
  color: StarColor;
  /** Resting brightness, 0 to 1. */
  base: number;
  /** How far the brightness swings around it; 0 for a steady star. */
  swing: number;
  /** Glimmers per second, and where in its cycle it starts. */
  speed: number;
  phase: number;
  /** A bright star whose cross of light flares up now and then. */
  flare: boolean;
}

export interface LayerSpec {
  /** Stars per million square pixels of screen, so every window size looks alike. */
  density: number;
  /** How far the layer slides, in pixels, when the cursor goes from the centre to an edge. */
  shift: number;
  base: [number, number];
  flares: number;
}

/** Far to near: more and fainter stars that hardly move, to a few bright ones that move most. */
export const LAYERS: LayerSpec[] = [
  { density: 230, shift: 5, base: [0.2, 0.45], flares: 0 },
  { density: 110, shift: 12, base: [0.4, 0.75], flares: 0 },
  { density: 28, shift: 24, base: [0.7, 1], flares: 12 },
];

/** Small seeded generator (mulberry32): the same sky every time. */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function makeStars(spec: LayerSpec, areaPx: number, seed: number): Star[] {
  const rnd = seeded(seed);
  const scale = areaPx / 1_000_000;
  const flares = Math.round(spec.flares * scale);
  const count = Math.round(spec.density * scale) + flares;
  return Array.from({ length: count }, (_, i) => {
    const flare = i < flares;
    const pick = rnd();
    const base = spec.base[0] + rnd() * (spec.base[1] - spec.base[0]);
    // About half the stars glimmer; if all did, the sky would look like noise.
    const glimmers = flare || rnd() < 0.5;
    return {
      x: rnd(),
      y: rnd(),
      color: pick < 0.6 ? 'white' : pick < 0.88 ? 'blue' : 'warm',
      base,
      swing: glimmers ? base * (0.35 + rnd() * 0.45) : 0,
      speed: 0.12 + rnd() * 0.4,
      phase: rnd() * Math.PI * 2,
      flare,
    };
  });
}

/** A star's brightness at `seconds`. Two waves of unrelated length, so it never looks like a loop. */
export function brightness(star: Star, seconds: number): number {
  if (star.swing === 0) return star.base;
  const t = seconds * star.speed * Math.PI * 2 + star.phase;
  const wave = 0.65 * Math.sin(t) + 0.35 * Math.sin(t * 2.37 + star.phase);
  return Math.min(1, Math.max(0.05, star.base + star.swing * wave));
}

/** How strongly a flare star's cross shines: dark most of the time, with a soft peak. */
export function flareGlow(star: Star, seconds: number): number {
  const s = Math.sin(seconds * star.speed * 0.6 * Math.PI * 2 + star.phase);
  return 0.18 + 0.82 * Math.max(0, s) ** 4;
}

/** Ease `from` towards `to`; the same feel at any frame rate. */
export function ease(from: number, to: number, deltaMs: number, tauMs = 280): number {
  return to + (from - to) * Math.exp(-deltaMs / tauMs);
}
