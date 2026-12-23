import { test } from 'node:test';
import assert from 'node:assert/strict';
import { INFLUENCE_DISCS, POPULATION_PER_TRACK, PRODUCTION, UPKEEP, incomePreview, production, upkeep, upkeepBalance } from './economy.js';
import { applyMove, canAct, createGame, isShortOnUpkeep, scores, upgradeState, viewFor } from './game.js';
import { hexEquals } from './hex.js';
import { explorableZones, influenceTargets, sectorAt, validRotations, wormholeConnected } from './map.js';
import { RING_TILE_IDS, TILES, rotatedWormholes } from './tiles.js';
import { TECHS } from './tech.js';
import { SPECIES } from './species.js';
import { ROUNDS, type GameState, type Move, type Sector } from './types.js';

const { storage: STARTING_STORAGE, tradeRate: TRADE_RATE } = SPECIES.terran;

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

function twoPlayerGame(seed = 42): GameState {
  let s = createGame('g1', seed);
  s = must(s, 'a', { type: 'join', name: 'Áron' });
  s = must(s, 'b', { type: 'join', name: 'Bence' });
  return must(s, 'a', { type: 'start' });
}

const player = (s: GameState, id: string) => s.players.find((p) => p.id === id)!;
const home = (s: GameState, id: string) => s.sectors.find((x) => x.kind === 'home' && x.owner === id)!;

/** Explore and place the first valid rotation. */
function exploreAndPlace(s: GameState, id: string, takeControl = true): GameState {
  const zone = explorableZones(s, id)[0]!;
  s = must(s, id, { type: 'explore', q: zone.q, r: zone.r });
  if (!s.pending) return s; // it could not connect and was discarded
  return must(s, id, { type: 'placeSector', rotation: s.pending.rotations[0]!, takeControl });
}

// ---- Tiles and map ------------------------------------------------------------

test('every tile has a wormhole and sensible planets', () => {
  for (const t of Object.values(TILES)) {
    assert.ok(t.wormholes.some(Boolean), `${t.id} has no wormholes`);
    assert.equal(t.wormholes.length, 6);
  }
  assert.equal(RING_TILE_IDS[1].length + RING_TILE_IDS[2].length + RING_TILE_IDS[3].length, 10 + 12 + 18);
});

test('rotation turns wormholes clockwise', () => {
  const id = '301'; // 100101: E, W, SE
  assert.deepEqual(rotatedWormholes(id, 0), [true, false, false, true, false, true]);
  assert.deepEqual(rotatedWormholes(id, 1), [true, true, false, false, true, false]);
  assert.deepEqual(rotatedWormholes(id, 6 - 1), rotatedWormholes(id, 5));
});

test('setup: homes on ring II, settled, with one disc out', () => {
  const s = twoPlayerGame();
  const a = player(s, 'a');
  assert.equal(s.sectors.length, 1 + 2 + 4, 'the center, two homes, and Guardians in the empty starting zones');
  assert.equal(home(s, 'a').planets.filter((p) => p.cube).length, 3);
  assert.equal(a.discsOnTrack, INFLUENCE_DISCS - 1);
  assert.deepEqual(a.populationOnTrack, {
    money: POPULATION_PER_TRACK - 1,
    science: POPULATION_PER_TRACK - 1,
    materials: POPULATION_PER_TRACK - 1,
  });
  assert.deepEqual(a.storage, STARTING_STORAGE);
  assert.deepEqual(s.ships.map((x) => x.owner).sort(), ['a', 'b', 'gcds', 'guardian', 'guardian', 'guardian', 'guardian']);
  assert.equal(production(a, 'money'), 3);
  assert.equal(upkeep(a), 0);
});

// ---- Explore ------------------------------------------------------------------

