import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runCombatPhase } from './battle.js';
import { isHit } from './combat.js';
import { applyMove, buildCost, canAct, createGame, scores, upgradeState, viewFor } from './game.js';
import { explorableZones, reachableSectors, sectorAt, unpinnedCount } from './map.js';
import { DISCOVERIES } from './discovery.js';
import { INFLUENCE_DISCS, POPULATION_PER_TRACK, UPKEEP, production } from './economy.js';
import { NPC_STATS, PARTS, STARTING_BLUEPRINTS, blueprintProblem, blueprintStats } from './ships.js';
import { TECHS, techCost, techVp } from './tech.js';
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
  // Battles by hand have their own tests (battles.test.ts): here everyone fights on orders.
  for (const id of ['a', 'b']) s = must(s, id, { type: 'setOrders', orders: { target: 'smart', retreat: 'never', claim: true, fight: 'auto' } });
  return must(s, 'a', { type: 'start' });
}

const player = (s: GameState, id: string) => s.players.find((p) => p.id === id)!;
const home = (s: GameState, id: string) => s.sectors.find((x) => x.kind === 'home' && x.owner === id)!;

/** Put a plain, fully connected sector on the map for tests. */
function addSector(s: GameState, q: number, r: number, owner: string | null = null): Sector {
  const sec: Sector = { q, r, kind: 'sector', tileId: '205', rotation: 0, vp: 2, wormholes: [true, true, true, true, true, true], planets: [{ type: 'money', advanced: false, cube: null }], owner, guarded: false, discovery: false, structures: [] };
  s.sectors.push(sec);
  return sec;
}

function addShip(s: GameState, owner: string, type: 'interceptor' | 'cruiser' | 'dreadnought' | null, at: { q: number; r: number }) {
  const ship = { id: `s${s.nextShipId++}`, owner, type, q: at.q, r: at.r };
  s.ships.push(ship);
  return ship;
}

// ---- Parts and blueprints --------------------------------------------------------

test('starting blueprints are all valid', () => {
  for (const [type, bp] of Object.entries(STARTING_BLUEPRINTS)) {
    assert.equal(blueprintProblem(type as 'cruiser', bp, []), null, type);
  }
  const cruiser = blueprintStats('cruiser', STARTING_BLUEPRINTS.cruiser);
  assert.deepEqual(
    { hull: cruiser.hull, computer: cruiser.computer, cannons: cruiser.cannons, move: cruiser.move, initiative: cruiser.initiative },
    { hull: 1, computer: 1, cannons: [1], move: 1, initiative: 2 },
  );
});

test('blueprints need energy, a drive, and researched parts', () => {
  assert.match(blueprintProblem('interceptor', ['laser', 'laser', 'ion-drive', null], [])!, /energy/);
  assert.match(blueprintProblem('interceptor', ['laser', 'fission', null, null], [])!, /drive/);
  assert.match(blueprintProblem('interceptor', ['plasma', 'fission', 'ion-drive', null], [])!, /research/);
  assert.equal(blueprintProblem('interceptor', ['plasma', 'fission', 'ion-drive', null], ['plasma']), null);
});

test('a 6 always hits, a 1 always misses, otherwise computers and shields count', () => {
  assert.ok(isHit(6, 0, 5));
  assert.ok(!isHit(1, 5, 0));
  assert.ok(isHit(4, 2, 0));
  assert.ok(!isHit(4, 2, 1));
});

// ---- Research --------------------------------------------------------------------

test('research takes a tech from the market and gets cheaper along a track', () => {
  let s = game();
  player(s, 'a').storage.science = 20;
  const tech = 'plasma';
  s.techMarket.push(tech);
  const before = player(s, 'a').storage.science;
  const copies = s.techMarket.filter((x) => x === tech).length;
  s = must(s, 'a', { type: 'research', tech });
  assert.deepEqual(player(s, 'a').techs, ['starbase-tech', tech]);
  assert.equal(player(s, 'a').storage.science, before - techCost(tech, { techs: ['starbase-tech'] }));
  assert.equal(s.techMarket.filter((x) => x === tech).length, copies - 1);
  // A second tech in the same category is cheaper.
  const other = Object.values(TECHS).find((t) => t.category === TECHS[tech]!.category && t.id !== tech && t.cost > t.minCost)!;
  assert.ok(techCost(other.id, { techs: [tech] }) < techCost(other.id, { techs: [] }));
  assert.match(refused(s, 'b', { type: 'research', tech: 'disruptor' }), /market|costs/);
});

