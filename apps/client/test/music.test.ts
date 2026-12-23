import { test } from 'node:test';
import assert from 'node:assert/strict';
import { statSync } from 'node:fs';
import { TRACKS, shuffled, type Track } from '../src/playlist.js';

test('every track plays once per round, and none twice in a row', () => {
  let last: Track | null = null;
  for (let round = 0; round < 200; round++) {
    const order = shuffled(last);
    assert.deepEqual([...order].sort(), [...TRACKS].sort());
    assert.notEqual(order[0], last);
    last = order.at(-1)!;
  }
});

test('every track in the list has its file', () => {
  for (const t of TRACKS) assert.ok(statSync(new URL(`../public/music/${t}.mp3`, import.meta.url)).size > 500_000, t);
});
