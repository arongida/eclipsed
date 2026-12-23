import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runCombatPhase } from './battle.js';
import { reputationRoom, shipStats } from './combat.js';
import { structureCost } from './discovery.js';
import { production, upkeep } from './economy.js';
import { activationsFor, applyMove, awardGuardedDiscoveries, buildCost, canAct, canExploreMore, createGame, scoreBreakdown, tradeRate, upgradeState } from './game.js';
import { explorableZones, hostileShipsAt, influenceTargets, reachableSectors } from './map.js';
import { SPECIES, SPECIES_IDS, type LobbySpeciesId } from './species.js';
import { SHIP_TYPES, blueprintProblem } from './ships.js';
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
function game(a: LobbySpeciesId = 'terran', b: LobbySpeciesId = 'terran', seed = 42): GameState {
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
  assert.match(refused(s, 'b', { type: 'chooseSpecies', species: 'zorg' as LobbySpeciesId }), /Unknown/);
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

test('starting positions', () => {
  const expected: Record<LobbySpeciesId, { storage: [number, number, number]; income: [number, number, number]; trade: number; upkeep: number; move: number }> = {
    // money, science, materials
    terran: { storage: [3, 3, 4], income: [3, 3, 3], trade: 2, upkeep: 0, move: 3 },
    vael: { storage: [26, 2, 4], income: [3, 3, 2], trade: 3, upkeep: 1, move: 2 },
    hydrel: { storage: [2, 6, 2], income: [3, 3, 2], trade: 3, upkeep: 0, move: 2 },
    sylvan: { storage: [2, 3, 4], income: [2, 3, 3], trade: 3, upkeep: 0, move: 2 },
    draco: { storage: [2, 4, 3], income: [3, 3, 2], trade: 3, upkeep: 0, move: 2 },
    mechanon: { storage: [3, 3, 4], income: [3, 3, 2], trade: 3, upkeep: 0, move: 2 },
    kharr: { storage: [3, 3, 4], income: [2, 3, 3], trade: 4, upkeep: 0, move: 2 },
  };
  for (const id of SPECIES_IDS) {
    const s = game(id);
    const a = player(s, 'a');
    const e = expected[id];
    assert.deepEqual([a.storage.money, a.storage.science, a.storage.materials], e.storage, id);
    assert.deepEqual([production(a, 'money'), production(a, 'science'), production(a, 'materials')], e.income, id);
    assert.equal(tradeRate(a), e.trade, id);
    assert.equal(upkeep(a), e.upkeep, id);
    assert.equal(activationsFor(a, 'move'), e.move, id);
    const fleet = s.ships.filter((x) => x.owner === 'a').map((x) => x.type);
    assert.deepEqual(fleet, [id === 'kharr' ? 'cruiser' : 'interceptor'], id);
    for (const t of SHIP_TYPES) assert.equal(blueprintProblem(t, a.blueprints[t], a.techs, [], a), null, `${id} ${t}`);
    // Homes face the center.
    assert.ok(reachableSectors({ ...s, sectors: [...s.sectors, { ...home(s, 'a'), q: 1, r: 0, wormholes: [true, true, true, true, true, true] }] }, home(s, 'a'), 'a', 1).some((x) => x.q === 1 && x.r === 0), id);
  }
});

test('Vael: 11 discs, 2 reputation tiles, and more energy in every ship', () => {
  const s = game('vael');
  const a = player(s, 'a');
  assert.equal(a.discsOnTrack, 10, '11 discs, one on the home sector');
  assert.equal(a.reputation.length, 2);
  assert.deepEqual([...a.techs].sort(), ['deflector', 'plasma', 'warp-drive']);
  const bp = ['plasma', 'fission', 'warp-drive', null];
  assert.match(blueprintProblem('interceptor', bp, a.techs)!, /energy/);
  assert.equal(blueprintProblem('interceptor', bp, a.techs, [], a), null);
});

test('Hydrel: two techs in one Research action, the first discounting the second', () => {
  let s = game('hydrel');
  const a = player(s, 'a');
  assert.deepEqual(a.techs, ['advanced-labs']);
  assert.ok(home(s, 'a').planets.some((p) => p.advanced && p.cube === 'science'), 'an advanced planet is settled');
  a.storage.science = 40;
  s.techMarket.push('plasma', 'aegis');
  s = must(s, 'a', { type: 'research', tech: 'plasma', also: 'aegis' });
  assert.ok(player(s, 'a').techs.includes('plasma') && player(s, 'a').techs.includes('aegis'));
  assert.equal(player(s, 'a').storage.science, 40 - 6 - 7);
  assert.equal(player(s, 'a').discsOnActions, 1, 'one action');
  // Terrans can't.
  const t = game('terran');
  player(t, 'a').storage.science = 40;
  t.techMarket.push('plasma', 'aegis');
  assert.match(refused(t, 'a', { type: 'research', tech: 'plasma', also: 'aegis' }), /one tech/);
});

test('Sylvan: explores two sectors per action, or stops after one', () => {
  let s = game('sylvan');
  assert.equal(player(s, 'a').colonyShips, 4);
  const place = () => {
    const z = explorableZones(s, 'a')[0]!;
    s = must(s, 'a', { type: 'explore', q: z.q, r: z.r });
    s = must(s, 'a', { type: 'placeSector', rotation: s.pending!.rotations[0]!, takeControl: false });
  };
  place();
  assert.equal(s.activeSeat, 0, 'still exploring');
  assert.equal(canAct(s, 'a'), false);
  assert.ok(canExploreMore(s, 'a'));
  assert.match(refused(s, 'a', { type: 'pass' }), /explor/i);
  const stop = must(s, 'a', { type: 'endExplore' });
  assert.equal(stop.activeSeat, 1);
  assert.equal(stop.exploring, null);
  place();
  assert.equal(s.activeSeat, 1, 'two and done');
  assert.equal(player(s, 'a').discsOnActions, 1, 'one disc for both');
  assert.match(refused(s, 'a', { type: 'endExplore' }), /turn/);
});

test('Sylvan: a VP per sector, and population that falls without a roll', () => {
  const s = game('sylvan');
  assert.equal(scoreBreakdown(s)['a']!.species, 1);
  assert.equal(scoreBreakdown(s)['b']!.species, 0);
  const h = home(s, 'a');
  s.ships = [{ id: 'x', owner: 'b', type: 'interceptor', q: h.q, r: h.r }];
  runCombatPhase(s);
  assert.ok(h.planets.every((p) => !p.cube));
});

test('Mechanon: 3 parts per Upgrade, 3 builds, everything cheaper', () => {
  let s = game('mechanon');
  const a = player(s, 'a');
  assert.equal(activationsFor(a, 'build'), 3);
  assert.equal(activationsFor(a, 'upgrade'), 3);
  assert.equal(activationsFor({ ...a, passed: true }, 'build'), 1, 'reactions still get one');
  assert.deepEqual(SHIP_TYPES.map((t) => buildCost(a, t)), [2, 4, 7, 2]);
  assert.deepEqual([structureCost(a, 'orbital'), structureCost(a, 'monolith')], [3, 8]);
  a.storage.materials = 20;
  const h = home(s, 'a');
  s = must(s, 'a', { type: 'build', builds: [0, 1, 2].map(() => ({ ship: 'interceptor' as const, q: h.q, r: h.r })) });
  assert.equal(s.ships.filter((x) => x.owner === 'a').length, 4);
  assert.equal(player(s, 'a').storage.materials, 14);
});

test('Kharr: quick ships, and room for 5 reputation tiles', () => {
  const s = game('kharr');
  const a = player(s, 'a');
  assert.equal(shipStats(s, s.ships.find((x) => x.owner === 'a')!).initiative, 3);
  assert.equal(shipStats(s, s.ships.find((x) => x.owner === 'a')!).shield, 1);
  assert.equal(reputationRoom(a), 5);
  assert.equal(reputationRoom({ ...a, ambassadors: [{ from: 'b', cube: 'money' }] }), 4);
  // Terrans have a space of its own for the first ambassador.
  const t = player(s, 'b');
  assert.equal(reputationRoom({ ...t, ambassadors: [{ from: 'a', cube: 'money' }] }), 4);
  assert.equal(reputationRoom({ ...t, ambassadors: [{ from: 'a', cube: 'money' }, { from: 'c', cube: 'money' }] }), 3);
});

test('Draco: turns over two sectors and picks one', () => {
  let s = game('draco');
  const z = explorableZones(s, 'a')[0]!;
  const ring = Math.max(Math.abs(z.q), Math.abs(z.r), Math.abs(z.q + z.r)) as 1 | 2 | 3;
  const [first, second] = s.stacks[ring];
  s = must(s, 'a', { type: 'explore', q: z.q, r: z.r });
  assert.equal(s.pending!.tileId, first);
  assert.equal(s.pending!.other!.tileId, second);
  s = must(s, 'a', { type: 'swapSector' });
  assert.equal(s.pending!.tileId, second);
  const placed = must(s, 'a', { type: 'placeSector', rotation: s.pending!.rotations[0]!, takeControl: false });
  assert.deepEqual(placed.discards[ring], [first], 'the other one is discarded');
  assert.equal(placed.sectors.at(-1)!.tileId, second);
  assert.equal(must(s, 'a', { type: 'discardSector' }).discards[ring].length, 2);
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
  // Everyone passes: no battle, but the Ancients keep their discovery.
  s = must(s, 'b', { type: 'pass', reactions: false });
  s = must(s, 'a', { type: 'pass', reactions: false });
  assert.equal(s.battles.length, 0);
  assert.ok(s.ships.some((x) => x.id === 'x1'), 'the Ancient is still there');
  assert.equal(player(s, 'a').discoveries.length, 0);
  assert.equal(scoreBreakdown(s)['a']!.species, 1, 'a VP for the Ancient');
  // Somebody else beats the Ancient: now it can be found.
  s.ships = s.ships.filter((x) => x.id !== 'x1');
  awardGuardedDiscoveries(s);
  assert.equal(player(s, 'a').discoveries[0]?.id, 'cache-money');
});

test('games from step 6 load with everyone a Terran', () => {
  const s = game() as unknown as Record<string, unknown>;
  s.schemaVersion = 6;
  for (const p of s.players as Record<string, unknown>[]) delete p.species;
  const up = upgradeState(s)!;
  assert.equal(up.schemaVersion, 12);
  assert.equal(up.edition, 1);
  assert.ok(up.players.every((p) => p.species === 'classic-terran'));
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
