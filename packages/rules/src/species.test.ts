import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runCombatPhase } from './combat.js';
import { upkeep } from './economy.js';
import { activationsFor, applyMove, buildCost, createGame, tradeRate, upgradeState } from './game.js';
import { hostileShipsAt, influenceTargets } from './map.js';
import { SPECIES, SPECIES_IDS, type SpeciesId } from './species.js';
import { TECHS } from './tech.js';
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
function game(a: SpeciesId = 'terran', b: SpeciesId = 'terran', seed = 42): GameState {
  let s = createGame('g1', seed);
  s = must(s, 'a', { type: 'join', name: 'Áron' });
  s = must(s, 'b', { type: 'join', name: 'Bence' });
  s = must(s, 'a', { type: 'chooseSpecies', species: a });
  s = must(s, 'b', { type: 'chooseSpecies', species: b });
  return must(s, 'a', { type: 'start' });
}
const player = (s: GameState, id: string) => s.players.find((p) => p.id === id)!;
const home = (s: GameState, id: string) => s.sectors.find((x) => x.kind === 'home' && x.owner === id)!;
function addSector(s: GameState, q: number, r: number, owner: string | null = null): Sector {
  const sec: Sector = { q, r, kind: 'sector', tileId: '205', rotation: 0, vp: 2, wormholes: [true, true, true, true, true, true], planets: [{ type: 'money', advanced: true, cube: null }], owner, guarded: false, discovery: false, structures: [] };
  s.sectors.push(sec);
  return sec;
}

test('species are picked in the lobby, once each except Terrans', () => {
  let s = createGame('g1', 1);
  s = must(s, 'a', { type: 'join', name: 'Áron' });
  s = must(s, 'b', { type: 'join', name: 'Bence' });
  s = must(s, 'a', { type: 'chooseSpecies', species: 'vael' });
  assert.match(refused(s, 'b', { type: 'chooseSpecies', species: 'vael' }), /taken/);
  assert.match(refused(s, 'b', { type: 'chooseSpecies', species: 'zorg' as SpeciesId }), /Unknown/);
  s = must(s, 'a', { type: 'chooseSpecies', species: 'terran' });
  s = must(s, 'b', { type: 'chooseSpecies', species: 'terran' });
  s = must(s, 'a', { type: 'start' });
  assert.match(refused(s, 'a', { type: 'chooseSpecies', species: 'kharr' }), /lobby/);
});

test('every species has a name, traits and sensible numbers', () => {
  for (const id of SPECIES_IDS) {
    const sp = SPECIES[id];
    assert.ok(sp.name && sp.tagline && sp.traits.length > 0, id);
    assert.ok(sp.discs >= 8 && sp.colonyShips >= 1 && sp.tradeRate >= 2, id);
    for (const t of sp.startTechs) assert.ok(TECHS[t], `${id}: ${t}`);
  }
});

test('Vael: rich, trade 2:1, fewer discs (upkeep counts only their own)', () => {
  const s = game('vael');
  const a = player(s, 'a');
  assert.equal(a.storage.money, 14);
  assert.equal(a.discsOnTrack, 10, '11 discs, one on the home sector');
  assert.equal(upkeep(a), upkeep(player(s, 'b')), 'one disc out costs the same for everyone');
  assert.equal(tradeRate(a), 2);
  const t = must(s, 'a', { type: 'trade', from: 'money', to: 'science', amount: 2 });
  assert.equal(player(t, 'a').storage.money, 10);
});

test('Hydrel: two techs in one Research action, the first discounting the second', () => {
  let s = game('hydrel');
  const a = player(s, 'a');
  assert.deepEqual(a.techs, ['advanced-labs']);
  a.storage.science = 40;
  const [x, y] = s.techMarket.filter((id, i, all) => all.indexOf(id) === i && id !== 'advanced-labs');
  s = must(s, 'a', { type: 'research', tech: x!, also: y! });
  assert.ok(player(s, 'a').techs.includes(x!) && player(s, 'a').techs.includes(y!));
  assert.equal(player(s, 'a').discsOnActions, 1, 'one action');
  // Terrans can't.
  const t = game('terran');
  player(t, 'a').storage.science = 40;
  assert.match(refused(t, 'a', { type: 'research', tech: x!, also: y! }), /one tech/);
});

