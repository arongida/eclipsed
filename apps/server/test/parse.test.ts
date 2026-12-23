import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseMove } from '../src/GameRoom.js';

test('ship moves are parsed strictly', () => {
  assert.deepEqual(parseMove({ type: 'research', tech: 'plasma' }), { type: 'research', tech: 'plasma' });
  assert.deepEqual(parseMove({ type: 'upgrade', changes: [{ ship: 'cruiser', slot: 5, part: 'deflector' }, { ship: 'cruiser', slot: 0, part: null }] }), {
    type: 'upgrade',
    changes: [{ ship: 'cruiser', slot: 5, part: 'deflector' }, { ship: 'cruiser', slot: 0, part: null }],
  });
  assert.equal(parseMove({ type: 'upgrade', changes: [{ ship: 'battleship', slot: 1, part: 'x' }] }), null);
  assert.deepEqual(parseMove({ type: 'build', builds: [{ ship: 'interceptor', q: 2, r: '0' }] }), { type: 'build', builds: [{ ship: 'interceptor', q: 2, r: 0 }] });
  assert.deepEqual(parseMove({ type: 'move', moves: [{ shipId: 's3', path: [{ q: 1, r: 0 }] }] }), { type: 'move', moves: [{ shipId: 's3', path: [{ q: 1, r: 0 }] }] });
  assert.equal(parseMove({ type: 'move', moves: [{ shipId: 's3', path: [{ q: 'x', r: 0 }] }] }), null);
  assert.deepEqual(parseMove({ type: 'pass' }), { type: 'pass', reactions: true });
  assert.deepEqual(parseMove({ type: 'pass', reactions: false }), { type: 'pass', reactions: false });
  assert.deepEqual(parseMove({ type: 'skipReaction', rest: true }), { type: 'skipReaction', rest: true });
});

test('discovery and structure moves are parsed strictly', () => {
  assert.deepEqual(parseMove({ type: 'resolveDiscovery', index: 0, keep: true }), { type: 'resolveDiscovery', index: 0, keep: true });
  assert.deepEqual(parseMove({ type: 'resolveDiscovery', index: 2 }), { type: 'resolveDiscovery', index: 2, keep: false });
  assert.equal(parseMove({ type: 'resolveDiscovery', index: -1 }), null);
  assert.equal(parseMove({ type: 'resolveDiscovery', index: '1' }), null);
  assert.deepEqual(parseMove({ type: 'build', builds: [{ ship: 'monolith', q: 1, r: 1 }] }), { type: 'build', builds: [{ ship: 'monolith', q: 1, r: 1 }] });
  assert.equal(parseMove({ type: 'build', builds: [{ ship: 'castle', q: 1, r: 1 }] }), null);
});

test('species and double research are parsed strictly', () => {
  assert.deepEqual(parseMove({ type: 'chooseSpecies', species: 'draco' }), { type: 'chooseSpecies', species: 'draco' });
  assert.equal(parseMove({ type: 'chooseSpecies', species: 'zorg' }), null);
  assert.deepEqual(parseMove({ type: 'research', tech: 'plasma', also: 'fusion' }), { type: 'research', tech: 'plasma', also: 'fusion' });
  assert.equal(parseMove({ type: 'research', tech: 'plasma', also: 3 }), null);
});

test('diplomacy moves are parsed strictly', () => {
  assert.deepEqual(parseMove({ type: 'setDiplomacy', on: true }), { type: 'setDiplomacy', on: true });
  assert.equal(parseMove({ type: 'setDiplomacy', on: 'yes' }), null);
  assert.deepEqual(parseMove({ type: 'proposeDiplomacy', to: 'p2', cube: 'money' }), { type: 'proposeDiplomacy', to: 'p2', cube: 'money' });
  assert.equal(parseMove({ type: 'proposeDiplomacy', to: 'p2', cube: 'gold' }), null);
  assert.deepEqual(parseMove({ type: 'answerDiplomacy', from: 'p1', accept: false, cube: 'x' }), { type: 'answerDiplomacy', from: 'p1', accept: false });
  assert.equal(parseMove({ type: 'answerDiplomacy', from: 'p1', accept: true }), null);
});

test('bot moves are parsed strictly', () => {
  assert.deepEqual(parseMove({ type: 'addBot', extra: 1 }), { type: 'addBot' });
  assert.deepEqual(parseMove({ type: 'removeBot', playerId: 'bot-1-1' }), { type: 'removeBot', playerId: 'bot-1-1' });
  assert.equal(parseMove({ type: 'removeBot' }), null);
  assert.deepEqual(parseMove({ type: 'setAutopilot', on: false }), { type: 'setAutopilot', on: false });
  assert.equal(parseMove({ type: 'setAutopilot', on: 1 }), null);
});