test('tech tracks score at the end', () => {
  assert.equal(techVp({ techs: ['plasma', 'aegis', 'neural', 'quantum'] }), 0);
  assert.equal(techVp({ techs: ['plasma', 'aegis', 'neural', 'advanced-mining'] }), 1);
});

test('the market refills each round, and the bag stays secret', () => {
  let s = game();
  const before = s.techMarket.length;
  s = must(s, 'a', { type: 'pass', reactions: false });
  s = must(s, 'b', { type: 'pass', reactions: false });
  assert.ok(s.techMarket.length > before);
  const v = viewFor(s, 'a') as unknown as Record<string, unknown>;
  assert.equal('techBag' in v, false);
  assert.equal('reputationBag' in v, false);
});

test('advanced planets open up with the matching tech', () => {
  let s = game();
  const h = home(s, 'a');
  const adv = h.planets.findIndex((p) => p.advanced);
  assert.match(refused(s, 'a', { type: 'colonize', q: h.q, r: h.r, planet: adv, cube: 'money' }), /Advanced Economy/);
  player(s, 'a').techs.push('advanced-economy');
  s = must(s, 'a', { type: 'colonize', q: h.q, r: h.r, planet: adv, cube: 'money' });
  assert.equal(home(s, 'a').planets[adv]!.cube, 'money');
});

// ---- Upgrade and build --------------------------------------------------------------

test('upgrade changes a blueprint, up to two new parts, and must stay valid', () => {
  let s = game();
  player(s, 'a').techs.push('deflector', 'plasma');
  assert.match(
    refused(s, 'a', { type: 'upgrade', changes: [{ ship: 'interceptor', slot: 3, part: 'deflector' }, { ship: 'cruiser', slot: 5, part: 'deflector' }, { ship: 'dreadnought', slot: 7, part: 'deflector' }] }),
    /at most 2/,
  );
  assert.match(refused(s, 'a', { type: 'upgrade', changes: [{ ship: 'interceptor', slot: 2, part: null }] }), /drive/);
  s = must(s, 'a', { type: 'upgrade', changes: [{ ship: 'interceptor', slot: 3, part: 'deflector' }, { ship: 'interceptor', slot: 0, part: 'plasma' }] });
  assert.deepEqual(player(s, 'a').blueprints.interceptor, ['plasma', 'fission', 'ion-drive', 'deflector']);
});

test('build pays materials, only in your sectors, within the limits', () => {
  let s = game();
  const h = home(s, 'a');
  const mats = player(s, 'a').storage.materials;
  assert.match(refused(s, 'a', { type: 'build', builds: [{ ship: 'cruiser', q: 0, r: 0 }] }), /sectors you control/);
  assert.match(refused(s, 'a', { type: 'build', builds: [{ ship: 'dreadnought', q: h.q, r: h.r }] }), /costs/);
  s = must(s, 'a', { type: 'build', builds: [{ ship: 'interceptor', q: h.q, r: h.r }] });
  assert.equal(player(s, 'a').storage.materials, mats - buildCost(player(s, 'a'), 'interceptor'));
  assert.equal(s.ships.filter((x) => x.owner === 'a').length, 2, 'with the one from the start');
});

// ---- Movement ---------------------------------------------------------------------

test('ships move through wormholes up to their range', () => {
  const s = game();
  const h = home(s, 'a');
  const mid = addSector(s, h.q - 1, h.r, 'a'); // (1,0), next to the centre
  const ship = addShip(s, 'a', 'interceptor', h);
  const reach = reachableSectors(s, h, 'a', 1);
  assert.ok(reach.some((x) => x.q === mid.q && x.r === mid.r));
  let t = must(s, 'a', { type: 'move', moves: [{ shipId: ship.id, path: [{ q: mid.q, r: mid.r }] }] });
  assert.deepEqual([t.ships.find((x) => x.id === ship.id)!.q, t.ships.find((x) => x.id === ship.id)!.r], [mid.q, mid.r]);
  // Range 1: two steps is too far.
  assert.match(refused(s, 'a', { type: 'move', moves: [{ shipId: ship.id, path: [{ q: mid.q, r: mid.r }, { q: 0, r: 0 }] }] }), /at most 1/);
  // Not someone else's ship.
  assert.match(refused(s, 'b', { type: 'move', moves: [{ shipId: ship.id, path: [{ q: mid.q, r: mid.r }] }] }), /not your turn|own ships/);
  void t;
});

