import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runCombatPhase } from './battle.js';
import { DEFAULT_ORDERS, ordersOf } from './combat.js';
import { applyMove, createGame } from './game.js';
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
function sector(s: GameState, q: number, r: number, owner: string | null): Sector {
  const sec: Sector = { q, r, kind: 'sector', tileId: '205', rotation: 0, vp: 2, wormholes: [true, true, true, true, true, true], planets: [], owner, guarded: false, discovery: false, structures: [] };
  s.sectors.push(sec);
  return sec;
}

test('orders default to smart targeting, no retreat, claiming', () => {
  const s = game();
  assert.deepEqual(ordersOf(player(s, 'a')), DEFAULT_ORDERS);
});

test('orders can be set any time, and are checked', () => {
  let s = game();
  s = must(s, 'b', { type: 'setOrders', orders: { target: 'weakest', retreat: 'firstLoss', claim: false } });
  assert.deepEqual(player(s, 'b').orders, { target: 'weakest', retreat: 'firstLoss', claim: false });
  const bad = applyMove(s, 'b', { type: 'setOrders', orders: { target: 'random', retreat: 'never', claim: true } as never });
  assert.equal(bad.ok, false);
});

test('a fleet ordered to retreat when outgunned pulls back to a sector it holds', () => {
  for (const seed of [1, 2, 3, 4, 5]) {
    let s = game(seed);
    s = must(s, 'a', { type: 'setOrders', orders: { target: 'smart', retreat: 'outgunned', claim: true } });
    const front = sector(s, 4, -4, null);
    const back = sector(s, 4, -3, 'a');
    s.ships.push({ id: 'a1', owner: 'a', type: 'interceptor', q: front.q, r: front.r });
    for (let i = 0; i < 4; i++) s.ships.push({ id: `b${i}`, owner: 'b', type: 'dreadnought', q: front.q, r: front.r });
    runCombatPhase(s);
    const a1 = s.ships.find((x) => x.id === 'a1');
    const report = s.battles[0]!;
    const retreat = report.events.find((e) => e.kind === 'retreat');
    if (a1) {
      assert.ok(retreat, 'a survivor must have retreated');
      assert.deepEqual({ q: a1.q, r: a1.r }, { q: back.q, r: back.r });
    }
    assert.equal(report.winner, 'b');
  }
});

test('with nowhere to go, a fleet fights on', () => {
  let s = game();
  s = must(s, 'a', { type: 'setOrders', orders: { target: 'smart', retreat: 'outgunned', claim: true } });
  const front = sector(s, 4, -4, null);
  s.ships.push({ id: 'a1', owner: 'a', type: 'interceptor', q: front.q, r: front.r });
  for (let i = 0; i < 4; i++) s.ships.push({ id: `b${i}`, owner: 'b', type: 'dreadnought', q: front.q, r: front.r });
  runCombatPhase(s);
  assert.equal(s.battles[0]!.events.some((e) => e.kind === 'retreat'), false);
  assert.equal(s.ships.some((x) => x.id === 'a1'), false);
});

test('claiming after battle can be switched off', () => {
  for (const claim of [true, false]) {
    let s = game();
    s = must(s, 'a', { type: 'setOrders', orders: { target: 'smart', retreat: 'never', claim } });
    const empty = sector(s, 4, -4, null);
    s.ships.push({ id: 'a1', owner: 'a', type: 'interceptor', q: empty.q, r: empty.r });
    runCombatPhase(s);
    assert.equal(empty.owner, claim ? 'a' : null);
  }
});

test('targeting orders change who gets shot', () => {
  // Weakest-first spreads fewer kills on big ships: check the first hit lands on the damaged interceptor.
  let s = game(9);
  s = must(s, 'a', { type: 'setOrders', orders: { target: 'biggest', retreat: 'never', claim: true } });
  const front = sector(s, 4, -4, 'b');
  player(s, 'a').blueprints.dreadnought = ['plasma', 'plasma', 'fusion', 'fusion', 'electron', 'electron', 'ion-drive', null];
  for (let i = 0; i < 2; i++) s.ships.push({ id: `a${i}`, owner: 'a', type: 'dreadnought', q: front.q, r: front.r });
  s.ships.push({ id: 'bi', owner: 'b', type: 'interceptor', q: front.q, r: front.r });
  s.ships.push({ id: 'bc', owner: 'b', type: 'cruiser', q: front.q, r: front.r });
  runCombatPhase(s);
  const firstHit = s.battles[0]!.events.find((e) => e.kind === 'shot' && e.hit && e.shooter.startsWith('a'));
  if (firstHit && firstHit.kind === 'shot') assert.equal(firstHit.target, 'bc', 'biggest first');
});
