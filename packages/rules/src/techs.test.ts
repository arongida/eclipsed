/**
 * Every tech must do what its card says. Each one is gained through a real Research move
 * and then used through real moves; a tech without a check here fails the last test.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runCombatPhase } from './battle.js';
import { shipStats } from './combat.js';
import { production, totalDiscs, uncoveredSpaces, upkeep } from './economy.js';
import { activationsFor, applyMove, createGame, scoreBreakdown, upgradeState } from './game.js';
import { explorableZones } from './map.js';
import { PARTS, SHIP_TYPES, STARTING_BLUEPRINTS, blueprintProblem } from './ships.js';
import { TECHS, techCost } from './tech.js';
import type { GameState, Move, Planet, Resource, Sector } from './types.js';

function must(s: GameState, move: Move, id = 'a'): GameState {
  const r = applyMove(s, id, move);
  if (!r.ok) throw new Error(`${move.type} failed: ${r.error}`);
  return r.state;
}
const works = (s: GameState, move: Move) => applyMove(s, 'a', move).ok;

/** A game on a's turn, with plenty of everything. */
function game(): GameState {
  let s = createGame('g1', 42);
  s = must(s, { type: 'join', name: 'Áron' });
  s = must(s, { type: 'join', name: 'Bence' }, 'b');
  s = must(s, { type: 'start' });
  me(s).storage = { money: 50, science: 50, materials: 50 };
  return s;
}
const me = (s: GameState) => s.players.find((p) => p.id === 'a')!;
const home = (s: GameState) => s.sectors.find((x) => x.kind === 'home' && x.owner === 'a')!;
const sectorsOf = (s: GameState) => s.sectors.filter((x) => x.owner === 'a').length;

/** Research a tech, then give a the turn back. */
function research(s: GameState, id: string): GameState {
  s.techMarket.push(id);
  s = must(s, { type: 'research', tech: id });
  assert.ok(me(s).techs.includes(id));
  return s.players.find((p) => p.id === 'b')!.passed ? s : must(s, { type: 'pass', reactions: false }, 'b');
}
/** Learn a tech for free from an Ancient Library. */
function library(s: GameState, id: string): GameState {
  s.techMarket = [id];
  me(s).discoveries.push({ id: 'ancient-tech', status: 'new', q: home(s).q, r: home(s).r });
  s = must(s, { type: 'resolveDiscovery', index: me(s).discoveries.length - 1, keep: false });
  assert.ok(me(s).techs.includes(id));
  return s;
}
/** A sector beside a's home, open on all sides. */
function beside(s: GameState, owner: string | null, planets: Planet[] = []): Sector {
  const h = home(s);
  const sec: Sector = { q: h.q - 1, r: h.r, kind: 'sector', tileId: '205', rotation: 0, vp: 2, wormholes: [true, true, true, true, true, true], planets, owner, guarded: false, discovery: false, structures: [] };
  s.sectors = s.sectors.filter((x) => x.q !== sec.q || x.r !== sec.r);
  s.sectors.push(sec);
  // Keep the disc count honest for sectors handed to a.
  if (owner === 'a') me(s).discsOnTrack -= 1;
  return sec;
}
const settle = (s: GameState, sec: Sector, planet: number, cube: Resource): Move => ({ type: 'colonize', q: sec.q, r: sec.r, planet, cube });

function settlesAdvanced(...types: Resource[]) {
  return (id: string) => {
    let s = game();
    const planets = types.map((type): Planet => ({ type, advanced: true, cube: null }));
    const sec = beside(s, 'a', planets);
    types.forEach((t, i) => assert.equal(works(s, settle(s, sec, i, t)), false, 'locked before'));
    s = research(s, id);
    for (const [i, t] of types.entries()) {
      const before = production(me(s), t);
      s = must(s, settle(s, sec, i, t));
      assert.ok(production(me(s), t) > before, `${t} production goes up`);
    }
  };
}

function builds(structure: 'orbital' | 'monolith') {
  return (id: string) => {
    let s = game();
    const move: Move = { type: 'build', builds: [{ ship: structure, q: home(s).q, r: home(s).r }] };
    assert.equal(works(s, move), false, 'locked before');
    s = must(research(s, id), move);
    assert.ok(home(s).structures.includes(structure));
    if (structure === 'monolith') assert.equal(scoreBreakdown(s)['a']!.monoliths, 3);
    else assert.ok(home(s).planets.some((p) => p.type === 'orbital'));
  };
}