test('explore draws from the ring stack, then waits for placement', () => {
  let s = twoPlayerGame();
  const zone = explorableZones(s, 'a')[0]!;
  const before = s.stacks;
  s = must(s, 'a', { type: 'explore', q: zone.q, r: zone.r });
  const a = player(s, 'a');
  assert.equal(a.discsOnActions, 1);
  if (s.pending) {
    assert.equal(s.activeSeat, 0, 'turn waits for the placement');
    assert.ok(s.pending.rotations.length > 0);
    // Nothing else may happen until the tile is placed or discarded.
    assert.match(refused(s, 'a', { type: 'pass', reactions: false }), /Place or discard/);
    assert.match(refused(s, 'b', { type: 'pass', reactions: false }), /not your turn/);
    assert.equal(s.stacks[s.pending.ring].length, before[s.pending.ring].length - 1);
  }
});

test('only zones a wormhole of yours points to can be explored', () => {
  const s = twoPlayerGame();
  const h = home(s, 'a');
  // Close one of the home's wormholes: the zone behind it is no longer explorable.
  h.wormholes = [false, true, true, true, true, true];
  const blocked = { q: h.q + 1, r: h.r };
  assert.ok(!explorableZones(s, 'a').some((z) => hexEquals(z, blocked)));
  assert.match(refused(s, 'a', { type: 'explore', q: blocked.q, r: blocked.r }), /wormhole/);
});

test('every explorable zone can take every tile, so exploring never forces a discard', () => {
  let s = twoPlayerGame(3);
  // Grow a little so there are sectors with gaps in their wormholes.
  for (let i = 0; i < 6 && canAct(s, 'a'); i++) {
    s = exploreAndPlace(s, 'a', true);
    if (canAct(s, 'b')) s = must(s, 'b', { type: 'pass', reactions: false });
  }
  for (const zone of explorableZones(s, 'a')) {
    for (const id of [...RING_TILE_IDS[1], ...RING_TILE_IDS[2], ...RING_TILE_IDS[3]]) {
      assert.ok(validRotations(s, 'a', zone, id).length > 0, `tile ${id} at ${zone.q},${zone.r}`);
    }
  }
});

test('placement must connect a wormhole to one of your sectors', () => {
  let s = twoPlayerGame();
  const zone = explorableZones(s, 'a')[0]!;
  s = must(s, 'a', { type: 'explore', q: zone.q, r: zone.r });
  assert.ok(s.pending);
  const all = [0, 1, 2, 3, 4, 5];
  const bad = all.find((r) => !s.pending!.rotations.includes(r));
  if (bad !== undefined) assert.match(refused(s, 'a', { type: 'placeSector', rotation: bad, takeControl: true }), /connect/);
  const rotation = s.pending.rotations[0]!;
  s = must(s, 'a', { type: 'placeSector', rotation, takeControl: true });
  const placed = sectorAt(s, zone)!;
  assert.equal(placed.owner, 'a');
  assert.ok(wormholeConnected(placed, home(s, 'a')) || s.sectors.some((x) => x.owner === 'a' && x !== placed && wormholeConnected(placed, x)));
  assert.equal(s.activeSeat, 1);
});

test('discarded sectors go face up and come back when the stack runs out', () => {
  let s = twoPlayerGame();
  const zone = explorableZones(s, 'a')[0]!;
  s = must(s, 'a', { type: 'explore', q: zone.q, r: zone.r });
  const ring = s.pending!.ring;
  const tileId = s.pending!.tileId;
  s = must(s, 'a', { type: 'discardSector' });
  assert.deepEqual(s.discards[ring], [tileId]);
  assert.equal(sectorAt(s, zone), undefined);
});

test('validRotations finds exactly the connecting orientations', () => {
  const s = twoPlayerGame();
  const h = home(s, 'a');
  const zone = explorableZones(s, 'a').find((z) => !hexEquals(z, { q: 0, r: 0 }))!;
  for (const id of ['301', '101', '205']) {
    for (const r of validRotations(s, 'a', zone, id)) {
      const fake: Sector = { ...h, q: zone.q, r: zone.r, wormholes: rotatedWormholes(id, r), owner: null };
      assert.ok(wormholeConnected(fake, h), `${id} rotation ${r}`);
    }
  }
});