test('Sylvan: 4 colony ships and advanced planets without the tech, trade 4:1', () => {
  let s = game('sylvan');
  assert.equal(player(s, 'a').colonyShips, 4);
  const sec = addSector(s, home(s, 'a').q - 1, home(s, 'a').r, 'a');
  s = must(s, 'a', { type: 'colonize', q: sec.q, r: sec.r, planet: 0, cube: 'money' });
  assert.equal(player(s, 'a').colonyShips, 3);
  assert.equal(tradeRate(player(s, 'a')), 4);
  const t = game('terran');
  const tsec = addSector(t, home(t, 'a').q - 1, home(t, 'a').r, 'a');
  assert.match(refused(t, 'a', { type: 'colonize', q: tsec.q, r: tsec.r, planet: 0, cube: 'money' }), /Advanced/);
});

test('Mechanon: 3 parts per Upgrade, 3 builds, cheaper ships', () => {
  let s = game('mechanon');
  const a = player(s, 'a');
  assert.equal(activationsFor(a, 'build'), 3);
  assert.equal(activationsFor({ ...a, passed: true }, 'build'), 1, 'reactions still get one');
  assert.equal(buildCost(a, 'interceptor'), 2);
  a.storage.materials = 20;
  const h = home(s, 'a');
  s = must(s, 'a', { type: 'build', builds: [0, 1, 2].map(() => ({ ship: 'interceptor' as const, q: h.q, r: h.r })) });
  assert.equal(s.ships.filter((x) => x.owner === 'a').length, 3);
});

test('Kharr: a Cruiser and Deflector from the start, and extra reputation', () => {
  const s = game('kharr');
  assert.ok(s.ships.some((x) => x.owner === 'a' && x.type === 'cruiser'));
  assert.deepEqual(player(s, 'a').techs, ['deflector']);
  assert.equal(player(s, 'a').storage.science, 0);
  // A fight they can't lose: draws 1 (fought) + 1 (bonus) + kills.
  const target = addSector(s, home(s, 'a').q - 1, home(s, 'a').r);
  s.ships.push({ id: 'x1', owner: 'ancient', type: null, q: target.q, r: target.r });
  for (let i = 0; i < 4; i++) s.ships.push({ id: `k${i}`, owner: 'a', type: 'dreadnought', q: target.q, r: target.r });
  runCombatPhase(s);
  assert.equal(s.battles[0]!.reputationDraws['a'], 1 + 1 + 1);
});

test('Draco: Ancients are allies, not enemies', () => {
  let s = game('draco');
  const h = home(s, 'a');
  const sec = addSector(s, h.q - 1, h.r);
  sec.discovery = true;
  s.discoveryTiles[`${sec.q},${sec.r}`] = 'cache-money';
  s.ships.push({ id: 'x1', owner: 'ancient', type: null, q: sec.q, r: sec.r });
  s.ships.push({ id: 'd1', owner: 'a', type: 'interceptor', q: sec.q, r: sec.r });
  assert.equal(hostileShipsAt(s, sec, 'a').length, 0);
  assert.equal(hostileShipsAt(s, sec, 'b').length, 2);
  assert.ok(influenceTargets(s, 'a').some((x) => x.q === sec.q && x.r === sec.r), 'can influence there');
  s = must(s, 'a', { type: 'influence', steps: [{ from: 'track', to: { q: sec.q, r: sec.r } }] });
  // Everyone passes: no battle, and the discovery is theirs.
  s = must(s, 'b', { type: 'pass', reactions: false });
  s = must(s, 'a', { type: 'pass', reactions: false });
  assert.equal(s.battles.length, 0);
  assert.ok(s.ships.some((x) => x.id === 'x1'), 'the Ancient is still there');
  assert.equal(player(s, 'a').discoveries[0]?.id, 'cache-money');
  // Only 3 reputation slots.
  assert.equal(SPECIES.draco.reputationSlots, 3);
});

test('games from step 6 load with everyone a Terran', () => {
  const s = game() as unknown as Record<string, unknown>;
  s.schemaVersion = 6;
  for (const p of s.players as Record<string, unknown>[]) delete p.species;
  const up = upgradeState(s)!;
  assert.equal(up.schemaVersion, 10);
  assert.ok(up.players.every((p) => p.species === 'terran'));
});

test('Draco ships move past and leave Ancients freely', () => {
  let s = game('draco');
  const h = home(s, 'a');
  const sec = addSector(s, h.q - 1, h.r);
  s.ships.push({ id: 'x1', owner: 'ancient', type: null, q: sec.q, r: sec.r });
  s.ships.push({ id: 'x2', owner: 'ancient', type: null, q: sec.q, r: sec.r });
  s.ships.push({ id: 'd1', owner: 'a', type: 'interceptor', q: sec.q, r: sec.r });
  // Not pinned by the two Ancients: it can go home.
  s = must(s, 'a', { type: 'move', moves: [{ shipId: 'd1', path: [{ q: h.q, r: h.r }] }] });
  assert.deepEqual({ q: s.ships.find((x) => x.id === 'd1')!.q }, { q: h.q });
});
