/** Species abilities and techs where they matter: in play, against each other, and in the price list. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runCombatPhase } from './battle.js';
import { incomePreview, production, upkeep } from './economy.js';
import { activationsFor, applyMove, buildCost, createGame, scoreBreakdown } from './game.js';
import { friendly, influenceTargets, reachableSectors, unpinnedCount } from './map.js';
import { SPECIES_IDS, type LobbySpeciesId } from './species.js';
import { TECHS, TECH_DISCOUNT, TECH_TRACK_VP, allTechTiles, techCost, techVp } from './tech.js';
import type { ShipType } from './ships.js';
import type { GameState, Move, Resource, Sector } from './types.js';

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
function game(a: LobbySpeciesId, b: LobbySpeciesId = 'terran', seed = 9): GameState {
  let s = createGame('g', seed);
  s = must(s, 'a', { type: 'join', name: 'A' });
  s = must(s, 'b', { type: 'join', name: 'B' });
  s = must(s, 'a', { type: 'chooseSpecies', species: a });
  if (b !== 'terran') s = must(s, 'b', { type: 'chooseSpecies', species: b });
  return must(s, 'a', { type: 'start' });
}
const player = (s: GameState, id: string) => s.players.find((p) => p.id === id)!;
const home = (s: GameState, id: string) => s.sectors.find((x) => x.kind === 'home' && x.owner === id)!;
/** An open sector between a's home and the center. */
function beside(s: GameState, owner: string | null, planets: Sector['planets'] = []): Sector {
  const h = home(s, 'a');
  const sec: Sector = { q: h.q - 1, r: h.r, kind: 'sector', tileId: 'm1', rotation: 0, vp: 2, wormholes: [true, true, true, true, true, true], planets, owner, guarded: false, discovery: false, structures: [] };
  s.sectors.push(sec);
  return sec;
}
const cubes = (...types: Resource[]) => types.map((type) => ({ type, advanced: false, cube: type }));
let n = 0;
const ship = (s: GameState, owner: string, type: ShipType | null, at: { q: number; r: number }) => s.ships.push({ id: `s${700 + n++}`, owner, type, q: at.q, r: at.r });

// ---- Species -------------------------------------------------------------------------

test('activations: what one action does for each species', () => {
  const sheet: Record<LobbySpeciesId, number[]> = {
    // explore, influence, research, upgrade, build, move
    terran: [1, 2, 1, 2, 2, 3],
    vael: [1, 2, 1, 2, 2, 2],
    hydrel: [1, 2, 2, 2, 2, 2],
    sylvan: [2, 2, 1, 2, 2, 2],
    draco: [1, 2, 1, 2, 2, 2],
    mechanon: [1, 2, 1, 3, 3, 2],
    kharr: [1, 2, 1, 2, 2, 2],
  };
  for (const id of SPECIES_IDS) {
    const kinds = ['explore', 'influence', 'research', 'upgrade', 'build', 'move'] as const;
    assert.deepEqual(kinds.map((k) => activationsFor({ passed: false, species: id, techs: [] }, k)), sheet[id], id);
  }
});

test('the activation limit holds in play: Terrans move 3 ships, others 2', () => {
  for (const [id, can] of [['terran', 3], ['mechanon', 2]] as const) {
    const s = game(id);
    const to = beside(s, null);
    s.ships = s.ships.filter((x) => x.owner !== 'a');
    for (let i = 0; i < 4; i++) ship(s, 'a', 'interceptor', home(s, 'a'));
    const go = (count: number): Move => ({ type: 'move', moves: s.ships.filter((x) => x.owner === 'a').slice(0, count).map((x) => ({ shipId: x.id, path: [{ q: to.q, r: to.r }] })) });
    must(s, 'a', go(can));
    assert.ok(refused(s, 'a', go(can + 1)), id);
  }
});

test('trade rates in play', () => {
  for (const [id, rate] of [['terran', 2], ['vael', 3], ['kharr', 4]] as const) {
    let s = game(id);
    player(s, 'a').storage = { money: 0, science: rate, materials: rate - 1 };
    assert.ok(refused(s, 'a', { type: 'trade', from: 'materials', to: 'money', amount: 1 }), id);
    s = must(s, 'a', { type: 'trade', from: 'science', to: 'money', amount: 1 });
    assert.deepEqual(player(s, 'a').storage, { money: 1, science: 0, materials: rate - 1 }, id);
  }
});