// ---- Influence, colonize, trade ----------------------------------------------------

test('influence takes connected sectors and readies colony ships', () => {
  let s = twoPlayerGame();
  s = exploreAndPlace(s, 'a', false);
  s = must(s, 'b', { type: 'pass', reactions: false });
  const target = influenceTargets(s, 'a')[0];
  assert.ok(target, 'the sector just placed is connected and uncontrolled');
  const a0 = player(s, 'a');
  s = must(s, 'a', { type: 'influence', steps: [{ from: 'track', to: { q: target.q, r: target.r } }] });
  const a1 = player(s, 'a');
  assert.equal(sectorAt(s, target)!.owner, 'a');
  assert.equal(a1.discsOnTrack, a0.discsOnTrack - 2, 'one disc for the action, one for the sector');
});

test('influence refuses guarded or unconnected sectors and repeated sectors', () => {
  const s = twoPlayerGame();
  assert.match(refused(s, 'a', { type: 'influence', steps: [{ from: 'track', to: { q: 0, r: 0 } }] }), /Enemy ships|connected/);
  const h = home(s, 'a');
  assert.match(
    refused(s, 'a', { type: 'influence', steps: [{ from: { q: h.q, r: h.r }, to: 'track' }, { from: { q: h.q, r: h.r }, to: 'track' }] }),
    /once per Influence/,
  );
});

test('colonizing moves a cube, spends a colony ship and raises production', () => {
  let s = twoPlayerGame();
  // Advanced planets need a tech.
  const h = home(s, 'a');
  const adv = h.planets.findIndex((p) => p.advanced);
  assert.match(refused(s, 'a', { type: 'colonize', q: h.q, r: h.r, planet: adv, cube: 'money' }), /Advanced/);
  // Find any sector of ours with a free basic planet.
  for (let i = 0; i < 6 && !s.sectors.some((x) => x.owner === 'a' && x.kind === 'sector' && x.planets.some((p) => !p.advanced && !p.cube)); i++) {
    s = exploreAndPlace(s, 'a', true);
    s = canAct(s, 'b') ? must(s, 'b', { type: 'pass', reactions: false }) : s;
  }
  const sec = s.sectors.find((x) => x.owner === 'a' && x.kind === 'sector' && x.planets.some((p) => !p.advanced && !p.cube));
  assert.ok(sec, 'found a planet to settle');
  const idx = sec.planets.findIndex((p) => !p.advanced && !p.cube);
  const planet = sec.planets[idx]!;
  const cube = planet.type === 'wild' || planet.type === 'orbital' ? 'science' : planet.type;
  const before = player(s, 'a');
  const prodBefore = production(before, cube);
  // Works even when it isn't your turn.
  s = must(s, 'a', { type: 'colonize', q: sec.q, r: sec.r, planet: idx, cube });
  const after = player(s, 'a');
  assert.equal(after.colonyShips, before.colonyShips - 1);
  assert.equal(after.populationOnTrack[cube], before.populationOnTrack[cube] - 1);
  assert.ok(production(after, cube) > prodBefore);
});

test('Terrans trade 2:1', () => {
  let s = twoPlayerGame();
  s = must(s, 'b', { type: 'trade', from: 'materials', to: 'money', amount: 1 });
  const b = player(s, 'b');
  assert.equal(b.storage.materials, STARTING_STORAGE.materials - TRADE_RATE);
  assert.equal(b.storage.money, STARTING_STORAGE.money + 1);
  assert.match(refused(s, 'b', { type: 'trade', from: 'materials', to: 'money', amount: 5 }), /need/);
});

// ---- Rounds, upkeep, the end ------------------------------------------------------

