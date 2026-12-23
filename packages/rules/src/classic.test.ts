/** Games started before the numbers matched Second Dawn go on exactly as they were. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { applyMove, createGame, scoreBreakdown, upgradeState } from './game.js';
import { techCost } from './tech.js';
import type { GameState, Move, Resources } from './types.js';

interface Recording {
  state: unknown;
  moves: [string, Move][];
  scores: Record<string, Record<string, number>>;
  winnerIds: string[];
  storage: Resources[];
}

test('a game saved in round 5 ends exactly as it did under the old rules', () => {
  const rec = JSON.parse(readFileSync(new URL('../fixtures/game-v10.json', import.meta.url), 'utf8')) as Recording;
  let s = upgradeState(rec.state) as GameState;
  assert.equal(s.edition, 1);
  for (const [id, move] of rec.moves) {
    const r = applyMove(s, id, move);
    assert.ok(r.ok, `${JSON.stringify(move)}: ${r.ok ? '' : r.error}`);
    s = r.state;
  }
  assert.equal(s.status, 'finished');
  for (const [id, line] of Object.entries(rec.scores)) assert.deepEqual(scoreBreakdown(s)[id], { ...line, species: 0 });
  assert.deepEqual(s.winnerIds, rec.winnerIds);
  assert.deepEqual(s.players.map((p) => p.storage), rec.storage);
});

test('a game still in the lobby gets the new rules', () => {
  const r = applyMove(createGame('g', 1), 'a', { type: 'join', name: 'A' });
  assert.ok(r.ok);
  const old = structuredClone(r.state) as unknown as Record<string, unknown>;
  old.schemaVersion = 10;
  delete old.edition;
  const up = upgradeState(old)!;
  assert.equal(up.edition, 2);
  assert.equal(up.players[0]!.species, 'terran');
});

test('old and new prices side by side', () => {
  assert.equal(techCost('metasynthesis', { techs: [], species: 'classic-terran' }), 9);
  assert.equal(techCost('metasynthesis', { techs: [], species: 'terran' }), 17);
  assert.equal(techCost('orbital-yards', { techs: [], species: 'terran' }), Infinity, 'gone from new games');
});
