import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LAYERS, brightness, ease, flareGlow, makeStars } from '../src/stars';

const AREA = 1440 * 900;

test('the sky is the same every time and fills the window evenly', () => {
  for (const spec of LAYERS) {
    const stars = makeStars(spec, AREA, 11);
    assert.deepEqual(stars, makeStars(spec, AREA, 11));
    assert.ok(stars.every((s) => s.x >= 0 && s.x < 1 && s.y >= 0 && s.y < 1));
    assert.ok(Math.abs(stars.length - (spec.density + spec.flares) * (AREA / 1e6)) <= 2);
    assert.ok(makeStars(spec, AREA * 2, 11).length > stars.length * 1.8, 'bigger windows get more stars');
  }
});

test('stars glimmer within bounds, some stay steady, and flares rest most of the time', () => {
  const stars = LAYERS.flatMap((spec, i) => makeStars(spec, AREA, i));
  assert.ok(stars.some((s) => s.swing === 0) && stars.some((s) => s.swing > 0));
  for (const s of stars) {
    for (let t = 0; t < 60; t += 0.7) {
      const b = brightness(s, t);
      assert.ok(b >= 0.05 && b <= 1);
      if (s.swing === 0) assert.equal(b, s.base);
    }
  }
  const flare = stars.find((s) => s.flare)!;
  const glow = Array.from({ length: 4000 }, (_, i) => flareGlow(flare, i / 10));
  assert.ok(glow.every((g) => g >= 0 && g <= 1));
  assert.ok(glow.filter((g) => g > 0.6).length < glow.length * 0.35);
  assert.ok(Math.max(...glow) > 0.95);
});

test('nearer layers move more, and easing does not depend on the frame rate', () => {
  assert.ok(LAYERS.every((l, i) => i === 0 || l.shift > LAYERS[i - 1]!.shift));
  let slow = 0, fast = 0;
  for (let i = 0; i < 30; i++) slow = ease(slow, 1, 32);
  for (let i = 0; i < 120; i++) fast = ease(fast, 1, 8);
  assert.ok(Math.abs(slow - fast) < 1e-9);
  assert.ok(slow > 0.9 && slow < 1);
});