/** The part is locked before, fits a starting design in one Upgrade after, and changes the ship as its card says. */
function fits(stat: (st: ReturnType<typeof shipStats>) => number, gain: number) {
  return (id: string) => {
    for (const ship of SHIP_TYPES) {
      if (ship === 'starbase' && PARTS[id]!.move) continue; // they have no drives
      const bp = STARTING_BLUEPRINTS[ship];
      const empty = bp.indexOf(null);
      assert.match(blueprintProblem(ship, bp.map((p, i) => (i === empty ? id : p)), [])!, /research/);
      let s = research(game(), id);
      s.ships.push({ id: 'x', owner: 'a', type: ship, q: home(s).q, r: home(s).r });
      const before = stat(shipStats(s, s.ships.at(-1)!));
      const single: Move = { type: 'upgrade', changes: [{ ship, slot: empty, part: id }] };
      // Hungry parts bring a second Fission Core along, in place of a gun or some armour.
      const spare = bp.findIndex((p) => p === 'laser' || p === 'plating');
      const pair: Move = { type: 'upgrade', changes: [{ ship, slot: empty, part: id }, { ship, slot: spare, part: 'fission' }] };
      const alone = works(s, single);
      s = must(s, alone ? single : pair);
      const lost = alone ? 0 : before - stat(shipStats({ ...s, players: s.players.map((p) => ({ ...p, blueprints: { ...p.blueprints, [ship]: bp.map((x, i) => (i === spare ? 'fission' : x)) } })) }, s.ships.at(-1)!));
      assert.equal(stat(shipStats(s, s.ships.at(-1)!)) - before + lost, gain, `${id} on ${ship}`);
    }
  };
}
const guns = (st: ReturnType<typeof shipStats>) => st.cannons.reduce((a, b) => a + b, 0);

function extra(kind: 'build' | 'move' | 'upgrade', more = 1) {
  return (id: string) => {
    let s = game();
    const before = activationsFor(me(s), kind);
    s = research(s, id);
    assert.equal(activationsFor(me(s), kind), before + more);
    assert.equal(activationsFor({ ...me(s), passed: true }, kind), 1, 'reactions stay at one');
  };
}

