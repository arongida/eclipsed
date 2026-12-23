/** Ship design: every part's numbers, on every hull, and what an Upgrade action may do. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shipStats } from './combat.js';
import { applyMove, createGame } from './game.js';
import { PARTS, SHIP_CLASSES, SHIP_TYPES, blueprintProblem, blueprintStats, hullOf, startingBlueprints, statsOf, type ShipStats, type ShipType } from './ships.js';
import { SPECIES_IDS, type LobbySpeciesId } from './species.js';
import type { GameState, Move } from './types.js';

function must(s: GameState, id: string, m: Move): GameState {
  const r = applyMove(s, id, m);
  if (!r.ok) throw new Error(`${m.type}: ${r.error}`);
  return r.state;
}
function refused(s: GameState, id: string, m: Move): string {
  const r = applyMove(s, id, m);
  assert.equal(r.ok, false, 'should have been refused');
  return (r as { error: string }).error;
}
function game(species: LobbySpeciesId = 'terran'): GameState {
  let s = createGame('g', 4);
  s = must(s, 'a', { type: 'join', name: 'A' });
  s = must(s, 'b', { type: 'join', name: 'B' });
  s = must(s, 'a', { type: 'chooseSpecies', species });
  return must(s, 'a', { type: 'start' });
}
const me = (s: GameState) => s.players.find((p) => p.id === 'a')!;
type Change = { ship: ShipType; slot: number; part: string | null };
const upgrade = (...changes: Change[]): Move => ({ type: 'upgrade', changes });

/** energy, then what the part adds. Written out again here, so a slip in the tables shows. */
const SHEET: Record<string, [energy: number, adds: Partial<Omit<ShipStats, 'energy'>>]> = {
  laser: [-1, { cannons: [1] }],
  targeting: [0, { computer: 1 }],
  plating: [0, { hull: 1 }],
  fission: [3, {}],
  'ion-drive': [-1, { move: 1, initiative: 1 }],
  plasma: [-2, { cannons: [2] }],
  graviton: [-3, { cannons: [3] }],
  disruptor: [-4, { cannons: [4] }],
  quantum: [-1, { computer: 2 }],
  neural: [-2, { computer: 3 }],
  deflector: [0, { shield: 1 }],
  aegis: [-1, { shield: 2 }],
  'solar-shield': [4, { shield: 1 }],
  composite: [0, { hull: 2 }],
  'sentient-hull': [0, { hull: 1, computer: 1 }],
  'flex-hull': [-2, { hull: 3 }],
  fusion: [6, {}],
  stellar: [9, {}],
  'vacuum-core': [12, {}],
  'warp-drive': [-2, { move: 2, initiative: 2 }],
  hyperdrive: [-3, { move: 3, initiative: 3 }],
  'slip-drive': [0, { move: 3 }],
  'plasma-torpedo': [-1, { missiles: [2, 2] }],
  'swarm-missile': [0, { missiles: [1, 1], initiative: 1 }],
  foresight: [0, { computer: 2, initiative: 1 }],
  'graviton-lance': [-1, { cannons: [3] }],
  'pulse-laser': [0, { cannons: [1], initiative: 3 }],
  'laser-turret': [0, { cannons: [1, 1] }],
  'plasma-turret': [-3, { cannons: [2, 2] }],
  'laser-missile': [0, { missiles: [1, 1, 1] }],
  'graviton-missile': [0, { missiles: [3], initiative: 1 }],
  'disruptor-missile': [0, { missiles: [4] }],
  'fold-drive': [-2, { move: 4, initiative: 2 }],
  'blink-drive': [-2, { move: 1, jump: true }],
  'dynamo-drive': [2, { move: 2 }],
  'flux-field': [-2, { shield: 3, initiative: 1 }],
  'mirror-field': [2, { shield: 2 }],
  'living-field': [0, { shield: 1, initiative: 1, repair: 1 }],
  'pocket-star': [2, { initiative: 1 }],
  hypergrid: [11, {}],
  'shard-hull': [0, { hull: 3 }],
};
/** Only in games from before the rules matched Second Dawn. */
const CLASSIC_PARTS = ['axion', 'conifold'];

test('every part adds exactly what its sheet says', () => {
  assert.deepEqual(Object.keys(PARTS).filter((id) => !CLASSIC_PARTS.includes(id)).sort(), Object.keys(SHEET).sort());
  const bare: ShipStats = { initiative: 0, move: 0, hull: 0, computer: 0, shield: 0, cannons: [], missiles: [], repair: 0, jump: false, energy: 0 };
  for (const [id, [energy, adds]] of Object.entries(SHEET)) {
    assert.deepEqual(statsOf([id], { initiative: 0, energy: 0 }), { ...bare, energy, ...adds }, id);
  }
});

