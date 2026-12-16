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
