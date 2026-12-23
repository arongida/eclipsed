import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runCombatPhase } from './battle.js';
import { totalDiscs, upkeep } from './economy.js';
import { applyMove, createGame } from './game.js';
import { unpinnedCount } from './map.js';
import { blueprintProblem } from './ships.js';
import { RARE_TECHS, allTechTiles, drawTechs, techCost, techVp } from './tech.js';
import type { GameState, Move, Sector } from './types.js';

function must(state: GameState, playerId: string, move: Move): GameState {
  const r = applyMove(state, playerId, move);
  if (!r.ok) throw new Error(`${move.type} by ${playerId} failed: ${r.error}`);
  return r.state;
}
function game(seed = 42): GameState {
  let s = createGame('g1', seed);
  s = must(s, 'a', { type: 'join', name: 'Áron' });
  s = must(s, 'b', { type: 'join', name: 'Bence' });
  return must(s, 'a', { type: 'start' });
}
const player = (s: GameState, id: string) => s.players.find((p) => p.id === id)!;
const home = (s: GameState, id: string) => s.sectors.find((x) => x.kind === 'home' && x.owner === id)!;
function addSector(s: GameState, q: number, r: number, owner: string | null = null): Sector {
  const sec: Sector = { q, r, kind: 'sector', tileId: '205', rotation: 0, vp: 2, wormholes: [true, true, true, true, true, true], planets: [{ type: 'money', advanced: true, cube: null }, { type: 'science', advanced: false, cube: null }], owner, guarded: false, discovery: false, structures: [] };
  s.sectors.push(sec);
  return sec;
}
/** Put a tech on the market and give Áron the science for it. */
function offer(s: GameState, id: string) {
  s.techMarket.push(id);
  player(s, 'a').storage.science = 30;
}

test('rare techs: one copy each, on a track of your choice, with its discount', () => {
  assert.equal(RARE_TECHS.length, 14);
  for (const id of RARE_TECHS) assert.equal(allTechTiles().filter((x) => x === id).length, 1, id);
  const owner = { techs: ['plasma', 'aegis', 'fusion'] };
  assert.equal(techCost('metasynthesis', owner), 17 - 2, 'cheapest on the longest track');
  assert.equal(techCost('metasynthesis', owner, 'grid'), 17 - 1);
  assert.equal(techCost('metasynthesis', owner, 'nano'), 17);
  let s = game();
  player(s, 'a').techs = ['plasma', 'aegis', 'neural'];
  offer(s, 'sentient-hull');
  s = must(s, 'a', { type: 'research', tech: 'sentient-hull' });
  assert.equal(player(s, 'a').rareTracks!['sentient-hull'], 'military', 'the longest track unless told otherwise');
  assert.equal(techVp(player(s, 'a')), 1, 'it counts for VP there');
  s = must(s, 'b', { type: 'pass', reactions: false });
  offer(s, 'flex-hull');
  s = must(s, 'a', { type: 'research', tech: 'flex-hull', tracks: { 'flex-hull': 'nano' } });
  assert.equal(player(s, 'a').rareTracks!['flex-hull'], 'nano');
});

test('a track holds 7 techs', () => {
  const s = game();
  const a = player(s, 'a');
  a.techs = ['neutron-bombs', 'starbase-tech', 'plasma', 'aegis', 'advanced-mining', 'stellar', 'neural'];
  assert.equal(techVp(a), 5);
  offer(s, 'plasma-torpedo');
  assert.equal(applyMove(s, 'a', { type: 'research', tech: 'plasma-torpedo' }).ok, false);
  offer(s, 'flex-hull');
  assert.equal(applyMove(s, 'a', { type: 'research', tech: 'flex-hull', tracks: { 'flex-hull': 'military' } }).ok, false);
  assert.ok(applyMove(s, 'a', { type: 'research', tech: 'flex-hull' }).ok, 'other tracks have room');
});