const CHECKS: Record<string, (id: string) => void> = {
  plasma: fits(guns, 2),
  disruptor: fits(guns, 4),
  quantum: fits((st) => st.computer, 2),
  deflector: fits((st) => st.shield, 1),
  aegis: fits((st) => st.shield, 2),
  composite: fits((st) => st.hull, 2),
  'warp-drive': fits((st) => st.move, 2),
  hyperdrive: fits((st) => st.move, 3),
  'slip-drive': fits((st) => st.move, 3),
  neural: fits((st) => st.computer, 3),
  graviton: fits(guns, 3),
  'plasma-torpedo': fits((st) => st.missiles.reduce((a, b) => a + b, 0), 4),
  'swarm-missile': fits((st) => st.missiles.reduce((a, b) => a + b, 0), 2),
  'flex-hull': fits((st) => st.hull, 3),
  'solar-shield': (id) => {
    fits((st) => st.shield, 1)(id);
    fits((st) => st.energy, 4)(id);
  },
  stellar: fits((st) => st.energy, 9),
  'vacuum-core': fits((st) => st.energy, 12),
  'starbase-tech': (id) => {
    let s = game();
    me(s).techs = [];
    const move: Move = { type: 'build', builds: [{ ship: 'starbase', q: home(s).q, r: home(s).r }] };
    assert.equal(works(s, move), false, 'locked before');
    s = must(research(s, id), move);
    const base = s.ships.find((x) => x.type === 'starbase')!;
    assert.equal(me(s).storage.materials, 47);
    const st = shipStats(s, base);
    assert.deepEqual([st.initiative, st.hull, st.computer, st.move], [4, 2, 1, 0]);
    beside(s, 'a');
    assert.equal(works(s, { type: 'move', moves: [{ shipId: base.id, path: [{ q: home(s).q - 1, r: home(s).r }] }] }), false, 'it stays put');
    assert.match(blueprintProblem('starbase', ['laser', 'plating', 'plating', 'targeting', 'ion-drive'], [])!, /drive/);
  },
  nanoforge: extra('build'),
  'jump-logistics': extra('move'),
  microfab: extra('upgrade', 2),
  automation: (id) => {
    const s = library(game(), id);
    assert.equal(totalDiscs(me(s)), 14);
    assert.equal(me(s).discsOnTrack, 13);
  },
  'relic-key': (id) => {
    let s = game();
    beside(s, 'a').tileId = 'i7'; // a relic there, and one at home
    s = research(s, id);
    assert.equal(me(s).relics, 2);
    const had = me(s).storage.materials;
    s = must(must(s, { type: 'claimRelic', resource: 'materials' }), { type: 'claimRelic', resource: 'science' });
    assert.equal(me(s).storage.materials, had + 5);
    assert.equal(works(s, { type: 'claimRelic', resource: 'money' }), false, 'each pays once');
  },
  'wormhole-generator': (id) => {
    let s = game();
    const sec = beside(s, null);
    sec.wormholes = [false, false, false, false, false, false];
    const to = { q: sec.q, r: sec.r };
    const ship = s.ships.find((x) => x.owner === 'a')!.id;
    const tries = (x: GameState): boolean[] => [
      works(x, { type: 'move', moves: [{ shipId: ship, path: [to] }] }),
      works(x, { type: 'influence', steps: [{ from: 'track', to }] }),
    ];
    assert.deepEqual(tries(s), [false, false]);
    const zones = explorableZones(s, 'a').length;
    s = research(s, id);
    assert.deepEqual(tries(s), [true, true], 'our side has a wormhole: enough');
    assert.ok(explorableZones(s, 'a').length > zones, 'zones our wormholes do not face');
    const z = explorableZones(s, 'a')[0]!;
    assert.ok(works(s, { type: 'explore', ...z }));
  },
  'beam-splitter': (id) => {
    // One Disruptor hit against two Interceptors without hull: 1 damage each is enough.
    const kills = (split: boolean) => {
      let most = 0;
      for (let seed = 1; seed <= 12; seed++) {
        const s = game();
        s.rngSeed = seed;
        const sec = beside(s, null);
        if (split) me(s).techs.push(id);
        me(s).blueprints.cruiser = ['disruptor', 'hypergrid', 'neural', 'hyperdrive', null, null];
        s.ships.push({ id: 'mine', owner: 'a', type: 'cruiser', q: sec.q, r: sec.r });
        for (let i = 0; i < 2; i++) s.ships.push({ id: `foe${i}`, owner: 'b', type: 'interceptor', q: sec.q, r: sec.r });
        runCombatPhase(s);
        const events = s.battles[0]!.events;
        let run = 0;
        for (const e of events) {
          if (e.kind !== 'shot') run = 0;
          else if (e.shooter === 'mine' && e.destroyed) most = Math.max(most, ++run);
        }
      }
      return most;
    };
    assert.equal(kills(false), 1);
    assert.equal(kills(true), 2);
  },
  'bomb-shelters': (id) => {
    const s = game();
    const sec = beside(s, 'b', (['money', 'science', 'materials'] as const).map((type) => ({ type, advanced: false, cube: type })));
    me(s).techs.push('neutron-bombs');
    s.players.find((p) => p.id === 'b')!.techs.push(id);
    s.ships.push({ id: 'mine', owner: 'a', type: 'interceptor', q: sec.q, r: sec.r });
    runCombatPhase(s);
    assert.ok(sec.planets.filter((p) => p.cube).length >= 2, 'only the one laser counts');
  },
  'sentient-hull': (id) => {
    fits((st) => st.hull, 1)(id);
    fits((st) => st.computer, 1)(id);
  },
  fusion: (id) => {
    assert.equal(PARTS[id]!.energy, 6);
    // It powers what the starting core can't: two Plasma Cannons on an Interceptor.
    const hungry = ['plasma', id, 'ion-drive', 'plasma'];
    assert.equal(blueprintProblem('interceptor', hungry, [id, 'plasma']), null);
    assert.match(blueprintProblem('interceptor', ['plasma', 'fission', 'ion-drive', 'plasma'], ['plasma'])!, /energy/);
    must(research(game(), id), { type: 'upgrade', changes: [{ ship: 'interceptor', slot: 1, part: id }] });
  },
  'advanced-economy': settlesAdvanced('money'),
  'advanced-labs': settlesAdvanced('science'),
  'advanced-mining': settlesAdvanced('materials'),
  metasynthesis: settlesAdvanced('money', 'science', 'materials'),
  'orbital-tech': builds('orbital'),
  'monolith-tech': builds('monolith'),
  'phase-cloak': (id) => {
    // Can a lone ship leave, with this many enemies on it?
    const leaves = (enemies: number, cloaked: boolean) => {
      let s = game();
      const sec = beside(s, null);
      s.ships.push({ id: 'mine', owner: 'a', type: 'interceptor', q: sec.q, r: sec.r });
      for (let i = 0; i < enemies; i++) s.ships.push({ id: `foe${i}`, owner: 'b', type: 'interceptor', q: sec.q, r: sec.r });
      if (cloaked) s = research(s, id);
      return works(s, { type: 'move', moves: [{ shipId: 'mine', path: [{ q: home(s).q, r: home(s).r }] }] });
    };
    assert.equal(leaves(1, false), false);
    assert.equal(leaves(1, true), true);
    assert.equal(leaves(2, true), false);
  },
  'neutron-bombs': (id) => {
    const s = research(game(), id);
    const sec = beside(s, 'b', (['money', 'science', 'materials'] as const).map((type) => ({ type, advanced: false, cube: type })));
    s.ships.push({ id: 'mine', owner: 'a', type: 'interceptor', q: sec.q, r: sec.r });
    runCombatPhase(s);
    assert.ok(sec.planets.every((p) => p.cube === null), 'one small ship clears all three');
  },
  'quantum-grid': (id) => {
    assert.equal(techCost(id, { techs: [] }), 16);
    for (const gain of [research, library]) {
      let s = game();
      // Four actions taken already, so there are spaces on the track to cover.
      me(s).discsOnTrack -= 4;
      me(s).discsOnActions += 4;
      const before = { track: me(s).discsOnTrack, total: totalDiscs(me(s)), upkeep: upkeep(me(s)) };
      s = gain(s, id);
      const spent = me(s).discsOnActions - 4;
      assert.equal(totalDiscs(me(s)), before.total + 2);
      assert.equal(me(s).discsOnTrack, before.track + 2 - spent, `${gain.name}: 2 more discs to use`);
      // They cover two spaces again: 5 discs out cost 3, with the grid it's like 3 out.
      assert.equal(before.upkeep, 3);
      assert.equal(upkeep(me(s)), gain === library ? 1 : 2, `${gain.name}: upkeep drops`);
      // Still there next round.
      for (const p of ['b', 'a']) if (!s.players.find((x) => x.id === p)!.passed && s.round === 1) s = pass(s, p);
      assert.equal(s.round, 2);
      assert.equal(me(s).discsOnTrack + sectorsOf(s), before.total + 2);
    }
  },
  'xeno-archive': (id) => {
    for (const gain of [research]) {
      const s = game();
      const top = s.discoveryBag[0]!;
      const after = gain(s, id);
      assert.deepEqual(me(after).discoveries.filter((d) => d.status === 'new').map((d) => d.id), [top], gain.name);
    }
  },
};
function pass(s: GameState, id: string): GameState {
  const r = applyMove(s, id, { type: 'pass', reactions: false });
  if (r.ok) return r.state;
  // b goes after a.
  return pass(must(s, { type: 'pass', reactions: false }), id);
}

