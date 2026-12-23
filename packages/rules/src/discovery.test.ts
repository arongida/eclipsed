import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DISCOVERIES, MONOLITH_VP, allDiscoveryTiles } from './discovery.js';
import { applyMove, awardGuardedDiscoveries, canAct, createGame, scoreBreakdown, upgradeState, viewFor } from './game.js';
import { explorableZones, sectorAt } from './map.js';
import { production } from './economy.js';
import { TILES } from './tiles.js';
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
function game(seed = 42): GameState {
  let s = createGame('g1', seed);
  s = must(s, 'a', { type: 'join', name: 'Áron' });
  s = must(s, 'b', { type: 'join', name: 'Bence' });
  return must(s, 'a', { type: 'start' });
}
const player = (s: GameState, id: string) => s.players.find((p) => p.id === id)!;
const home = (s: GameState, id: string) => s.sectors.find((x) => x.kind === 'home' && x.owner === id)!;
function addSector(s: GameState, q: number, r: number, owner: string | null = null): Sector {
  const sec: Sector = { q, r, kind: 'sector', tileId: '205', rotation: 0, vp: 2, wormholes: [true, true, true, true, true, true], planets: [], owner, guarded: false, discovery: false, structures: [] };
  s.sectors.push(sec);
  return sec;
}
/** Hand player `id` a found tile of kind `tileId` from sector `at`. */
function give(s: GameState, id: string, tileId: string, at: { q: number; r: number }) {
  player(s, id).discoveries.push({ id: tileId, status: 'new', q: at.q, r: at.r });
  return player(s, id).discoveries.length - 1;
}

test('every guarded tile and some others hold a discovery; the bag is secret', () => {
  for (const t of Object.values(TILES)) if (t.guards.length > 0) assert.ok(t.discovery, t.id);
  assert.ok(Object.values(TILES).filter((t) => t.discovery && t.guards.length === 0).length >= 6);
  const s = game();
  assert.equal(s.discoveryBag.length, allDiscoveryTiles().length - 5, 'the Galactic Center and four Guardians sit on one');
  assert.ok(sectorAt(s, { q: 0, r: 0 })!.discovery);
  const v = viewFor(s, 'a') as unknown as Record<string, unknown>;
  assert.equal(v.discoveryBag, undefined);
  assert.equal(v.discoveryTiles, undefined);
});

test('exploring an unguarded discovery sector hands its tile to the explorer', () => {
  // Rig ring stacks so the next tile is an unguarded one with a discovery.
  const id = Object.values(TILES).find((t) => t.discovery && t.guards.length === 0 && t.ring === 2)!.id;
  let s = game();
  s.stacks[2] = [id, ...s.stacks[2].filter((x) => x !== id)];
  const zone = explorableZones(s, 'a').find((z) => Math.max(Math.abs(z.q), Math.abs(z.r), Math.abs(z.q + z.r)) === 2)!;
  assert.ok(zone, 'a ring II zone to explore');
  const top = s.discoveryBag[0]!;
  s = must(s, 'a', { type: 'explore', q: zone.q, r: zone.r });
  s = must(s, 'a', { type: 'placeSector', rotation: s.pending!.rotations[0]!, takeControl: true });
  assert.deepEqual(player(s, 'a').discoveries, [{ id: top, status: 'new', q: zone.q, r: zone.r }]);
  assert.equal(sectorAt(s, zone)!.discovery, false);
  // Bence can't tell what it is.
  assert.equal(viewFor(s, 'b').players.find((p) => p.id === 'a')!.discoveries[0]!.id, '?');
  // Unresolved tiles already count as 2 VP.
  assert.equal(scoreBreakdown(s)['a']!.discoveries, 2);
});

test('a guarded discovery waits under the guards, then goes to whoever beats them', () => {
  const s = game();
  const h = home(s, 'a');
  const sec = addSector(s, h.q - 1, h.r, 'a');
  sec.discovery = true;
  s.discoveryTiles[`${sec.q},${sec.r}`] = 'cache-credits';
  s.ships.push({ id: 'x1', owner: 'ancient', type: null, q: sec.q, r: sec.r });
  awardGuardedDiscoveries(s);
  assert.equal(player(s, 'a').discoveries.length, 0, 'still guarded');
  s.ships = s.ships.filter((x) => x.id !== 'x1');
  awardGuardedDiscoveries(s);
  assert.equal(player(s, 'a').discoveries[0]!.id, 'cache-credits');
  assert.equal(s.discoveryTiles[`${sec.q},${sec.r}`], undefined);
});

test('a found tile is used for its reward or kept for 2 VP, any time', () => {
  let s = game();
  const h = home(s, 'a');
  const i = give(s, 'a', 'cache-credits', h);
  const j = give(s, 'a', 'cache-science', h);
  const money = player(s, 'a').storage.money;
  // Not Áron's turn? Still fine.
  s = must(s, 'a', { type: 'resolveDiscovery', index: i, keep: false });
  assert.equal(player(s, 'a').storage.money, money + 8);
  s = must(s, 'a', { type: 'resolveDiscovery', index: j, keep: true });
  assert.equal(scoreBreakdown(s)['a']!.discoveries, 2);
  assert.match(refused(s, 'a', { type: 'resolveDiscovery', index: j, keep: false }), /No such discovery/);
  // Used tiles are shown to everyone.
  assert.equal(viewFor(s, 'b').players.find((p) => p.id === 'a')!.discoveries[0]!.id, 'cache-credits');
});