test('combat orders are parsed strictly', () => {
  assert.deepEqual(parseMove({ type: 'setOrders', orders: { target: 'weakest', retreat: 'outgunned', claim: false, x: 1 } }), {
    type: 'setOrders',
    orders: { target: 'weakest', retreat: 'outgunned', claim: false },
  });
  assert.equal(parseMove({ type: 'setOrders', orders: { target: 'weakest', retreat: 'sometimes', claim: false } }), null);
  assert.equal(parseMove({ type: 'setOrders' }), null);
});

test('exploring twice, second sectors, relics and rare tracks are parsed strictly', () => {
  assert.deepEqual(parseMove({ type: 'swapSector', x: 1 }), { type: 'swapSector' });
  assert.deepEqual(parseMove({ type: 'endExplore' }), { type: 'endExplore' });
  assert.deepEqual(parseMove({ type: 'claimRelic', resource: 'science' }), { type: 'claimRelic', resource: 'science' });
  assert.equal(parseMove({ type: 'claimRelic', resource: 'gold' }), null);
  assert.deepEqual(parseMove({ type: 'research', tech: 'flex-hull', tracks: { 'flex-hull': 'nano', other: 'grid' } }), { type: 'research', tech: 'flex-hull', tracks: { 'flex-hull': 'nano' } });
  assert.equal(parseMove({ type: 'research', tech: 'flex-hull', tracks: { 'flex-hull': 'rare' } }), null);
  assert.equal(parseMove({ type: 'research', tech: 'flex-hull', tracks: 5 }), null);
  assert.deepEqual(parseMove({ type: 'build', builds: [{ ship: 'starbase', q: 1, r: 1 }] }), { type: 'build', builds: [{ ship: 'starbase', q: 1, r: 1 }] });
});

test('battle moves are parsed strictly', () => {
  const at = { q: 1, r: 2 };
  assert.deepEqual(parseMove({ type: 'battleAttack', ...at, extra: 1 }), { type: 'battleAttack', ...at });
  assert.deepEqual(parseMove({ type: 'battleAuto', ...at }), { type: 'battleAuto', ...at });
  assert.deepEqual(parseMove({ type: 'battleRetreat', ...at, to: { q: 0, r: 1, x: 2 } }), { type: 'battleRetreat', ...at, to: { q: 0, r: 1 } });
  assert.equal(parseMove({ type: 'battleRetreat', ...at }), null);
  assert.deepEqual(parseMove({ type: 'battleAssign', ...at, targets: ['s1', null] }), { type: 'battleAssign', ...at, targets: ['s1', null] });
  assert.equal(parseMove({ type: 'battleAssign', ...at, targets: [1] }), null);
  assert.equal(parseMove({ type: 'battleAssign', ...at, targets: 's1' }), null);
  assert.deepEqual(parseMove({ type: 'bombard', ...at, planets: [0, 2] }), { type: 'bombard', ...at, planets: [0, 2] });
  assert.equal(parseMove({ type: 'bombard', ...at, planets: ['0'] }), null);
  assert.deepEqual(parseMove({ type: 'claimSector', ...at, take: false }), { type: 'claimSector', ...at, take: false });
  assert.equal(parseMove({ type: 'claimSector', ...at }), null);
  const orders = { target: 'smart', retreat: 'never', claim: true };
  assert.deepEqual(parseMove({ type: 'setOrders', orders: { ...orders, fight: 'auto' } }), { type: 'setOrders', orders: { ...orders, fight: 'auto' } });
  assert.deepEqual(parseMove({ type: 'setOrders', orders }), { type: 'setOrders', orders });
  assert.equal(parseMove({ type: 'setOrders', orders: { ...orders, fight: 'maybe' } }), null);
});

test('lobby moves are parsed strictly', () => {
  assert.deepEqual(parseMove({ type: 'leave', playerId: 'x' }), { type: 'leave' });
  for (const type of ['kick', 'unkick', 'removeBot'] as const) {
    assert.deepEqual(parseMove({ type, playerId: 'x', more: 1 }), { type, playerId: 'x' });
    assert.equal(parseMove({ type, playerId: 5 }), null);
    assert.equal(parseMove({ type, playerId: 'x'.repeat(64) }), null);
  }
});