test('rare techs come up on top of the usual number of tiles', () => {
  const bag = ['metasynthesis', ...Array<string>(20).fill('plasma')];
  assert.equal(drawTechs(bag, 2, 'start', 2).drawn.length, 13);
  assert.equal(drawTechs(bag, 4, 'round', 2).drawn.length, 8);
});

test('Quantum Grid: two more discs', () => {
  let s = game();
  offer(s, 'quantum-grid');
  const before = player(s, 'a');
  const discs = before.discsOnTrack;
  const cost = upkeep(before);
  s = must(s, 'a', { type: 'research', tech: 'quantum-grid' });
  const a = player(s, 'a');
  assert.equal(totalDiscs(a), 15);
  assert.equal(a.discsOnTrack, discs + 2 - 1, '+2, minus the one spent on the action');
  assert.ok(upkeep(a) <= cost, 'one disc spent, two gained: upkeep never rises');
});

test('Xeno Archive draws a discovery at once', () => {
  let s = game();
  offer(s, 'xeno-archive');
  const top = s.discoveryBag[0];
  s = must(s, 'a', { type: 'research', tech: 'xeno-archive' });
  assert.equal(player(s, 'a').discoveries[0]?.id, top);
});

test('Metasynthesis settles advanced planets of any kind', () => {
  let s = game();
  const sec = addSector(s, home(s, 'a').q - 1, home(s, 'a').r, 'a');
  assert.equal(applyMove(s, 'a', { type: 'colonize', q: sec.q, r: sec.r, planet: 0, cube: 'money' }).ok, false);
  player(s, 'a').techs.push('metasynthesis');
  s = must(s, 'a', { type: 'colonize', q: sec.q, r: sec.r, planet: 0, cube: 'money' });
  assert.equal(s.sectors.find((x) => x === sec || (x.q === sec.q && x.r === sec.r))!.planets[0]!.cube, 'money');
});

test('Phase Cloak: it takes two enemy ships to pin each of yours', () => {
  const s = game();
  const sec = addSector(s, 0, -3);
  s.ships.push({ id: 'a1', owner: 'a', type: 'interceptor', q: sec.q, r: sec.r });
  s.ships.push({ id: 'b1', owner: 'b', type: 'interceptor', q: sec.q, r: sec.r });
  assert.equal(unpinnedCount(s, sec, 'a'), 0);
  player(s, 'a').techs.push('phase-cloak');
  assert.equal(unpinnedCount(s, sec, 'a'), 1, 'one is not enough');
  s.ships.push({ id: 'b2', owner: 'b', type: 'interceptor', q: sec.q, r: sec.r });
  assert.equal(unpinnedCount(s, sec, 'a'), 0, 'two pin it');
  s.ships.push({ id: 'a2', owner: 'a', type: 'interceptor', q: sec.q, r: sec.r });
  s.ships.push({ id: 'b3', owner: 'b', type: 'interceptor', q: sec.q, r: sec.r });
  assert.equal(unpinnedCount(s, sec, 'a'), 1, 'three still pin only one of two');
  assert.equal(unpinnedCount(s, sec, 'b'), 1, 'the cloak only helps its owner');
});

test('Neutron Bombs wipe out all population, no rolls', () => {
  const s = game(3);
  const sec = addSector(s, 0, -3, 'b');
  sec.planets[1]!.cube = 'science';
  sec.planets[0]!.cube = 'money';
  player(s, 'a').techs.push('neutron-bombs');
  s.ships.push({ id: 'a1', owner: 'a', type: 'interceptor', q: sec.q, r: sec.r });
  runCombatPhase(s);
  assert.ok(sec.planets.every((p) => !p.cube));
  assert.equal(sec.owner, 'a', 'emptied, then taken by the lone attacker');
});

test('Sentient Hull is a researchable part', () => {
  const bp = ['sentient-hull', 'fission', 'ion-drive', null];
  assert.match(blueprintProblem('interceptor', bp, [])!, /research/);
  assert.equal(blueprintProblem('interceptor', bp, ['sentient-hull']), null);
});