test('enemy ships pin yours, and moving in ends the move', () => {
  const s = game();
  const h = home(s, 'a');
  const mid = addSector(s, h.q - 1, h.r);
  const mine = addShip(s, 'a', 'interceptor', mid);
  addShip(s, 'ancient', null, mid);
  assert.equal(unpinnedCount(s, mid, 'a'), 0);
  assert.match(refused(s, 'a', { type: 'move', moves: [{ shipId: mine.id, path: [{ q: h.q, r: h.r }] }] }), /pinned/);
  const second = addShip(s, 'a', 'interceptor', mid);
  assert.equal(unpinnedCount(s, mid, 'a'), 1);
  must(s, 'a', { type: 'move', moves: [{ shipId: second.id, path: [{ q: h.q, r: h.r }] }] });
  // A two-range ship can't pass through the ancient's sector.
  player(s, 'a').techs.push('warp-drive');
  player(s, 'a').blueprints.cruiser = ['laser', 'plating', 'targeting', 'fission', 'warp-drive', 'fission'];
  const fast = addShip(s, 'a', 'cruiser', h);
  assert.match(refused(s, 'a', { type: 'move', moves: [{ shipId: fast.id, path: [{ q: mid.q, r: mid.r }, { q: 0, r: 0 }] }] }), /stop/);
});

// ---- Combat ---------------------------------------------------------------------------

/** Both pass, so the round ends: combat, then upkeep. */
function endRound(s: GameState): GameState {
  if (canAct(s, 'a')) s = must(s, 'a', { type: 'pass', reactions: false });
  if (canAct(s, 'b')) s = must(s, 'b', { type: 'pass', reactions: false });
  return s;
}

test('a big fleet beats an Ancient, earns reputation, and takes the sector', () => {
  let s = game(7);
  const h = home(s, 'a');
  const target = addSector(s, h.q - 1, h.r);
  addShip(s, 'ancient', null, target);
  for (let i = 0; i < 4; i++) addShip(s, 'a', 'dreadnought', target);
  s = endRound(s);
  const battle = s.battles[0]!;
  assert.ok(battle, 'a battle was fought');
  assert.equal(battle.winner, 'a');
  assert.ok(battle.events.some((e) => e.kind === 'shot'));
  assert.equal(s.ships.filter((x) => x.owner === 'ancient').length, 0);
  assert.equal(sectorAt(s, target)!.owner, 'a', 'the winner takes the empty sector');
  assert.equal(player(s, 'a').reputation.length, 1, 'kept one reputation tile');
  // Others can't see its value until the end.
  assert.deepEqual(viewFor(s, 'b').players.find((p) => p.id === 'a')!.reputation, [0]);
  assert.ok(scores(s)['a']! >= 3 + 2 + 1);
});

test('battles are deterministic for the same seed', () => {
  const run = () => {
    let s = game(11);
    const target = addSector(s, 1, 0);
    addShip(s, 'guardian', null, target);
    addShip(s, 'a', 'cruiser', target);
    addShip(s, 'a', 'cruiser', target);
    s = endRound(s);
    return JSON.stringify(s.battles);
  };
  assert.equal(run(), run());
});

test('players fight each other, then the survivor bombs the population', () => {
  let s = game(3);
  const bHome = home(s, 'b');
  addShip(s, 'b', 'interceptor', bHome);
  for (let i = 0; i < 4; i++) addShip(s, 'a', 'dreadnought', bHome);
  // Give the dreadnoughts better guns so the population surely falls.
  player(s, 'a').techs.push('quantum');
  player(s, 'a').blueprints.dreadnought = ['laser', 'laser', 'laser', 'laser', 'quantum', 'fission', 'ion-drive', 'fission'];
  s = endRound(s);
  assert.equal(s.battles[0]!.winner, 'a');
  assert.equal(s.ships.filter((x) => x.owner === 'b').length, 0);
  const after = s.sectors.find((x) => x.q === bHome.q && x.r === bHome.r)!;
  assert.ok(after.planets.filter((p) => p.cube && after.owner === 'b').length < 3, 'population was hit');
});