test('parts add up, on top of what the hull brings', () => {
  const st = blueprintStats('cruiser', ['plasma', 'aegis', 'composite', 'fusion', 'warp-drive', 'quantum']);
  assert.deepEqual(st, { initiative: 1 + 2, move: 2, hull: 2, computer: 2, shield: 2, cannons: [2], missiles: [], repair: 0, jump: false, energy: 6 - 2 - 1 - 2 - 1 });
  const hulls = Object.fromEntries(SHIP_TYPES.map((t) => [t, [SHIP_CLASSES[t].slots, SHIP_CLASSES[t].baseInitiative, SHIP_CLASSES[t].cost, SHIP_CLASSES[t].limit, SHIP_CLASSES[t].bounty]]));
  assert.deepEqual(hulls, { interceptor: [4, 2, 3, 8, 1], cruiser: [6, 1, 5, 4, 2], dreadnought: [8, 0, 8, 2, 3], starbase: [5, 4, 3, 4, 1] });
});

test('every part fits every hull that may carry it, once unlocked', () => {
  for (const id of Object.keys(SHEET)) {
    const p = PARTS[id]!;
    for (const type of SHIP_TYPES) {
      const { slots } = hullOf(type);
      // Plenty of power and a drive, then the part.
      const bp: (string | null)[] = [...['vacuum-core', type === 'starbase' ? null : 'ion-drive'], ...Array<null>(slots - 2).fill(null)];
      if (p.external) bp.push(id);
      else bp[2] = id;
      const techs = ['vacuum-core', ...(p.tech ? [p.tech] : [])];
      const found = p.ancient ? [id] : [];
      const problem = blueprintProblem(type, bp, techs, found);
      if (type === 'starbase' && p.move) assert.match(problem!, /drive/, id);
      else assert.equal(problem, null, `${id} on ${type}`);
      if (type === 'starbase' && p.move) continue;
      if (p.tech && id !== 'vacuum-core') assert.match(blueprintProblem(type, bp, ['vacuum-core'], found)!, /research/, id);
      if (p.ancient) assert.match(blueprintProblem(type, bp, techs, [])!, /discovery/, id);
    }
  }
});

test('energy is checked to the last point', () => {
  // A Fission Core gives 3: Ion Drive 1, Plasma Cannon 2.
  assert.equal(blueprintProblem('cruiser', ['plasma', 'fission', 'ion-drive', null, null, null], ['plasma']), null);
  assert.match(blueprintProblem('cruiser', ['plasma', 'fission', 'ion-drive', 'laser', null, null], ['plasma'])!, /1 more energy/);
  assert.match(blueprintProblem('cruiser', ['plasma', 'plasma', 'ion-drive', null, null, null], ['plasma'])!, /5 more energy/);
});

test('an upgrade counts at once for ships already flying, and only yours', () => {
  let s = game();
  me(s).techs.push('composite', 'warp-drive');
  const mine = s.ships.find((x) => x.owner === 'a')!;
  const theirs = s.ships.find((x) => x.owner === 'b')!;
  const before = shipStats(s, theirs);
  s = must(s, 'a', upgrade({ ship: 'interceptor', slot: 3, part: 'composite' }, { ship: 'interceptor', slot: 2, part: 'warp-drive' }));
  const st = shipStats(s, s.ships.find((x) => x.id === mine.id)!);
  assert.deepEqual([st.hull, st.move, st.initiative, st.energy], [2, 2, 4, 0]);
  assert.deepEqual(shipStats(s, s.ships.find((x) => x.id === theirs.id)!), before);
  assert.equal(me(s).actionDiscs!.upgrade, 1);
});

test('the limit counts new parts over all designs; taking parts off is free', () => {
  const s = game();
  const three: Change[] = [
    { ship: 'interceptor', slot: 3, part: 'plating' },
    { ship: 'cruiser', slot: 5, part: 'plating' },
    { ship: 'dreadnought', slot: 7, part: 'plating' },
  ];
  assert.ok(refused(s, 'a', upgrade(...three)));
  must(s, 'a', upgrade(...three.slice(0, 2)));
  const t = must(s, 'a', upgrade(...three.slice(0, 2), { ship: 'dreadnought', slot: 0, part: null }, { ship: 'dreadnought', slot: 1, part: null }));
  assert.deepEqual(me(t).blueprints.dreadnought.slice(0, 2), [null, null]);
  // More with the right species or tech.
  const forge = game('mechanon');
  must(forge, 'a', upgrade(...three));
  const lab = game();
  me(lab).techs.push('microfab');
  must(lab, 'a', upgrade(...three, { ship: 'cruiser', slot: 0, part: 'plating' }));
  assert.ok(refused(lab, 'a', upgrade(...three, { ship: 'cruiser', slot: 0, part: 'plating' }, { ship: 'cruiser', slot: 2, part: 'plating' })));
});

