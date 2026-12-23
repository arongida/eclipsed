import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FIRST_PASS_BONUS, applyMove, canAct, canReact, createGame, scoreBreakdown, upgradeState } from './game.js';
import type { GameState, Move } from './types.js';

function must(state: GameState, playerId: string, move: Move): GameState {
  const r = applyMove(state, playerId, move);
  if (!r.ok) throw new Error(`${move.type} by ${playerId} failed: ${r.error}`);
  return r.state;
}

function refused(state: GameState, playerId: string, move: Move): string {
  const r = applyMove(state, playerId, move);
  assert.equal(r.ok, false, `${move.type} should have been refused`);
  return (r as { error: string }).error;
}

function game(players = ['a', 'b']): GameState {
  let s = createGame('g1', 42);
  for (const id of players) s = must(s, id, { type: 'join', name: id.toUpperCase() });
  s = must(s, 'a', { type: 'start' });
  // Plenty of materials so reaction builds are affordable.
  for (const p of s.players) p.storage.materials = 20;
  return s;
}

const player = (s: GameState, id: string) => s.players.find((p) => p.id === id)!;
const home = (s: GameState, id: string) => s.sectors.find((x) => x.kind === 'home' && x.owner === id)!;

test('the first to pass gets money and starts next round; later passers do not', () => {
  let s = game();
  const before = player(s, 'a').storage.money;
  s = must(s, 'a', { type: 'pass', reactions: false });
  assert.equal(player(s, 'a').storage.money, before + FIRST_PASS_BONUS);
  const bBefore = player(s, 'b').storage.money;
  s = must(s, 'b', { type: 'pass', reactions: false });
  assert.equal(s.round, 2);
  assert.equal(s.activeSeat, 0);
  assert.ok(player(s, 'b').storage.money < bBefore + FIRST_PASS_BONUS + 10);
});

test('after passing you get reaction turns: one Build, Upgrade or Move', () => {
  let s = game();
  s = must(s, 'a', { type: 'pass' });
  // Bence acts; then it's Áron's reaction turn.
  s = must(s, 'b', { type: 'trade', from: 'materials', to: 'money', amount: 1 });
  const h = home(s, 'b');
  s = must(s, 'b', { type: 'build', builds: [{ ship: 'interceptor', q: h.q, r: h.r }] });
  assert.ok(canReact(s, 'a'));
  assert.ok(!canAct(s, 'a'));
  const ah = home(s, 'a');
  // Not Explore, Influence or Research.
  assert.match(refused(s, 'a', { type: 'research', tech: s.techMarket[0]! }), /reactions/);
  assert.match(refused(s, 'a', { type: 'influence', steps: [] }), /reactions/);
  // Only one activation.
  assert.match(refused(s, 'a', { type: 'build', builds: [{ ship: 'interceptor', q: ah.q, r: ah.r }, { ship: 'interceptor', q: ah.q, r: ah.r }] }), /at most 1/);
  const discs = player(s, 'a').discsOnTrack;
  s = must(s, 'a', { type: 'build', builds: [{ ship: 'interceptor', q: ah.q, r: ah.r }] });
  assert.equal(player(s, 'a').discsOnTrack, discs - 1, 'a reaction uses a disc too');
  assert.equal(s.activeSeat, 1, "back to Bence's turn");
});

test('a passed player can skip a reaction turn, or stop reacting for the round', () => {
  let s = game(['a', 'b', 'c']);
  s = must(s, 'a', { type: 'pass' });
  s = must(s, 'b', { type: 'trade', from: 'materials', to: 'money', amount: 1 }); // free; still b's turn
  const bh = home(s, 'b');
  s = must(s, 'b', { type: 'build', builds: [{ ship: 'interceptor', q: bh.q, r: bh.r }] });
  const ch = home(s, 'c');
  s = must(s, 'c', { type: 'build', builds: [{ ship: 'interceptor', q: ch.q, r: ch.r }] });
  assert.ok(canReact(s, 'a'));
  s = must(s, 'a', { type: 'skipReaction' });
  assert.equal(s.activeSeat, 1);
  s = must(s, 'b', { type: 'build', builds: [{ ship: 'interceptor', q: bh.q, r: bh.r }] });
  s = must(s, 'c', { type: 'build', builds: [{ ship: 'interceptor', q: ch.q, r: ch.r }] });
  s = must(s, 'a', { type: 'skipReaction', rest: true });
  s = must(s, 'b', { type: 'build', builds: [{ ship: 'interceptor', q: bh.q, r: bh.r }] });
  s = must(s, 'c', { type: 'build', builds: [{ ship: 'interceptor', q: ch.q, r: ch.r }] });
  assert.equal(s.activeSeat, 1, 'Áron is skipped now');
  assert.match(refused(s, 'b', { type: 'skipReaction' }), /Pass first/);
});

test('passing without reactions means no reaction turns at all', () => {
  let s = game();
  s = must(s, 'a', { type: 'pass', reactions: false });
  const h = home(s, 'b');
  s = must(s, 'b', { type: 'build', builds: [{ ship: 'interceptor', q: h.q, r: h.r }] });
  assert.equal(s.activeSeat, 1);
});

test('the action phase ends the moment the last player passes, even with reactions on', () => {
  let s = game();
  s = must(s, 'a', { type: 'pass' });
  s = must(s, 'b', { type: 'pass' });
  assert.equal(s.round, 2);
  assert.ok(s.players.every((p) => !p.passed && p.reactions));
});

test('score breakdown adds up', () => {
  const s = game();
  player(s, 'a').reputation = [3, 2];
  player(s, 'a').techs = ['plasma', 'aegis', 'neural', 'advanced-mining'];
  const b = scoreBreakdown(s)['a']!;
  assert.deepEqual(b, { sectors: 3, reputation: 5, techs: 1, discoveries: 0, monoliths: 0, diplomacy: 0, species: 0, total: 9 });
});

test('games from step 4 are upgraded with reactions on', () => {
  const s = game() as unknown as Record<string, unknown>;
  s.schemaVersion = 4;
  for (const p of s.players as Record<string, unknown>[]) delete p.reactions;
  const up = upgradeState(s)!;
  assert.equal(up.schemaVersion, 11);
  assert.ok(up.players.every((p) => p.reactions));
});