test('Vael: fewer discs mean upkeep bites sooner', () => {
  const discsOut = (id: LobbySpeciesId, out: number) => {
    const p = player(game(id), 'a');
    return upkeep({ ...p, discsOnTrack: p.discsOnTrack - out });
  };
  assert.deepEqual([0, 1, 2, 3, 4].map((i) => discsOut('terran', i)), [0, 0, 1, 2, 3]);
  assert.deepEqual([0, 1, 2, 3, 4].map((i) => discsOut('vael', i)), [1, 2, 3, 5, 7]);
});

test('Mechanon pays less for everything it builds', () => {
  let s = game('mechanon');
  player(s, 'a').techs.push('orbital-tech', 'monolith-tech');
  player(s, 'a').storage.materials = 3 + 8 + 7;
  const h = home(s, 'a');
  s = must(s, 'a', { type: 'build', builds: (['orbital', 'monolith', 'dreadnought'] as const).map((x) => ({ ship: x, q: h.q, r: h.r })) });
  assert.equal(player(s, 'a').storage.materials, 0);
  assert.equal(buildCost(player(s, 'b'), 'dreadnought'), 8);
});

test('Sylvan: enemy ships need weapons to wipe out its people, and others are not fragile', () => {
  const left = (defender: LobbySpeciesId, armed: boolean) => {
    const s = game('kharr', defender);
    const sec = beside(s, 'b', cubes('money', 'science', 'materials', 'money', 'science'));
    player(s, 'a').techs = [];
    player(s, 'a').blueprints.interceptor = [armed ? 'laser' : null, 'fission', 'ion-drive', null];
    ship(s, 'a', 'interceptor', sec);
    runCombatPhase(s);
    return sec.planets.filter((p) => p.cube).length;
  };
  assert.equal(left('sylvan', true), 0);
  assert.equal(left('sylvan', false), 5);
  assert.ok(left('hydrel', true) >= 4, 'one laser, one cube at most');
});

test('Bomb Shelters stop Neutron Bombs, not what makes Sylvan fragile', () => {
  const s = game('kharr', 'sylvan');
  const sec = beside(s, 'b', cubes('money', 'science', 'materials'));
  player(s, 'b').techs.push('bomb-shelters');
  ship(s, 'a', 'interceptor', sec);
  runCombatPhase(s);
  assert.equal(sec.planets.filter((p) => p.cube).length, 0);
});

test('Draco: allied with Ancients only, not with Guardians or the Center', () => {
  const s = game('draco');
  assert.equal(friendly(s, 'a', 'ancient'), true);
  assert.equal(friendly(s, 'a', 'guardian'), false);
  assert.equal(friendly(s, 'a', 'gcds'), false);
  assert.equal(friendly(s, 'b', 'ancient'), false);
  const sec = beside(s, null);
  ship(s, 'ancient', null, sec);
  assert.ok(influenceTargets(s, 'a').some((x) => x.q === sec.q && x.r === sec.r), 'may live beside them');
  assert.equal(scoreBreakdown(s)['a']!.species, 1);
  assert.equal(scoreBreakdown(s)['b']!.species, 0);
});

test('Draco and a rival in an Ancient sector: the fleets fight, then the Ancient defends', () => {
  const s = game('draco');
  const sec = beside(s, null);
  ship(s, 'ancient', null, sec);
  ship(s, 'a', 'dreadnought', sec);
  ship(s, 'b', 'interceptor', sec);
  runCombatPhase(s);
  for (const b of s.battles) assert.ok(!(b.sides.some((x) => x.owner === 'a') && b.sides.some((x) => x.owner === 'ancient')), 'friends never fight');
  assert.ok(s.battles.length >= 1);
});

