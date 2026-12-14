import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyMove, createGame, explorableSectors, viewFor } from './game.js';
import { ROUNDS, type GameState, type Move } from './types.js';

function must(state: GameState, playerId: string, move: Move): GameState {
  const r = applyMove(state, playerId, move);
  if (!r.ok) throw new Error(`${move.type} by ${playerId} failed: ${r.error}`);
  return r.state;
}

function twoPlayerGame(): GameState {
  let s = createGame('g1', 42);
  s = must(s, 'a', { type: 'join', name: 'Áron' });
  s = must(s, 'b', { type: 'join', name: 'Bence' });
  return must(s, 'a', { type: 'start' });
}

test('first joiner hosts, and only the host can start', () => {
  let s = createGame('g1', 1);
  s = must(s, 'a', { type: 'join', name: 'A' });
  s = must(s, 'b', { type: 'join', name: 'B' });
  assert.equal(s.hostId, 'a');
  const r = applyMove(s, 'b', { type: 'start' });
  assert.equal(r.ok, false);
});

test('applyMove never mutates its input', () => {
  const s = twoPlayerGame();
  const before = JSON.stringify(s);
  const target = explorableSectors(s, 'a')[0]!;
  applyMove(s, 'a', { type: 'explore', q: target.q, r: target.r });
  assert.equal(JSON.stringify(s), before);
});

test('players can only act on their turn', () => {
  const s = twoPlayerGame();
  const target = explorableSectors(s, 'b')[0]!;
  const r = applyMove(s, 'b', { type: 'explore', q: target.q, r: target.r });
  assert.deepEqual(r, { ok: false, error: 'It is not your turn.' });
});

test('exploring draws from the hidden deck and passes the turn', () => {
  let s = twoPlayerGame();
  const deckBefore = s.sectorDeck.length;
  const top = s.sectorDeck[0];
  const target = explorableSectors(s, 'a')[0]!;
  s = must(s, 'a', { type: 'explore', q: target.q, r: target.r });
  const sector = s.sectors.find((x) => x.q === target.q && x.r === target.r)!;
  assert.equal(sector.owner, 'a');
  assert.equal(sector.value, top);
  assert.equal(s.sectorDeck.length, deckBefore - 1);
  assert.equal(s.activeSeat, 1);
});

test('views hide the deck and the seed', () => {
  const s = twoPlayerGame();
  const v = viewFor(s, 'a') as unknown as Record<string, unknown>;
  assert.equal('sectorDeck' in v, false);
  assert.equal('rngSeed' in v, false);
  assert.equal(v.sectorDeckCount, s.sectorDeck.length);
});

test('first to pass starts the next round', () => {
  let s = twoPlayerGame();
  s = must(s, 'a', { type: 'pass' });
  const t = explorableSectors(s, 'b')[0]!;
  s = must(s, 'b', { type: 'explore', q: t.q, r: t.r });
  s = must(s, 'b', { type: 'pass' });
  assert.equal(s.round, 2);
  assert.equal(s.activeSeat, 0);
});

test('a whole game ends after the last round with a winner', () => {
  let s = twoPlayerGame();
  let guard = 0;
  while (s.status === 'playing' && guard++ < 500) {
    const me = s.players.find((p) => p.seat === s.activeSeat)!;
    const options = explorableSectors(s, me.id);
    const t = options[0];
    s = t && me.actionsLeft > 0 ? must(s, me.id, { type: 'explore', q: t.q, r: t.r }) : must(s, me.id, { type: 'pass' });
  }
  assert.equal(s.status, 'finished');
  assert.ok(s.round <= ROUNDS);
  assert.ok(s.winnerIds.length >= 1);
});

test('same seed and moves give the same game', () => {
  assert.deepEqual(twoPlayerGame().sectorDeck, twoPlayerGame().sectorDeck);
});