test('Ancient Library gives the cheapest tech on the market for free', () => {
  let s = game();
  const i = give(s, 'a', 'ancient-tech', home(s, 'a'));
  const science = player(s, 'a').storage.science;
  const market = s.techMarket.length;
  s = must(s, 'a', { type: 'resolveDiscovery', index: i, keep: false });
  assert.equal(player(s, 'a').techs.length, 2);
  assert.equal(player(s, 'a').storage.science, science);
  assert.equal(s.techMarket.length, market - 1);
});

test('Derelict Cruiser appears where found, or at home', () => {
  let s = game();
  const far = addSector(s, 0, -3, null);
  const i = give(s, 'a', 'derelict', far);
  s = must(s, 'a', { type: 'resolveDiscovery', index: i, keep: false });
  const cruiser = s.ships.find((x) => x.owner === 'a' && x.type === 'cruiser')!;
  assert.deepEqual({ q: cruiser.q, r: cruiser.r }, { q: home(s, 'a').q, r: home(s, 'a').r });
});

test('ancient parts fit one design per copy, without research', () => {
  let s = game();
  assert.match(
    refused(s, 'a', { type: 'upgrade', changes: [{ ship: 'interceptor', slot: 3, part: 'foresight' }] }),
    /discovery/,
  );
  const i = give(s, 'a', 'foresight', home(s, 'a'));
  s = must(s, 'a', { type: 'resolveDiscovery', index: i, keep: false });
  assert.deepEqual(player(s, 'a').ancientParts, ['foresight']);
  assert.match(
    refused(s, 'a', { type: 'upgrade', changes: [{ ship: 'interceptor', slot: 3, part: 'foresight' }, { ship: 'cruiser', slot: 5, part: 'foresight' }] }),
    /one design/,
  );
  s = must(s, 'a', { type: 'upgrade', changes: [{ ship: 'interceptor', slot: 3, part: 'foresight' }] });
  assert.equal(player(s, 'a').blueprints.interceptor[3], 'foresight');
});

test('structures: found or built, Orbitals add a money/science square, Monoliths score', () => {
  let s = game();
  const h = home(s, 'a');
  // Monolith found where you don't control: refused; at home: placed.
  const other = addSector(s, 0, -3, null);
  const bad = give(s, 'a', 'monolith', other);
  assert.match(refused(s, 'a', { type: 'resolveDiscovery', index: bad, keep: false }), /control/);
  const good = give(s, 'a', 'monolith', h);
  s = must(s, 'a', { type: 'resolveDiscovery', index: good, keep: false });
  assert.deepEqual(sectorAt(s, h)!.structures, ['monolith']);
  assert.equal(scoreBreakdown(s)['a']!.monoliths, MONOLITH_VP);

  // Building an Orbital needs the tech and materials.
  assert.match(refused(s, 'a', { type: 'build', builds: [{ ship: 'orbital', q: h.q, r: h.r }] }), /tech/);
  player(s, 'a').techs.push('orbital-tech');
  player(s, 'a').storage.materials = 10;
  assert.ok(canAct(s, 'a'));
  s = must(s, 'a', { type: 'build', builds: [{ ship: 'orbital', q: h.q, r: h.r }] });
  const sec = sectorAt(s, h)!;
  assert.ok(sec.structures.includes('orbital'));
  assert.equal(player(s, 'a').storage.materials, 6);
  const idx = sec.planets.findIndex((p) => p.type === 'orbital');
  assert.match(refused(s, 'a', { type: 'colonize', q: h.q, r: h.r, planet: idx, cube: 'materials' }), /money or science/);
  const before = production(player(s, 'a'), 'science');
  s = must(s, 'a', { type: 'colonize', q: h.q, r: h.r, planet: idx, cube: 'science' });
  assert.ok(production(player(s, 'a'), 'science') > before);
});

test('every discovery is described', () => {
  for (const d of Object.values(DISCOVERIES)) assert.ok(d.text && d.name && (d.copies > 0 || d.classic), d.id);
});

test('games from step 5 load with discoveries set up', () => {
  const s = game() as unknown as Record<string, unknown>;
  s.schemaVersion = 5;
  delete s.discoveryTiles;
  delete s.discoveryBag;
  for (const p of s.players as Record<string, unknown>[]) { delete p.discoveries; delete p.ancientParts; }
  for (const x of s.sectors as Record<string, unknown>[]) { delete x.discovery; delete x.structures; }
  const up = upgradeState(s)!;
  assert.equal(up.schemaVersion, 12);
  assert.equal(up.discoveryBag.length, allDiscoveryTiles(1).length);
  assert.ok(up.sectors.every((x) => x.structures.length === 0 && !x.discovery));
});