test('Kharr: its Neutron Bombs empty a sector in one go, and it earns 5 reputation tiles', () => {
  const s = game('kharr', 'hydrel');
  const sec = beside(s, 'b', cubes('money', 'science', 'materials'));
  player(s, 'b').discsOnTrack -= 1;
  ship(s, 'a', 'interceptor', sec);
  runCombatPhase(s);
  assert.equal(sec.owner, 'a');
  // Room for 5 where a Vael has 4.
  for (const [id, room] of [['kharr', 5], ['vael', 4], ['hydrel', 3]] as const) {
    const t = game(id);
    player(t, 'a').reputation = [];
    player(t, 'a').blueprints.dreadnought = ['disruptor', 'disruptor', 'hypergrid', 'neural', 'neural', 'shard-hull', 'hyperdrive', 'shard-hull'];
    for (let i = 0; i < 7; i++) {
      const field = beside(t, null);
      field.r += 3;
      field.q -= i;
      t.sectors = t.sectors.filter((x) => x === field || x.q !== field.q || x.r !== field.r);
      ship(t, 'a', 'dreadnought', field);
      ship(t, 'b', 'interceptor', field);
    }
    runCombatPhase(t);
    assert.equal(player(t, 'a').reputation.length, room, id);
  }
});

test('Hydrel: the advanced science planet at home pays from round 1', () => {
  const s = game('hydrel');
  const h = home(s, 'a');
  assert.ok(h.planets.some((p) => p.advanced && p.type === 'science' && p.cube === 'science'));
  assert.equal(production(player(s, 'a'), 'science'), 3);
  assert.equal(incomePreview(player(s, 'a')).science, 3);
});

// ---- Techs ----------------------------------------------------------------------------

/** full price, lowest price, copies: written out again, so a slip in the tables shows. */
const PRICES: Record<string, [number, number, number]> = {
  'neutron-bombs': [2, 2, 5], 'starbase-tech': [4, 3, 5], plasma: [6, 4, 5], aegis: [8, 5, 5], 'advanced-mining': [10, 6, 4], stellar: [12, 6, 3], neural: [14, 7, 3], 'plasma-torpedo': [16, 8, 3],
  deflector: [2, 2, 5], fusion: [4, 3, 5], composite: [6, 4, 5], quantum: [8, 5, 5], 'advanced-economy': [10, 6, 4], hyperdrive: [12, 6, 3], disruptor: [14, 7, 3], 'quantum-grid': [16, 8, 3],
  nanoforge: [2, 2, 5], 'warp-drive': [4, 3, 5], 'orbital-tech': [6, 4, 5], automation: [8, 5, 5], 'advanced-labs': [10, 6, 4], 'monolith-tech': [12, 6, 3], 'wormhole-generator': [14, 7, 3], 'relic-key': [16, 8, 3],
  'beam-splitter': [5, 5, 1], 'bomb-shelters': [5, 5, 1], 'flex-hull': [5, 5, 1], 'solar-shield': [7, 6, 1], 'phase-cloak': [7, 6, 1], 'jump-logistics': [7, 6, 1], 'sentient-hull': [7, 6, 1], graviton: [9, 7, 1], 'slip-drive': [9, 7, 1],
  'swarm-missile': [11, 8, 1], microfab: [11, 8, 1], 'xeno-archive': [13, 9, 1], 'vacuum-core': [15, 10, 1], metasynthesis: [17, 11, 1],
};

test('the price list', () => {
  assert.deepEqual(Object.keys(TECHS).sort(), Object.keys(PRICES).sort());
  const bag = allTechTiles();
  for (const [id, [cost, min, copies]] of Object.entries(PRICES)) {
    assert.deepEqual([TECHS[id]!.cost, TECHS[id]!.minCost, bag.filter((x) => x === id).length], [cost, min, copies], id);
    assert.equal(techCost(id, { techs: [] }), cost, id);
  }
});