test('nobody armed: the attacker has to leave, or loses the ships', () => {
  for (const wayOut of [true, false]) {
    let s = game();
    const target = addSector(s, 1, 0, 'a');
    player(s, 'a').blueprints.interceptor = [null, 'fission', 'ion-drive', null];
    player(s, 'b').blueprints.interceptor = [null, 'fission', 'ion-drive', null];
    addShip(s, 'a', 'interceptor', target);
    const attacker = addShip(s, 'b', 'interceptor', target);
    if (wayOut) addSector(s, 1, 1, 'b');
    s = endRound(s);
    const now = s.ships.find((x) => x.id === attacker.id);
    assert.deepEqual(now && [now.q, now.r], wayOut ? [1, 1] : undefined);
    assert.equal(sectorAt(s, target)!.owner, 'a');
  }
});

test('missiles fire once, before anyone else', () => {
  const s = game(5);
  const target = addSector(s, 1, 0);
  player(s, 'a').blueprints.cruiser = ['plasma-torpedo', 'fission', 'neural', 'ion-drive', 'plating', 'laser'];
  addShip(s, 'a', 'cruiser', target);
  for (let i = 0; i < 3; i++) addShip(s, 'b', 'interceptor', target);
  runCombatPhase(s);
  const kinds = s.battles[0]!.events.map((e) => e.kind);
  assert.equal(kinds[0], 'missiles');
  assert.equal(kinds.indexOf('round'), 3, 'two missile dice first, though the interceptors are quicker');
  const later = s.battles[0]!.events.slice(3).filter((e) => e.kind === 'shot' && e.damage === 2);
  assert.equal(later.length, 0, 'and never again');
});

test('destroyed population still produces this round, then returns to the track', () => {
  let s = game(3);
  const h = home(s, 'b');
  const b = player(s, 'b');
  s.ships = s.ships.filter((x) => x.owner !== 'b');
  addSector(s, -4, 0, 'b');
  player(s, 'a').techs.push('neutron-bombs');
  addShip(s, 'a', 'interceptor', h);
  const science = b.storage.science + production(b, 'science');
  s = endRound(s);
  assert.equal(player(s, 'b').storage.science, science);
  assert.equal(player(s, 'b').populationOnTrack.science, POPULATION_PER_TRACK);
  assert.equal(player(s, 'b').graveyard, undefined);
});

test('every point of damage destroys a cube', () => {
  const s = game(3);
  const sec = addSector(s, 1, 0, 'b');
  sec.planets = Array.from({ length: 4 }, () => ({ type: 'money' as const, advanced: false, cube: 'money' as const }));
  player(s, 'a').blueprints.cruiser = ['disruptor', 'hypergrid', 'neural', 'quantum', 'ion-drive', null];
  addShip(s, 'a', 'cruiser', sec);
  let seed = 1;
  // Hits on anything but a 1.
  while (true) {
    const t = structuredClone(s);
    t.rngSeed = seed++;
    runCombatPhase(t);
    const left = t.sectors.find((x) => x.q === 1 && x.r === 0)!.planets.filter((p) => p.cube).length;
    assert.ok(left === 0 || left === 4);
    if (left === 0) break;
  }
});

test('running away with every ship earns no reputation for showing up', () => {
  for (let seed = 1; seed < 30; seed++) {
    const s = game(seed);
    player(s, 'a').orders = { target: 'smart', retreat: 'outgunned', claim: true };
    const front = addSector(s, 1, 0);
    addSector(s, 1, 1, 'a');
    addShip(s, 'a', 'interceptor', front);
    for (let i = 0; i < 2; i++) addShip(s, 'b', 'dreadnought', front);
    runCombatPhase(s);
    if (!s.battles[0]!.events.some((e) => e.kind === 'retreat')) continue;
    assert.equal(s.battles[0]!.reputationDraws['a'], 0);
    assert.equal(s.battles[0]!.reputationDraws['b'], 1);
    return;
  }
  assert.fail('no retreat in 30 tries');
});

