/**
 * Whole games played by simple bots with every species, diplomacy on, and discoveries,
 * to catch rule combinations that get stuck or break invariants.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { POPULATION_PER_TRACK, UPKEEP, production, totalDiscs } from './economy.js';
import { activePlayer, applyMove, createGame, diplomacyProblem, scores } from './game.js';
import { explorableZones, reachableSectors } from './map.js';
import { SPECIES_IDS, type SpeciesId } from './species.js';
import { RESOURCES, type GameState, type Move } from './types.js';

function must(s: GameState, id: string, mv: Move): GameState {
  const r = applyMove(s, id, mv);
  if (!r.ok) throw new Error(`${mv.type} by ${id}: ${r.error}`);
  return r.state;
}
function tryMove(s: GameState, id: string, mv: Move): GameState | null {
  const r = applyMove(s, id, mv);
  return r.ok ? r.state : null;
}

export function play(species: SpeciesId[], seed: number): GameState {
  let s = createGame('bots', seed);
  const ids = species.map((_, i) => `p${i}`);
  ids.forEach((id, i) => {
    s = must(s, id, { type: 'join', name: id });
    s = must(s, id, { type: 'chooseSpecies', species: species[i]! });
  });
  s = must(s, 'p0', { type: 'setDiplomacy', on: true });
  s = must(s, 'p0', { type: 'start' });
  for (let guard = 0; s.status === 'playing'; guard++) {
    assert.ok(guard < 6000, 'the game should end');
    // Free moves for everyone: settle planets, decide discoveries, answer offers.
    for (const p of s.players) {
      for (const [i, d] of p.discoveries.entries()) {
        if (d.status === 'new') s = tryMove(s, p.id, { type: 'resolveDiscovery', index: i, keep: false }) ?? must(s, p.id, { type: 'resolveDiscovery', index: i, keep: true });
      }
      for (const offer of s.proposals.filter((o) => o.to === p.id)) {
        const cube = RESOURCES.find((r) => p.populationOnTrack[r] > 0)!;
        s = tryMove(s, p.id, { type: 'answerDiplomacy', from: offer.from, accept: true, cube }) ?? must(s, p.id, { type: 'answerDiplomacy', from: offer.from, accept: false });
      }
      if (s.phase === 'actions' && !p.passed) {
        for (const sec of s.sectors.filter((x) => x.owner === p.id)) {
          sec.planets.forEach((pl, i) => {
            if (pl.cube) return;
            const cube = pl.type === 'wild' || pl.type === 'orbital' ? 'money' : pl.type;
            s = tryMove(s, p.id, { type: 'colonize', q: sec.q, r: sec.r, planet: i, cube }) ?? s;
          });
        }
      }
    }
    if (s.phase === 'upkeep') {
      const id = s.upkeepPending[0]!;
      const p = s.players.find((x) => x.id === id)!;
      const from = p.storage.science >= 4 ? 'science' : p.storage.materials >= 4 ? 'materials' : null;
      const sec = s.sectors.filter((x) => x.owner === id).sort((a, b) => a.vp - b.vp)[0];
      s = (from && tryMove(s, id, { type: 'trade', from, to: 'money', amount: 1 })) || must(s, id, { type: 'abandonSector', q: sec!.q, r: sec!.r });
      continue;
    }
    if (s.pending) {
      s = must(s, s.pending.playerId, { type: 'placeSector', rotation: s.pending.rotations[0]!, takeControl: true });
      continue;
    }
    const me = activePlayer(s)!;
    if (me.passed) {
      s = must(s, me.id, { type: 'skipReaction', rest: true });
      continue;
    }
    const home = s.sectors.find((x) => x.kind === 'home' && x.owner === me.id);
    const affordable = me.storage.money + production(me, 'money') >= (UPKEEP[totalDiscs(me) - me.discsOnTrack + 2] ?? 99);
    let next: GameState | null = null;
    // Offer relations when possible (free), then one real action.
    for (const other of s.players) {
      if (other.id !== me.id && !diplomacyProblem(s, me, other) && !s.proposals.some((o) => o.from === me.id || o.to === me.id)) {
        const cube = RESOURCES.find((r) => me.populationOnTrack[r] > 0);
        if (cube) s = tryMove(s, me.id, { type: 'proposeDiplomacy', to: other.id, cube }) ?? s;
      }
    }
    if (affordable && s.techMarket.length && me.storage.science >= 8) next = tryMove(s, me.id, { type: 'research', tech: s.techMarket[s.round % s.techMarket.length]! });
    if (!next && affordable && home && me.storage.materials >= 6) next = tryMove(s, me.id, { type: 'build', builds: [{ ship: 'interceptor', q: home.q, r: home.r }] });
    if (!next && affordable) {
      for (const ship of s.ships.filter((x) => x.owner === me.id)) {
        const dest = reachableSectors(s, ship, me.id, 1)[0];
        if (dest) next = tryMove(s, me.id, { type: 'move', moves: [{ shipId: ship.id, path: [{ q: dest.q, r: dest.r }] }] });
        if (next) break;
      }
    }
    if (!next && affordable) {
      const z = explorableZones(s, me.id)[0];
      if (z) next = tryMove(s, me.id, { type: 'explore', q: z.q, r: z.r });
    }
    s = next ?? must(s, me.id, { type: 'pass', reactions: s.round % 2 === 0 });
    // Invariants: cubes and discs are never created or lost.
    for (const p of s.players) {
      for (const r of RESOURCES) {
        const onPlanets = s.sectors.reduce((a, x) => a + (x.owner === p.id ? x.planets.filter((pl) => pl.cube === r).length : 0), 0);
        const sent = s.players.reduce((a, q) => a + q.ambassadors.filter((x) => x.from === p.id && x.cube === r).length, 0);
        assert.equal(p.populationOnTrack[r] + onPlanets + sent, POPULATION_PER_TRACK, `${p.id} ${r} cubes`);
      }
      const onSectors = s.sectors.filter((x) => x.owner === p.id).length;
      assert.equal(p.discsOnTrack + p.discsOnActions + onSectors, totalDiscs(p), `${p.id} discs`);
    }
  }
  return s;
}

test('bots finish games with every species, keeping cubes and discs balanced', () => {
  const ids = [...SPECIES_IDS];
  for (let g = 0; g < 4; g++) {
    const picks = [ids[(g * 4) % ids.length]!, ids[(g * 4 + 1) % ids.length]!, ids[(g * 4 + 2) % ids.length]!, ids[(g * 4 + 3) % ids.length]!];
    // Terran may repeat; others must be unique.
    const species = picks.map((p, i) => (picks.indexOf(p) === i ? p : 'terran'));
    const s = play(species, 100 + g);
    assert.equal(s.status, 'finished');
    assert.equal(s.winnerIds.length >= 1, true);
    assert.ok(Object.values(scores(s)).every((x) => Number.isFinite(x)));
  }
});