test('every tech gets cheaper along its track, never below its lowest price', () => {
  assert.deepEqual([...TECH_DISCOUNT], [0, 1, 2, 3, 4, 6, 8]);
  assert.deepEqual([...TECH_TRACK_VP], [0, 0, 0, 0, 1, 2, 3, 5]);
  for (const cat of ['military', 'grid', 'nano'] as const) {
    const track = Object.values(TECHS).filter((t) => t.category === cat).map((t) => t.id);
    assert.equal(track.length, 8);
    for (const id of track) {
      const others = track.filter((x) => x !== id);
      for (let owned = 0; owned <= 6; owned++) {
        assert.equal(techCost(id, { techs: others.slice(0, owned) }), Math.max(PRICES[id]![1], PRICES[id]![0] - TECH_DISCOUNT[owned]!), `${id} with ${owned}`);
      }
    }
    assert.equal(techVp({ techs: track.slice(0, 7) }), 5);
  }
});

test('research pays the price shown, takes one tile, and leaves the other copies', () => {
  let s = game('terran');
  player(s, 'a').techs = [];
  s.techMarket = ['plasma', 'plasma'];
  player(s, 'a').storage.science = 6;
  s = must(s, 'a', { type: 'research', tech: 'plasma' });
  assert.equal(player(s, 'a').storage.science, 0);
  assert.deepEqual(s.techMarket, ['plasma']);
  s = must(s, 'b', { type: 'pass', reactions: false });
  assert.match(refused(s, 'a', { type: 'research', tech: 'plasma' }), /already|have/i);
  assert.ok(refused(s, 'a', { type: 'research', tech: 'aegis' }), 'not on the market');
});

test('techs work together: drives stack, and the Gate Engine helps ships and discs alike', () => {
  const s = game('terran');
  const h = home(s, 'a');
  const sec = beside(s, null);
  s.sectors[0]!.owner = null;
  s.ships = s.ships.filter((x) => x.owner !== 'gcds');
  player(s, 'a').blueprints.interceptor = ['ion-drive', 'fission', 'ion-drive', null];
  assert.ok(reachableSectors(s, h, 'a', 2).some((x) => x.q === 0 && x.r === 0), 'two drives, two sectors');
  sec.wormholes = [false, false, false, false, false, false];
  assert.equal(reachableSectors(s, h, 'a', 2).some((x) => x.q === sec.q && x.r === sec.r), false);
  player(s, 'a').techs.push('wormhole-generator');
  assert.ok(reachableSectors(s, h, 'a', 1).some((x) => x.q === sec.q && x.r === sec.r));
  assert.ok(influenceTargets(s, 'a').some((x) => x.q === sec.q && x.r === sec.r));
});

test('Phase Cloak does not slip past the Center Defense', () => {
  const s = game('terran');
  player(s, 'a').techs.push('phase-cloak');
  for (let i = 0; i < 4; i++) ship(s, 'a', 'interceptor', { q: 0, r: 0 });
  assert.equal(unpinnedCount(s, { q: 0, r: 0 }, 'a'), 0);
});

test('science paid falls with every tech already on the track, action after action', () => {
  let s = game('terran');
  player(s, 'a').techs = [];
  player(s, 'a').storage.science = 100;
  const paid: number[] = [];
  for (const tech of ['automation', 'advanced-labs', 'monolith-tech', 'wormhole-generator']) {
    s.techMarket.push(tech);
    const before = player(s, 'a').storage.science;
    s = must(s, 'a', { type: 'research', tech });
    paid.push(before - player(s, 'a').storage.science);
    if (!player(s, 'b').passed) s = must(s, 'b', { type: 'pass', reactions: false });
  }
  // Full prices 8, 10, 12 and 14, less 0, 1, 2 and 3.
  assert.deepEqual(paid, [8, 9, 10, 11]);
});

test('two techs in one action: the first already makes the second cheaper, but only on its own track', () => {
  for (const [also, total] of [['monolith-tech', 10 + 11], ['stellar', 10 + 12]] as const) {
    const s = game('hydrel');
    player(s, 'a').techs = [];
    player(s, 'a').storage.science = total;
    s.techMarket.push('advanced-labs', also);
    assert.equal(player(must(s, 'a', { type: 'research', tech: 'advanced-labs', also }), 'a').storage.science, 0);
    player(s, 'a').storage.science = total - 1;
    assert.match(refused(s, 'a', { type: 'research', tech: 'advanced-labs', also }), /science/);
  }
});