test('the Center Defense has a +2 computer and pins everything', () => {
  const s = game();
  assert.equal(NPC_STATS.gcds.computer, 2);
  for (let i = 0; i < 5; i++) addShip(s, 'a', 'interceptor', { q: 0, r: 0 });
  assert.equal(unpinnedCount(s, { q: 0, r: 0 }, 'a'), 0);
});

test('a Blink Drive crosses one edge without a wormhole per move', () => {
  const s = game();
  const h = home(s, 'a');
  const wall = [false, false, false, false, false, false];
  const one = addSector(s, h.q - 1, h.r);
  one.wormholes = wall;
  const ship = s.ships.find((x) => x.owner === 'a')!;
  const go = (path: { q: number; r: number }[]): Move => ({ type: 'move', moves: [{ shipId: ship.id, path }] });
  assert.match(refused(s, 'a', go([one])), /wormhole/);
  player(s, 'a').ancientParts = ['blink-drive', 'fold-drive'];
  player(s, 'a').blueprints.interceptor = ['blink-drive', 'fission', 'fission', null];
  assert.ok(applyMove(s, 'a', go([{ q: one.q, r: one.r }])).ok);
  assert.ok(reachableSectors(s, h, 'a', 1, true).some((x) => x.q === one.q && x.r === one.r));
  // Longer legs: still only one blind jump.
  player(s, 'a').blueprints.interceptor = ['blink-drive', 'fission', 'fission', 'fold-drive'];
  s.ships = s.ships.filter((x) => x.owner !== 'gcds');
  s.sectors[0]!.wormholes = wall;
  assert.match(refused(s, 'a', go([{ q: one.q, r: one.r }, { q: 0, r: 0 }])), /wormhole/);
  assert.equal(reachableSectors(s, h, 'a', 5, true).some((x) => x.q === 0 && x.r === 0), false);
});

