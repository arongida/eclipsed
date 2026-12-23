/** Who is in the lobby: leaving, being removed, and who runs it. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyMove, createGame, viewFor } from './game.js';
import type { GameState, Move } from './types.js';

function must(s: GameState, id: string, m: Move): GameState {
  const r = applyMove(s, id, m);
  if (!r.ok) throw new Error(`${m.type} by ${id}: ${r.error}`);
  return r.state;
}
function refused(s: GameState, id: string, m: Move): string {
  const r = applyMove(s, id, m);
  assert.equal(r.ok, false, `${m.type} should have been refused`);
  return (r as { error: string }).error;
}
function lobby(...ids: string[]): GameState {
  let s = createGame('g', 5);
  for (const id of ids) s = must(s, id, { type: 'join', name: id.toUpperCase() });
  return s;
}
const ids = (s: GameState) => s.players.map((p) => p.id);

test('anyone can leave the lobby, freeing their seat, colour and species', () => {
  let s = must(lobby('a', 'b', 'c'), 'b', { type: 'chooseSpecies', species: 'hydrel' });
  s = must(s, 'b', { type: 'leave' });
  assert.deepEqual(ids(s), ['a', 'c']);
  assert.deepEqual(s.players.map((p) => p.seat), [0, 1]);
  assert.equal(new Set(s.players.map((p) => p.color)).size, 2);
  s = must(s, 'c', { type: 'chooseSpecies', species: 'hydrel' });
  assert.match(refused(s, 'b', { type: 'leave' }), /not in this game/);
  // Leaving isn't final.
  s = must(s, 'b', { type: 'join', name: 'B' });
  assert.equal(must(s, 'a', { type: 'start' }).status, 'playing');
});

test('when the host leaves, the next person runs the lobby, never a bot', () => {
  let s = must(lobby('a'), 'a', { type: 'addBot' });
  s = must(s, 'b', { type: 'join', name: 'B' });
  s = must(s, 'a', { type: 'leave' });
  assert.equal(s.hostId, 'b');
  assert.equal(must(s, 'b', { type: 'start' }).status, 'playing');
});

test('when the last person leaves, the lobby is empty and the next to come hosts it', () => {
  let s = must(lobby('a', 'b'), 'a', { type: 'addBot' });
  s = must(s, 'a', { type: 'kick', playerId: 'b' });
  s = must(s, 'a', { type: 'leave' });
  assert.deepEqual([s.players.length, s.hostId], [0, null]);
  s = must(s, 'b', { type: 'join', name: 'B' });
  assert.equal(s.hostId, 'b');
});

test('the host can remove a player, who stays out until let back in', () => {
  let s = lobby('a', 'b', 'c');
  assert.match(refused(s, 'b', { type: 'kick', playerId: 'c' }), /Only the host/);
  assert.match(refused(s, 'a', { type: 'kick', playerId: 'a' }), /leave/);
  assert.match(refused(s, 'a', { type: 'kick', playerId: 'nobody' }), /not in the game/);
  s = must(s, 'a', { type: 'kick', playerId: 'b' });
  assert.deepEqual(ids(s), ['a', 'c']);
  assert.match(refused(s, 'b', { type: 'join', name: 'B' }), /removed you/);
  assert.deepEqual(viewFor(s, 'a').kicked, [{ id: 'b', name: 'B' }]);
  assert.equal(viewFor(s, 'c').kicked, undefined, 'only the host sees the list');
  assert.equal(viewFor(s, null).kicked, undefined);
  assert.match(refused(s, 'c', { type: 'unkick', playerId: 'b' }), /Only the host/);
  s = must(s, 'a', { type: 'unkick', playerId: 'b' });
  s = must(s, 'b', { type: 'join', name: 'B' });
  assert.deepEqual(ids(s), ['a', 'c', 'b']);
});

test('nobody leaves or is removed once the game has started', () => {
  const s = must(lobby('a', 'b'), 'a', { type: 'start' });
  assert.match(refused(s, 'b', { type: 'leave' }), /lobby/);
  assert.match(refused(s, 'a', { type: 'kick', playerId: 'b' }), /lobby/);
});

test('bots can be removed and added in any order', () => {
  // Bots were numbered by how many there were, so after removing the first of two, the next one clashed.
  let s = must(must(lobby('a'), 'a', { type: 'addBot' }), 'a', { type: 'addBot' });
  s = must(s, 'a', { type: 'kick', playerId: s.players[1]!.id });
  s = must(must(s, 'a', { type: 'addBot' }), 'a', { type: 'addBot' });
  assert.equal(new Set(ids(s)).size, 4);
  assert.equal(new Set(s.players.map((p) => p.name)).size, 4);
  // The old move still works for bots only.
  s = must(s, 'a', { type: 'removeBot', playerId: s.players[2]!.id });
  s = must(s, 'b', { type: 'join', name: 'B' });
  assert.match(refused(s, 'a', { type: 'removeBot', playerId: 'b' }), /not a bot/);
  assert.equal(s.kicked, undefined, 'bots need no ban');
});
