/** The computer players fight: they judge battles, pick targets, leave partners alone and defend. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { botMove, nextComputerMove } from './bot.js';
import { forecastBattle } from './combat.js';
import { applyMove, createGame } from './game.js';
import { shipsAt } from './map.js';
import type { ShipType } from './ships.js';
import type { GameState, Move, Sector } from './types.js';

function must(s: GameState, id: string, mv: Move): GameState {
  const r = applyMove(s, id, mv);
  if (!r.ok) throw new Error(`${mv.type} by ${id}: ${r.error}`);
  return r.state;
}

const at = (q: number, r: number, owner: string | null, over: Partial<Sector> = {}): Sector => ({
  q, r, kind: 'sector', tileId: '301', rotation: 0, vp: 2, wormholes: [true, true, true, true, true, true],
  planets: [], owner, guarded: false, discovery: false, structures: [], ...over,
});

/**
 * A row of three open sectors: ours, a middle one and the rival's (`b` holds both), late
 * enough that there is nothing else to do. `a` is to move.
 */
function front(mine: ShipType[], theirs: ShipType[]): GameState {
  let s = createGame('war', 7);
  for (const id of ['a', 'b', 'c']) s = must(s, id, { type: 'join', name: id });
  s = must(s, 'a', { type: 'start' });
  s = structuredClone(s);
  s.round = 6;
  s.techMarket = [];
  s.sectors = [at(0, 0, 'a', { kind: 'home' }), at(1, 0, 'b', { vp: 3 }), at(2, 0, 'b', { kind: 'home' }), at(-3, 3, 'c', { kind: 'home' })];
  let n = 1;
  s.ships = [
    ...mine.map((type) => ({ id: `s${n++}`, owner: 'a', type, q: 0, r: 0 })),
    ...theirs.map((type) => ({ id: `s${n++}`, owner: 'b', type, q: 1, r: 0 })),
  ];
  s.players[0]!.bot = true;
  s.players[0]!.orders = { target: 'smart', retreat: 'outgunned', claim: true };
  for (const p of s.players) {
    p.storage = { money: 30, science: 0, materials: 0 };
    p.discsOnTrack = 8;
  }
  return s;
}

const goesTo = (m: Move | null, q: number, r: number) => m?.type === 'move' && m.moves.some((x) => x.path.at(-1)!.q === q && x.path.at(-1)!.r === r);

test('forecast: fair, repeatable and without touching the game', () => {
  const s = front(['cruiser', 'cruiser', 'cruiser'], ['interceptor']);
  const ships = s.ships.map((x) => ({ ...x, q: 1, r: 0 }));
  const before = JSON.stringify([s, ships]);
  const strong = forecastBattle(s, s.sectors[1]!, ships, 'a');
  assert.equal(JSON.stringify([s, ships]), before, 'nothing changed');
  assert.ok(strong.win > 0.8, `three cruisers beat an interceptor (${strong.win})`);
  assert.ok(forecastBattle(s, s.sectors[1]!, ships, 'b').win < 0.2);
  // It must not know the dice to come: the game's own generator makes no difference.
  assert.deepEqual(forecastBattle({ ...s, rngSeed: 999 }, s.sectors[1]!, ships, 'a'), strong);
});

test('a bot attacks a rival it can beat, and walks into an undefended rival sector', () => {
  assert.ok(goesTo(botMove(front(['cruiser', 'cruiser', 'cruiser'], ['interceptor']), 'a'), 1, 0), 'beatable fleet');
  assert.ok(goesTo(botMove(front(['cruiser'], []), 'a'), 1, 0), 'nobody home');
});

test('a bot stays out of hopeless fights, until the last battles when ships are worth nothing', () => {
  const s = front(['interceptor'], ['dreadnought', 'dreadnought', 'cruiser']);
  assert.ok(!goesTo(botMove(s, 'a'), 1, 0));
  s.round = 8;
  s.players[0]!.orders!.retreat = 'never';
  assert.ok(goesTo(botMove(s, 'a'), 1, 0), 'a last fight still draws reputation');
});

