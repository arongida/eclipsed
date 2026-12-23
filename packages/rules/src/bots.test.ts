/**
 * Whole games played by the computer players with every species, diplomacy on and
 * discoveries, to catch rule combinations that get stuck or break invariants.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { botMove, nextComputerMove } from './bot.js';
import { POPULATION_PER_TRACK, totalDiscs } from './economy.js';
import { applyMove, createGame, scores } from './game.js';
import { SPECIES_IDS, type LobbySpeciesId } from './species.js';
import { RESOURCES, type GameState, type Move } from './types.js';

function must(s: GameState, id: string, mv: Move): GameState {
  const r = applyMove(s, id, mv);
  if (!r.ok) throw new Error(`${mv.type} by ${id}: ${r.error}`);
  return r.state;
}

function checkInvariants(s: GameState) {
  for (const p of s.players) {
    for (const r of RESOURCES) {
      const onPlanets = s.sectors.reduce((a, x) => a + (x.owner === p.id ? x.planets.filter((pl) => pl.cube === r).length : 0), 0);
      const sent = s.players.reduce((a, q) => a + q.ambassadors.filter((x) => x.from === p.id && x.cube === r).length, 0);
      assert.equal(p.populationOnTrack[r] + onPlanets + sent + (p.graveyard?.[r] ?? 0), POPULATION_PER_TRACK, `${p.id} ${r} cubes`);
    }
    const onSectors = s.sectors.filter((x) => x.owner === p.id).length;
    assert.equal(p.discsOnTrack + p.discsOnActions + onSectors, totalDiscs(p), `${p.id} discs`);
  }
}

/** Run computer moves until nobody has one; returns the state and how many moves were made. */
export function runBots(s: GameState, limit = 8000, check = false): { state: GameState; moves: number } {
  let moves = 0;
  for (let next = nextComputerMove(s); next; next = nextComputerMove(s)) {
    assert.ok(++moves < limit, 'the bots should not loop forever');
    s = must(s, next.playerId, next.move);
    if (check) checkInvariants(s);
  }
  return { state: s, moves };
}

export function botGame(species: LobbySpeciesId[], seed: number): GameState {
  let s = createGame('bots', seed);
  s = must(s, 'host', { type: 'join', name: 'Host' });
  s = must(s, 'host', { type: 'chooseSpecies', species: species[0]! });
  for (let i = 1; i < species.length; i++) s = must(s, 'host', { type: 'addBot' });
  s.players.slice(1).forEach((p, i) => (p.species = species[i + 1]!));
  s = must(s, 'host', { type: 'setDiplomacy', on: true });
  s = must(s, 'host', { type: 'start' });
  return must(s, 'host', { type: 'setAutopilot', on: true });
}

test('the host adds and removes bots in the lobby; bots get free species', () => {
  let s = createGame('g', 1);
  s = must(s, 'host', { type: 'join', name: 'Host' });
  s = must(s, 'host', { type: 'addBot' });
  s = must(s, 'host', { type: 'addBot' });
  assert.equal(s.players.length, 3);
  assert.ok(s.players[1]!.bot && s.players[2]!.bot);
  assert.notEqual(s.players[1]!.species, s.players[2]!.species);
  assert.equal(applyMove(s, s.players[1]!.id, { type: 'addBot' }).ok, false, 'only the host');
  s = must(s, 'host', { type: 'removeBot', playerId: s.players[1]!.id });
  assert.equal(s.players.length, 2);
  assert.equal(s.players[1]!.seat, 1);
  s = must(s, 'host', { type: 'start' });
  assert.equal(applyMove(s, 'host', { type: 'addBot' }).ok, false, 'not after the start');
});

test('bots only move when it is their business', () => {
  let s = createGame('g', 2);
  s = must(s, 'host', { type: 'join', name: 'Host' });
  s = must(s, 'host', { type: 'addBot' });
  s = must(s, 'host', { type: 'start' });
  // The human is first: bots wait.
  assert.equal(nextComputerMove(s), null);
  s = must(s, 'host', { type: 'pass', reactions: false });
  const next = nextComputerMove(s);
  assert.equal(next?.playerId, s.players[1]!.id);
  // Bots play until it is the human's turn again (or something else needs the human).
  const { state } = runBots(s);
  assert.notEqual(state.status, 'finished', 'the human still has to act');
  assert.ok(botMove(state, 'host') !== null, 'there is something for the human to do');
  // On autopilot, the computer plays the human's seat too.
  const auto = must(state, 'host', { type: 'setAutopilot', on: true });
  assert.ok(nextComputerMove(auto));
});

test('computer players finish whole games with every species, keeping cubes and discs balanced', () => {
  const ids = [...SPECIES_IDS];
  for (let g = 0; g < 4; g++) {
    const picks = [0, 1, 2, 3].map((i) => ids[(g * 4 + i) % ids.length]!);
    const species = picks.map((p, i) => (picks.indexOf(p) === i ? p : 'terran'));
    const { state } = runBots(botGame(species, 100 + g), 8000, true);
    assert.equal(state.status, 'finished');
    assert.ok(state.winnerIds.length >= 1);
    const sc = Object.values(scores(state));
    assert.ok(sc.every((x) => Number.isFinite(x)));
    assert.ok(Math.max(...sc) >= 8, `someone should score something (${sc.join(', ')})`);
  }
});

test('score history: one entry per round, secret until the end', async () => {
  const { viewFor } = await import('./game.js');
  let s = botGame(['terran', 'vael'], 5);
  s = runBots(s).state;
  assert.equal(s.scoreHistory?.length, 8);
  assert.deepEqual(s.scoreHistory![7], scores(s));
  assert.ok(viewFor(s, 'host').scoreHistory);
  const running = botGame(['terran', 'vael'], 6);
  running.scoreHistory = [{ host: 3 }];
  assert.equal(viewFor(running, 'host').scoreHistory, undefined);
});