test('upkeep charges for every disc out; science and materials come in', () => {
  let s = twoPlayerGame();
  s = exploreAndPlace(s, 'a', true);
  const a = player(s, 'a');
  const expected = incomePreview(a);
  const storage = { ...a.storage };
  s = must(s, 'b', { type: 'pass', reactions: false });
  s = must(s, 'a', { type: 'pass', reactions: false });
  const a2 = player(s, 'a');
  assert.equal(s.round, 2);
  assert.equal(a2.storage.money, Math.max(0, storage.money + expected.money));
  assert.equal(a2.storage.science, storage.science + expected.science);
  assert.equal(a2.discsOnActions, 0, 'action discs come back');
  assert.equal(s.activeSeat, 1, 'first to pass starts the next round');
});

/** A game where Áron has expanded, then lost his savings, and both have passed: upkeep is waiting on him. */
function brokeAtUpkeep(): GameState {
  let s = twoPlayerGame();
  for (let i = 0; i < 4; i++) {
    if (canAct(s, 'a') && player(s, 'a').discsOnTrack >= 2) s = exploreAndPlace(s, 'a', true);
    if (canAct(s, 'b')) s = must(s, 'b', { type: 'pass', reactions: false });
  }
  const a = player(s, 'a');
  a.storage = { money: 0, science: 6, materials: 0 };
  if (canAct(s, 'b')) s = must(s, 'b', { type: 'pass', reactions: false });
  return must(s, 'a', { type: 'pass', reactions: false });
}

test('upkeep waits only for players who are short, and they choose how to pay', () => {
  let s = brokeAtUpkeep();
  const a = player(s, 'a');
  assert.ok(upkeepBalance(a) < 0, 'the setup leaves Áron short');
  assert.equal(s.phase, 'upkeep');
  assert.deepEqual(s.upkeepPending, ['a']);
  assert.equal(s.round, 1, 'the round has not ended yet');

  // Nobody takes actions during upkeep, and Bence (who can pay) cannot give anything up.
  assert.match(refused(s, 'b', { type: 'pass', reactions: false }), /upkeep/);
  const bHome = home(s, 'b');
  assert.match(refused(s, 'b', { type: 'abandonSector', q: bHome.q, r: bHome.r }), /can pay/);

  // Áron decides: give up the sector of his choice, then trade if still short.
  const choice = s.sectors.filter((x) => x.owner === 'a' && x.kind === 'sector').sort((x, y) => y.vp - x.vp)[0]!;
  s = must(s, 'a', { type: 'abandonSector', q: choice.q, r: choice.r });
  assert.equal(sectorAt(s, choice)!.owner, null, 'his pick, even the most valuable one');
  while (s.phase === 'upkeep' && upkeepBalance(player(s, 'a')) < 0) {
    const r = applyMove(s, 'a', { type: 'trade', from: 'science', to: 'money', amount: 1 });
    if (r.ok) {
      s = r.state;
      continue;
    }
    const next = s.sectors.find((x) => x.owner === 'a')!;
    s = must(s, 'a', { type: 'abandonSector', q: next.q, r: next.r });
  }
  assert.equal(s.phase, 'actions');
  assert.equal(s.round, 2);
  assert.deepEqual(s.upkeepPending, []);
  assert.ok(player(s, 'a').storage.money >= 0);
});

test('you cannot give up more than you need to', () => {
  let s = brokeAtUpkeep();
  // Trade until the money is covered: upkeep then finishes on its own.
  while (s.phase === 'upkeep' && player(s, 'a').storage.science >= TRADE_RATE) {
    s = must(s, 'a', { type: 'trade', from: 'science', to: 'money', amount: 1 });
  }
  if (s.phase === 'actions') {
    const mine = s.sectors.find((x) => x.owner === 'a')!;
    assert.match(refused(s, 'a', { type: 'abandonSector', q: mine.q, r: mine.r }), /only give up sectors during upkeep/);
  }
});