test('a bot never attacks its partner', () => {
  const s = front(['cruiser', 'cruiser', 'cruiser'], []);
  s.diplomacy = true;
  s.players[0]!.ambassadors = [{ from: 'b', cube: 'money' }];
  s.players[1]!.ambassadors = [{ from: 'a', cube: 'money' }];
  assert.notEqual(botMove(s, 'a')?.type, 'move');
});

test('a bot marches a fleet towards a target that is out of reach, gathering next door', () => {
  const s = front(['cruiser', 'cruiser', 'cruiser'], ['interceptor']);
  // Our own sector in between, and the interceptor one further on.
  s.sectors[1]!.owner = 'a';
  s.sectors[2]!.vp = 4;
  for (const x of s.ships) if (x.owner === 'b') x.q = 2;
  const m = botMove(s, 'a');
  assert.ok(m?.type === 'move' && m.moves.length >= 2 && goesTo(m, 1, 0), JSON.stringify(m));
});

test('a bot answers an invasion by building where the enemy is', () => {
  const s = front(['interceptor'], []);
  s.sectors[0]!.vp = 3;
  s.sectors[0]!.planets = (['money', 'science', 'materials'] as const).map((type) => ({ type, advanced: false, cube: type }));
  s.ships.push({ id: 's9', owner: 'b', type: 'cruiser', q: 0, r: 0 }, { id: 's10', owner: 'b', type: 'cruiser', q: 0, r: 0 });
  s.players[0]!.storage.materials = 16;
  const m = botMove(s, 'a');
  assert.ok(m?.type === 'build' && m.builds.every((b) => b.q === 0 && b.r === 0 && b.ship !== 'orbital'), JSON.stringify(m));
  // Also as a reaction, after passing: one thing at a time.
  s.players[0]!.passed = true;
  s.players[0]!.reactions = true;
  const re = botMove(s, 'a');
  assert.ok(re?.type === 'build' && re.builds.length === 1, JSON.stringify(re));
  assert.ok(shipsAt(must(s, 'a', re), { q: 0, r: 0 }).length > 3);
});

test('bots set their own retreat orders; a person on autopilot keeps theirs', () => {
  const s = front(['cruiser'], []);
  s.players[0]!.orders = { target: 'biggest', retreat: 'never', claim: false };
  assert.deepEqual(botMove(s, 'a'), { type: 'setOrders', orders: { target: 'biggest', retreat: 'outgunned', claim: false, fight: 'manual' } });
  s.players[0]!.bot = false;
  s.players[0]!.autopilot = true;
  assert.notEqual(botMove(s, 'a')?.type, 'setOrders');
});

test('bots fight each other in whole games, and none of them turns traitor', () => {
  let battles = 0;
  for (const seed of [21, 22, 23, 24, 25]) {
    let s = createGame('g', seed);
    s = must(s, 'h', { type: 'join', name: 'H' });
    for (let i = 0; i < 3; i++) s = must(s, 'h', { type: 'addBot' });
    s = must(s, 'h', { type: 'start' });
    s = must(s, 'h', { type: 'setAutopilot', on: true });
    const ids = s.players.map((p) => p.id);
    const seen = new Set<string>();
    for (let n = nextComputerMove(s), i = 0; n && i < 8000; n = nextComputerMove(s), i++) {
      s = must(s, n.playerId, n.move);
      for (const b of s.battles) if (b.sides.every((x) => ids.includes(x.owner))) seen.add(`${b.round},${b.q},${b.r},${b.sides.map((x) => x.owner)}`);
    }
    assert.equal(s.status, 'finished');
    assert.equal(s.traitor, null, `seed ${seed}`);
    battles += seen.size;
  }
  assert.ok(battles >= 8, `players should fight each other (${battles} battles in 5 games)`);
});