test('a design is judged as a whole, so a swap that needs power can bring its own', () => {
  const s = game();
  me(s).techs.push('disruptor', 'stellar');
  assert.match(refused(s, 'a', upgrade({ ship: 'cruiser', slot: 0, part: 'disruptor' })), /energy/);
  must(s, 'a', upgrade({ ship: 'cruiser', slot: 0, part: 'disruptor' }, { ship: 'cruiser', slot: 3, part: 'stellar' }));
  assert.match(refused(s, 'a', upgrade({ ship: 'cruiser', slot: 4, part: null })), /drive/);
});

test('bad upgrades are refused and change nothing', () => {
  const s = game();
  const was = JSON.stringify(s);
  assert.match(refused(s, 'a', upgrade({ ship: 'interceptor', slot: 9, part: 'plating' })), /slot/);
  assert.match(refused(s, 'a', upgrade({ ship: 'interceptor', slot: -1, part: 'plating' })), /slot/);
  assert.match(refused(s, 'a', upgrade({ ship: 'interceptor', slot: 3, part: 'cheese' })), /part/);
  assert.match(refused(s, 'a', upgrade({ ship: 'interceptor', slot: 3, part: 'plasma' })), /research/);
  assert.ok(refused(s, 'a', upgrade()));
  assert.match(refused(s, 'b', upgrade({ ship: 'interceptor', slot: 3, part: 'plating' })), /turn/);
  assert.equal(JSON.stringify(s), was);
});

test('an ancient part is one of a kind: it can move, not multiply', () => {
  let s = game();
  me(s).ancientParts = ['shard-hull'];
  assert.ok(refused(s, 'a', upgrade({ ship: 'interceptor', slot: 3, part: 'shard-hull' }, { ship: 'cruiser', slot: 5, part: 'shard-hull' })));
  s = must(s, 'a', upgrade({ ship: 'interceptor', slot: 3, part: 'shard-hull' }));
  s = must(s, 'b', { type: 'pass', reactions: false });
  assert.ok(refused(s, 'a', upgrade({ ship: 'cruiser', slot: 5, part: 'shard-hull' })), 'still on the Interceptor');
  s = must(s, 'a', upgrade({ ship: 'interceptor', slot: 3, part: null }, { ship: 'cruiser', slot: 5, part: 'shard-hull' }));
  assert.equal(blueprintStats('cruiser', me(s).blueprints.cruiser).hull, 1 + 3);
});

test('as a reaction, an upgrade places one part', () => {
  let s = game('mechanon');
  s = must(s, 'a', { type: 'pass' });
  s = must(s, 'b', { type: 'upgrade', changes: [{ ship: 'interceptor', slot: 3, part: 'plating' }] });
  const two = upgrade({ ship: 'interceptor', slot: 3, part: 'plating' }, { ship: 'cruiser', slot: 5, part: 'plating' });
  assert.ok(refused(s, 'a', two));
  must(s, 'a', upgrade({ ship: 'interceptor', slot: 3, part: 'plating' }));
});

test('every species starts with designs that fly, with their own hulls', () => {
  /** slots, initiative, energy left, to-hit, shield, hull of each starting design. */
  const sheets: Partial<Record<LobbySpeciesId, Record<ShipType, number[]>>> = {
    terran: { interceptor: [4, 3, 1, 0, 0, 0], cruiser: [6, 2, 1, 1, 0, 1], dreadnought: [8, 1, 0, 1, 0, 2], starbase: [5, 4, 2, 1, 0, 2] },
    vael: { interceptor: [4, 3, 2, 0, 0, 0], cruiser: [6, 2, 2, 1, 0, 1], dreadnought: [8, 1, 1, 1, 0, 2], starbase: [5, 4, 2, 1, 0, 2] },
    sylvan: { interceptor: [3, 1, 3, 1, 0, 0], cruiser: [5, 1, 3, 1, 0, 1], dreadnought: [7, 1, 2, 1, 0, 2], starbase: [4, 2, 4, 2, 0, 2] },
    kharr: { interceptor: [4, 4, 2, 0, 1, 0], cruiser: [6, 3, 3, 1, 1, 1], dreadnought: [8, 2, 3, 1, 1, 2], starbase: [5, 5, 2, 1, 1, 2] },
  };
  for (const id of SPECIES_IDS) {
    const by = { species: id };
    const bps = startingBlueprints(by);
    for (const t of SHIP_TYPES) {
      const st = blueprintStats(t, bps[t], by);
      const row = [hullOf(t, by).slots, st.initiative, st.energy, st.computer, st.shield, st.hull];
      assert.deepEqual(row, (sheets[id] ?? sheets.terran!)[t], `${id} ${t}`);
      assert.equal(bps[t].length, hullOf(t, by).slots);
    }
  }
});

test('a Sylvan design really has one slot less', () => {
  const s = game('sylvan');
  assert.match(refused(s, 'a', upgrade({ ship: 'interceptor', slot: 3, part: 'plating' })), /slot/);
  must(s, 'a', upgrade({ ship: 'cruiser', slot: 4, part: 'plating' }));
});