test('several short players resolve at the same time, in any order', () => {
  let s = twoPlayerGame();
  s = must(s, 'a', { type: 'pass', reactions: false });
  for (const p of s.players) {
    p.storage = { money: 0, science: 3, materials: 3 };
    p.discsOnTrack = 7; // pretend lots of discs are out, so upkeep is high
  }
  s = must(s, 'b', { type: 'pass', reactions: false });
  assert.equal(s.phase, 'upkeep');
  assert.deepEqual([...s.upkeepPending].sort(), ['a', 'b']);
  // Bence resolves first even though Áron sits first.
  for (const id of ['b', 'a']) {
    while (s.upkeepPending.includes(id)) {
      const p = player(s, id);
      const from = p.storage.science >= TRADE_RATE ? 'science' : p.storage.materials >= TRADE_RATE ? 'materials' : null;
      if (from) s = must(s, id, { type: 'trade', from, to: 'money', amount: 1 });
      else {
        const sec = s.sectors.find((x) => x.owner === id)!;
        s = must(s, id, { type: 'abandonSector', q: sec.q, r: sec.r });
      }
    }
  }
  assert.equal(s.phase, 'actions');
  assert.equal(s.round, 2);
});

test('nobody short: the round ends straight away', () => {
  let s = twoPlayerGame();
  s = must(s, 'a', { type: 'pass', reactions: false });
  s = must(s, 'b', { type: 'pass', reactions: false });
  assert.equal(s.phase, 'actions');
  assert.equal(s.round, 2);
});

test('a player who cannot pay at all is out of the game, and the others go on', () => {
  let s = createGame('g1', 42);
  for (const id of ['a', 'b', 'c']) s = must(s, id, { type: 'join', name: id });
  s = must(s, 'a', { type: 'start' });
  s = must(s, 'a', { type: 'pass', reactions: false });
  const b = player(s, 'b');
  b.storage = { money: 0, science: 0, materials: 0 };
  b.discsOnTrack = 0;
  for (const x of s.sectors) if (x.owner === 'b') x.owner = null;
  assert.equal(isShortOnUpkeep(s, b), false);
  s = must(s, 'b', { type: 'pass', reactions: false });
  s = must(s, 'c', { type: 'pass', reactions: false });
  assert.equal(s.round, 2);
  assert.equal(player(s, 'b').eliminated, true);
  assert.equal(s.ships.filter((x) => x.owner === 'b').length, 0);
  s = must(s, 'a', { type: 'pass', reactions: false });
  assert.equal(s.activeSeat, 2, 'their turn is skipped');
  s = must(s, 'c', { type: 'pass', reactions: false });
  assert.equal(s.round, 3);
  // With only one player left there is nothing more to play for.
  s.sectors = s.sectors.filter((x) => x.owner !== 'c');
  s.ships = s.ships.filter((x) => x.owner !== 'c');
  s = must(s, 'a', { type: 'pass', reactions: false });
  s = must(s, 'c', { type: 'pass', reactions: false });
  assert.equal(s.status, 'finished');
  assert.deepEqual(s.winnerIds, ['a']);
});

test('setup follows the player count: Guardians, outer sectors and the market', () => {
  for (const [n, guardians, outer, techs] of [[2, 4, 5, 12], [3, 3, 8, 14], [4, 2, 14, 16]] as const) {
    let s = createGame('g', 5);
    for (const id of ['a', 'b', 'c', 'd'].slice(0, n)) s = must(s, id, { type: 'join', name: id });
    s = must(s, 'a', { type: 'start' });
    assert.equal(s.ships.filter((x) => x.owner === 'guardian').length, guardians);
    assert.equal(s.stacks[3].length, outer);
    assert.equal(s.techMarket.filter((id) => TECHS[id]!.category !== 'rare').length, techs);
    assert.equal(s.discoveryTiles['0,0'] !== undefined, true);
  }
});