test('a Pocket Star sits outside the slots, for good', () => {
  let s = game();
  player(s, 'a').ancientParts = ['pocket-star'];
  assert.match(refused(s, 'a', { type: 'upgrade', changes: [{ ship: 'interceptor', slot: 3, part: 'pocket-star' }] }), /outside/);
  assert.match(refused(s, 'a', { type: 'upgrade', changes: [{ ship: 'interceptor', slot: 4, part: 'plating' }] }), /slot/);
  s = must(s, 'a', { type: 'upgrade', changes: [{ ship: 'interceptor', slot: 4, part: 'pocket-star' }] });
  const st = blueprintStats('interceptor', player(s, 'a').blueprints.interceptor);
  assert.equal(st.energy, 1 + 2);
  assert.equal(st.initiative, 3 + 1);
  s = must(s, 'b', { type: 'pass', reactions: false });
  assert.match(refused(s, 'a', { type: 'upgrade', changes: [{ ship: 'interceptor', slot: 4, part: null }] }), /can't be replaced/);
});

test('every ship part does something, and every discovered part exists', () => {
  for (const p of Object.values(PARTS)) assert.ok(p.cannon || p.missile || p.computer || p.shield || p.hull || p.move || p.energy > 0, p.id);
  for (const d of Object.values(DISCOVERIES)) if (d.reward.kind === 'part') assert.ok(PARTS[d.reward.part]?.ancient, d.id);
});

test('runCombatPhase leaves peaceful sectors alone', () => {
  const s = game();
  addShip(s, 'a', 'interceptor', home(s, 'a'));
  runCombatPhase(s);
  assert.deepEqual(s.battles, []);
});

test('Ancients block exploring control and influence until beaten', () => {
  const s = game();
  const target = addSector(s, 1, 0);
  addShip(s, 'ancient', null, target);
  assert.match(refused(s, 'a', { type: 'influence', steps: [{ from: 'track', to: { q: 1, r: 0 } }] }), /Enemy ships/);
  assert.ok(explorableZones(s, 'a').length > 0);
});

test('games from step 3 are upgraded with ships and a market', () => {
  const s = game() as unknown as Record<string, unknown>;
  const old = structuredClone(s);
  old.schemaVersion = 3;
  for (const k of ['ships', 'nextShipId', 'techMarket', 'techBag', 'reputationBag', 'battles']) delete old[k];
  for (const p of old.players as Record<string, unknown>[]) for (const k of ['techs', 'blueprints', 'reputation']) delete p[k];
  const up = upgradeState(old)!;
  assert.equal(up.schemaVersion, 12);
  assert.deepEqual(up.players[0]!.discoveries, []);
  assert.ok(up.techMarket.length > 0);
  assert.ok(up.ships.some((x) => x.owner === 'gcds'));
  assert.deepEqual(up.players[0]!.blueprints, STARTING_BLUEPRINTS);
});

test('moving costs an influence disc like any action', () => {
  const s = game();
  const h = home(s, 'a');
  const mid = addSector(s, h.q - 1, h.r, 'a');
  const ship = addShip(s, 'a', 'interceptor', h);
  const t = must(s, 'a', { type: 'move', moves: [{ shipId: ship.id, path: [{ q: mid.q, r: mid.r }] }] });
  assert.equal(player(t, 'a').discsOnActions, 1);
});

test('bots play a whole game with ships and battles', () => {
  let s = game(5);
  // An Ancient-guarded sector next to each home, so the bots have something to fight.
  for (const p of s.players) {
    const h = home(s, p.id);
    const sec = addSector(s, h.q > 0 ? h.q - 1 : h.q + 1, h.r);
    addShip(s, 'ancient', null, sec);
  }
  let battles = 0;
  let guard = 0;
  while (s.status === 'playing' && guard++ < 4000) {
    if (s.phase === 'upkeep') {
      const id = s.upkeepPending[0]!;
      const p = player(s, id);
      const from = p.storage.science >= 3 ? 'science' : p.storage.materials >= 3 ? 'materials' : null;
      const cheapest = s.sectors.filter((x) => x.owner === id).sort((x, y) => x.vp - y.vp)[0]!;
      s = from ? must(s, id, { type: 'trade', from, to: 'money', amount: 1 }) : must(s, id, { type: 'abandonSector', q: cheapest.q, r: cheapest.r });
      continue;
    }
    if (s.pending) {
      s = must(s, s.pending.playerId, { type: 'placeSector', rotation: s.pending.rotations[0]!, takeControl: true });
      continue;
    }
    const me = s.players.find((p) => p.seat === s.activeSeat)!;
    const tryMove = (m: Move) => {
      const r = applyMove(s, me.id, m);
      return r.ok ? r.state : null;
    };
    const h = home(s, me.id);
    // Budget-aware: only act while next upkeep stays affordable.
    const affordable = me.storage.money + production(me, 'money') >= (UPKEEP[INFLUENCE_DISCS - me.discsOnTrack + 2] ?? 99);
    let next: GameState | null = null;
    if (affordable && h && me.storage.materials >= 6) next = tryMove({ type: 'build', builds: [{ ship: 'interceptor', q: h.q, r: h.r }, { ship: 'interceptor', q: h.q, r: h.r }] });
    if (!next && affordable) {
      // Send a ship somewhere with enemies, or anywhere new.
      for (const ship of s.ships.filter((x) => x.owner === me.id)) {
        const reach = reachableSectors(s, ship, me.id, 1);
        const target = reach.find((x) => s.ships.some((y) => y.owner !== me.id && y.q === x.q && y.r === x.r)) ?? reach[0];
        if (target) next = tryMove({ type: 'move', moves: [{ shipId: ship.id, path: [{ q: target.q, r: target.r }] }] });
        if (next) break;
      }
    }
    if (!next && affordable) {
      const z = explorableZones(s, me.id)[0];
      if (z) next = tryMove({ type: 'explore', q: z.q, r: z.r });
    }
    s = next ?? must(s, me.id, { type: 'pass', reactions: false });
  }
  battles = s.log.filter((l) => l.text.startsWith('Battle:')).length;
  assert.equal(s.status, 'finished');
  assert.ok(battles > 0, 'some battles were fought');
  for (const p of s.players) for (const v of Object.values(p.storage)) assert.ok(v >= 0);
});