for (const [id, check] of Object.entries(CHECKS)) test(`${TECHS[id]?.name}: ${TECHS[id]?.text}`, () => check(id));

test('Quantum Grid discs that do not fit wait on the track, and keep paying off', () => {
  // At the start only the home sector's disc is out: one space to cover, so one disc is left over.
  let s = library(game(), 'quantum-grid');
  assert.equal(me(s).discsOnTrack, 14);
  assert.equal(uncoveredSpaces(me(s)), 0);
  const costs: number[] = [];
  for (let i = 0; i < 6; i++) {
    costs.push(upkeep(me(s)));
    me(s).discsOnTrack -= 1;
    me(s).discsOnActions += 1;
  }
  assert.deepEqual(costs, [0, 0, 0, 0, 1, 2], 'two steps cheaper than 0, 0, 1, 2, 3, 5');
  // And it is what upkeep really charges at the end of the round.
  s = game();
  me(s).techs.push('quantum-grid');
  me(s).discsOnTrack += 2 - 5;
  me(s).discsOnActions += 5;
  const due = upkeep(me(s));
  assert.equal(due, 2);
  const money = me(s).storage.money + production(me(s), 'money');
  s = pass(pass(s, 'a'), 'b');
  assert.equal(s.round, 2);
  assert.equal(me(s).storage.money, money + 2 - due, '+2 for passing first');
});

test('every tech has a check above', () => {
  assert.deepEqual(Object.keys(TECHS).filter((id) => !CHECKS[id]), []);
  assert.deepEqual(Object.keys(CHECKS).filter((id) => !TECHS[id]), []);
});

test('saved games missing the 2 discs of a Quantum Grid get them back', () => {
  const s = game();
  me(s).techs.push('quantum-grid'); // as the old Ancient Library left it
  const broken = structuredClone(s) as unknown as Record<string, unknown>;
  broken.schemaVersion = 9;
  const up = upgradeState(broken)!;
  assert.equal(up.schemaVersion, 12);
  assert.equal(me(up).discsOnTrack, me(s).discsOnTrack + 2);
  // A healthy save stays as it is.
  const healthy = structuredClone(up) as unknown as Record<string, unknown>;
  healthy.schemaVersion = 9;
  assert.equal(me(upgradeState(healthy)!).discsOnTrack, me(up).discsOnTrack);
});