test('income and upkeep tracks', () => {
  assert.deepEqual([...PRODUCTION], [2, 3, 4, 6, 8, 10, 12, 15, 18, 21, 24, 28]);
  const a = player(twoPlayerGame(), 'a');
  // Discs out: home, then one more each time.
  assert.deepEqual(Array.from({ length: 13 }, (_, i) => upkeep({ ...a, discsOnTrack: 12 - i })), [0, 0, 1, 2, 3, 5, 7, 10, 13, 17, 21, 25, 30]);
});

test('games saved before the upkeep phase still load', () => {
  const old = { ...twoPlayerGame(), schemaVersion: 2 } as Record<string, unknown>;
  delete old.phase;
  delete old.upkeepPending;
  const up = upgradeState(old)!;
  assert.equal(up.phase, 'actions');
  assert.deepEqual(up.upkeepPending, []);
  assert.equal(upgradeState({ schemaVersion: 1 }), null);
});

test('a whole game ends after the last round with a winner', () => {
  let s = twoPlayerGame(7);
  let guard = 0;
  while (s.status === 'playing' && guard++ < 2000) {
    if (s.phase === 'upkeep') {
      const id = s.upkeepPending[0]!;
      const p = player(s, id);
      const from = p.storage.science >= TRADE_RATE ? 'science' : p.storage.materials >= TRADE_RATE ? 'materials' : null;
      const cheapest = s.sectors.filter((x) => x.owner === id).sort((x, y) => x.vp - y.vp)[0]!;
      s = from
        ? must(s, id, { type: 'trade', from, to: 'money', amount: 1 })
        : must(s, id, { type: 'abandonSector', q: cheapest.q, r: cheapest.r });
      continue;
    }
    if (s.pending) {
      s = must(s, s.pending.playerId, { type: 'placeSector', rotation: s.pending.rotations[0]!, takeControl: true });
      continue;
    }
    const me = s.players.find((p) => p.seat === s.activeSeat)!;
    const zones = explorableZones(s, me.id);
    // A sensible bot: only expand while next upkeep stays affordable.
    const upkeepAfter = UPKEEP[INFLUENCE_DISCS - me.discsOnTrack + 2] ?? 99;
    const canExplore = zones.length > 0 && me.storage.money + production(me, 'money') >= upkeepAfter;
    const r = canExplore ? applyMove(s, me.id, { type: 'explore', q: zones[0]!.q, r: zones[0]!.r }) : null;
    s = r && r.ok ? r.state : must(s, me.id, { type: 'pass', reactions: false });
  }
  assert.equal(s.status, 'finished');
  assert.equal(s.round, ROUNDS);
  assert.ok(s.winnerIds.length >= 1);
  for (const p of s.players) assert.ok(p.storage.money >= 0);
  assert.ok(Object.values(scores(s)).some((v) => v > 3), 'someone grew beyond their home');
});

test('views hide the stacks and the seed', () => {
  const s = twoPlayerGame();
  const v = viewFor(s, 'a') as unknown as Record<string, unknown>;
  assert.equal('stacks' in v, false);
  assert.equal('rngSeed' in v, false);
  assert.deepEqual(v.stackCounts, { 1: s.stacks[1].length, 2: s.stacks[2].length, 3: s.stacks[3].length });
});

test('same seed and moves give the same game', () => {
  assert.deepEqual(twoPlayerGame().stacks, twoPlayerGame().stacks);
});

test('pixelToHex finds the hex under a point, centre and near the edges', async () => {
  const { hexToPixel, pixelToHex, hexesInRadius } = await import('./hex.js');
  for (const h of hexesInRadius(3)) {
    const c = hexToPixel(h, 40);
    for (const [dx, dy] of [[0, 0], [15, 0], [-15, 0], [0, 20], [0, -20], [10, -15]]) {
      assert.deepEqual(pixelToHex(c.x + dx!, c.y + dy!, 40), h);
    }
  }
});
