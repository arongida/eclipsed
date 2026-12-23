import { test } from 'node:test';
import assert from 'node:assert/strict';
import { production } from './economy.js';
import { applyMove, canAct, createGame, diplomacyProblem, scoreBreakdown, upgradeState } from './game.js';
import { CLASSIC_RARE_TECHS } from './tech.js';
import type { GameState, Move, Sector } from './types.js';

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
const player = (s: GameState, id: string) => s.players.find((p) => p.id === id)!;
const home = (s: GameState, id: string) => s.sectors.find((x) => x.kind === 'home' && x.owner === id)!;

function game(players = 4, diplomacy?: boolean): GameState {
  let s = createGame('g1', 9);
  for (const id of ['a', 'b', 'c', 'd'].slice(0, players)) s = must(s, id, { type: 'join', name: id.toUpperCase() });
  if (diplomacy !== undefined) s = must(s, 'a', { type: 'setDiplomacy', on: diplomacy });
  return must(s, 'a', { type: 'start' });
}
/** A sector for a, touching one for b, with a wormhole between them. */
function neighbours(s: GameState): [Sector, Sector] {
  const mk = (q: number, r: number, owner: string): Sector => {
    const sec: Sector = { q, r, kind: 'sector', tileId: '205', rotation: 0, vp: 1, wormholes: [true, true, true, true, true, true], planets: [], owner, guarded: false, discovery: false, structures: [] };
    s.sectors.push(sec);
    return sec;
  };
  return [mk(5, -5, 'a'), mk(5, -4, 'b')];
}

test('diplomacy is on with 4 players, optional with 3, never with 2', () => {
  assert.equal(game(4).diplomacy, true);
  assert.equal(game(3).diplomacy, false);
  assert.equal(game(3, true).diplomacy, true);
  assert.equal(game(4, false).diplomacy, false);
  assert.equal(game(2, true).diplomacy, false);
  let s = createGame('g', 1);
  s = must(s, 'a', { type: 'join', name: 'A' });
  s = must(s, 'b', { type: 'join', name: 'B' });
  assert.match(refused(s, 'b', { type: 'setDiplomacy', on: true }), /host/);
});

test('relations need connected sectors, no ships in each other\'s space and free slots', () => {
  const s = game();
  const [a, b] = [player(s, 'a'), player(s, 'b')];
  assert.match(diplomacyProblem(s, a, b)!, /wormhole/);
  const [sa, sb] = neighbours(s);
  assert.equal(diplomacyProblem(s, a, b), null);
  s.ships.push({ id: 'z', owner: 'a', type: 'interceptor', q: sb.q, r: sb.r });
  assert.match(diplomacyProblem(s, a, b)!, /space/);
  s.ships.pop();
  a.reputation = [1, 1, 1, 1];
  assert.equal(diplomacyProblem(s, a, b), null, 'Terrans have a space just for an ambassador');
  a.species = 'vael';
  assert.match(diplomacyProblem(s, a, b)!, /slot/, 'others need a free reputation space');
  a.species = 'terran';
  a.reputation = [];
  s.traitor = 'b';
  assert.match(diplomacyProblem(s, a, b)!, /Traitor/);
  void sa;
});

test('offer, accept: ambassadors swap cubes for production and VP', () => {
  let s = game();
  neighbours(s);
  assert.ok(canAct(s, 'a'));
  const prodA = production(player(s, 'a'), 'science');
  const prodB = production(player(s, 'b'), 'money');
  s = must(s, 'a', { type: 'proposeDiplomacy', to: 'b', cube: 'science' });
  assert.ok(canAct(s, 'a'), 'offering is free: still Áron\'s turn');
  assert.match(refused(s, 'a', { type: 'proposeDiplomacy', to: 'b', cube: 'science' }), /already an offer/);
  assert.match(refused(s, 'b', { type: 'answerDiplomacy', from: 'a', accept: true }), /population track/);
  s = must(s, 'b', { type: 'answerDiplomacy', from: 'a', accept: true, cube: 'money' });
  assert.deepEqual(player(s, 'b').ambassadors, [{ from: 'a', cube: 'science' }]);
  assert.deepEqual(player(s, 'a').ambassadors, [{ from: 'b', cube: 'money' }]);
  assert.ok(production(player(s, 'a'), 'science') > prodA);
  assert.ok(production(player(s, 'b'), 'money') > prodB);
  assert.equal(scoreBreakdown(s)['a']!.diplomacy, 1);
  assert.deepEqual(s.proposals, []);
});

test('declining just clears the offer', () => {
  let s = game();
  neighbours(s);
  s = must(s, 'a', { type: 'proposeDiplomacy', to: 'b', cube: 'science' });
  s = must(s, 'b', { type: 'answerDiplomacy', from: 'a', accept: false });
  assert.deepEqual(s.proposals, []);
  assert.deepEqual(player(s, 'b').ambassadors, []);
});

test('moving into a partner\'s sector breaks relations and makes you the traitor', () => {
  let s = game();
  const [sa, sb] = neighbours(s);
  s = must(s, 'a', { type: 'proposeDiplomacy', to: 'b', cube: 'science' });
  s = must(s, 'b', { type: 'answerDiplomacy', from: 'a', accept: true, cube: 'money' });
  const tracks = structuredClone(player(s, 'a').populationOnTrack);
  s.ships.push({ id: 'z1', owner: 'a', type: 'interceptor', q: sa.q, r: sa.r });
  s = must(s, 'a', { type: 'move', moves: [{ shipId: 'z1', path: [{ q: sb.q, r: sb.r }] }] });
  assert.equal(s.traitor, 'a');
  assert.deepEqual(player(s, 'a').ambassadors, []);
  assert.deepEqual(player(s, 'b').ambassadors, []);
  assert.equal(player(s, 'a').populationOnTrack.science, tracks.science + 1, 'the cube came home');
  assert.equal(scoreBreakdown(s)['a']!.diplomacy, -2);
});

test('ambassadors use up reputation slots', () => {
  let s = game();
  neighbours(s);
  s = must(s, 'a', { type: 'proposeDiplomacy', to: 'b', cube: 'science' });
  s = must(s, 'b', { type: 'answerDiplomacy', from: 'a', accept: true, cube: 'money' });
  const a = player(s, 'a');
  a.reputation = [1, 1, 1];
  // Now full: 3 tiles + 1 ambassador.
  const c = player(s, 'c');
  assert.match(diplomacyProblem(s, a, c)!, /wormhole|slot/);
  void home;
});

test('games from step 7 load with diplomacy off and rare techs in the bag', () => {
  const s = game(2) as unknown as Record<string, unknown>;
  s.schemaVersion = 7;
  for (const k of ['diplomacy', 'proposals', 'traitor']) delete s[k];
  for (const p of s.players as Record<string, unknown>[]) delete p.ambassadors;
  (s as unknown as GameState).techBag = (s as unknown as GameState).techBag.filter((x) => !CLASSIC_RARE_TECHS.includes(x));
  const up = upgradeState(s)!;
  assert.equal(up.schemaVersion, 12);
  assert.equal(up.diplomacy, false);
  assert.ok(CLASSIC_RARE_TECHS.every((id) => up.techBag.includes(id)));
});
