/** Battles by hand: attack or retreat with each ship type, aim every die, pick the cubes, take the sector. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { combatWaiting, dieTargets, hitsOn, retreatOptions, suggestTargets, runCombatPhase, startCombat } from './battle.js';
import { nextComputerMove } from './bot.js';
import { isHit } from './combat.js';
import { applyMove, createGame, viewFor } from './game.js';
import { sectorAt, shipsAt } from './map.js';
import type { ShipType } from './ships.js';
import type { Fight, GameState, Move, Sector } from './types.js';

function must(s: GameState, id: string, m: Move): GameState {
  const r = applyMove(s, id, m);
  if (!r.ok) throw new Error(`${m.type} by ${id}: ${r.error}`);
  return r.state;
}
function refused(s: GameState, id: string, m: Move): string {
  const r = applyMove(s, id, m);
  assert.equal(r.ok, false, `${m.type} should have been refused`);
  return (r as { error: string }).error;
}
const player = (s: GameState, id: string) => s.players.find((p) => p.id === id)!;
const HERE = { q: 1, r: 2 };
const BACK = { q: 2, r: 2 };

function sector(q: number, r: number, owner: string | null, over: Partial<Sector> = {}): Sector {
  return { q, r, kind: 'sector', tileId: 'm1', rotation: 0, vp: 2, wormholes: [true, true, true, true, true, true], planets: [], owner, guarded: false, discovery: false, structures: [], ...over };
}

/** Everyone about to pass, with a disputed sector and one of a's next to it. */
function setUp(seed = 1, players = ['a', 'b']): GameState {
  let s = createGame('g', seed);
  for (const id of players) s = must(s, id, { type: 'join', name: id });
  s = must(s, players[0]!, { type: 'start' });
  s.ships = s.ships.filter((x) => x.owner !== 'a' && x.owner !== 'b' && x.owner !== 'c');
  s.sectors.push(sector(HERE.q, HERE.r, null), sector(BACK.q, BACK.r, 'a'));
  for (const p of s.players) p.storage.money = 30;
  return s;
}
let next = 0;
function add(s: GameState, owner: string, type: ShipType | null, n = 1, at = HERE): string[] {
  return Array.from({ length: n }, () => {
    const id = `s${900 + next++}`;
    s.ships.push({ id, owner, type, ...at, since: ++s.version });
    return id;
  });
}
function endRound(s: GameState): GameState {
  while (s.phase === 'actions' && s.round === 1) s = must(s, s.players.find((p) => p.seat === s.activeSeat)!.id, { type: 'pass', reactions: false });
  return s;
}
const fightAt = (s: GameState): Fight => s.combat!.fights.find((f) => f.q === HERE.q && f.r === HERE.r)!;
/** Always hits, whatever it rolls except a 1. */
const SHARP = ['neural', 'quantum', 'targeting'];

/** Attack whenever asked, and aim every die at the first ship it can hit. */
function play(s: GameState, until: (s: GameState) => boolean = () => false): GameState {
  for (let i = 0; i < 500 && s.phase === 'combat' && !until(s); i++) {
    const f = s.combat!.fights.find((x) => x.waiting);
    if (f) {
      const w = f.waiting!;
      s = must(s, w.playerId, w.step === 'activate' ? { type: 'battleAttack', q: f.q, r: f.r } : { type: 'battleAssign', q: f.q, r: f.r, targets: w.dice.map((d) => dieTargets(s, f, d, w.playerId)[0] ?? null) });
      continue;
    }
    const c = s.combat!.choices[0]!;
    const sec = sectorAt(s, c)!;
    s = must(s, c.playerId, c.kind === 'claim' ? { type: 'claimSector', q: c.q, r: c.r, take: true } : { type: 'bombard', q: c.q, r: c.r, planets: sec.planets.flatMap((p, i) => (p.cube ? [i] : [])).slice(0, c.hits) });
  }
  return s;
}

test('the round waits in a combat phase while someone has to decide', () => {
  let s = setUp();
  add(s, 'a', 'cruiser');
  add(s, 'b', 'interceptor');
  s = endRound(s);
  assert.equal(s.phase, 'combat');
  assert.equal(s.round, 1);
  // Interceptors have initiative 3, Cruisers 2.
  assert.deepEqual(fightAt(s).waiting, { playerId: 'b', step: 'activate', kind: 'interceptor' });
  assert.deepEqual(combatWaiting(s), ['b']);
  assert.match(refused(s, 'a', { type: 'battleAttack', ...HERE }), /not your turn/);
  assert.match(refused(s, 'a', { type: 'explore', q: 0, r: 1 }), /battles/);
  assert.match(refused(s, 'b', { type: 'battleAttack', q: 9, r: 9 }), /no battle/);
  s = play(s);
  assert.equal(s.phase, 'actions');
  assert.equal(s.round, 2);
  assert.equal(s.combat, null);
  assert.equal(s.battles.length, 1);
  assert.equal(s.battles[0]!.live, undefined);
  assert.ok(s.battles[0]!.winner);
});

test('ship types act in initiative order, the defender first on ties', () => {
  let s = setUp();
  sectorAt(s, HERE)!.owner = 'b';
  sectorAt(s, HERE)!.planets = [{ type: 'money', advanced: false, cube: 'money' }];
  player(s, 'b').populationOnTrack.money -= 1;
  // Nobody can hurt anybody much, so the whole first round is played.
  for (const id of ['a', 'b']) {
    player(s, id).blueprints.cruiser = ['laser', 'aegis', 'aegis', 'fission', 'ion-drive', 'shard-hull'];
    player(s, id).blueprints.interceptor = ['laser', 'fission', 'ion-drive', 'shard-hull'];
  }
  add(s, 'a', 'cruiser');
  add(s, 'a', 'interceptor');
  add(s, 'b', 'cruiser');
  add(s, 'b', 'interceptor');
  add(s, 'b', 'dreadnought');
  s = endRound(s);
  assert.deepEqual(fightAt(s).order.map((x) => `${x.owner} ${x.kind}`), ['b interceptor', 'a interceptor', 'b cruiser', 'a cruiser', 'b dreadnought']);
});

test('you aim every die yourself, at ships it can hit', () => {
  let s = setUp(3);
  player(s, 'a').blueprints.cruiser = ['laser', 'laser', ...SHARP, 'hyperdrive'];
  const [mine] = add(s, 'a', 'cruiser');
  const [small] = add(s, 'b', 'interceptor');
  const [big] = add(s, 'b', 'dreadnought');
  s = play(endRound(s), (x) => fightAt(x).waiting?.step === 'assign' && fightAt(x).waiting?.playerId === 'a');
  const w = fightAt(s).waiting!;
  assert.ok(w.step === 'assign');
  assert.equal(w.dice.length, 2, 'all dice of the type roll together');
  assert.ok(w.dice.every((d) => d.shooter === mine && d.damage === 1));
  const can = w.dice.map((d) => dieTargets(s, fightAt(s), d, 'a'));
  for (const [i, d] of w.dice.entries()) assert.deepEqual(can[i]!.length > 0, isHit(d.roll, 6, 0));
  assert.match(refused(s, 'a', { type: 'battleAssign', ...HERE, targets: [big!] }), /every die/);
  assert.match(refused(s, 'a', { type: 'battleAssign', ...HERE, targets: [mine!, mine!] }), /has to hit|misses/);
  assert.match(refused(s, 'b', { type: 'battleAssign', ...HERE, targets: [big!, big!] }), /not your turn/);
  // Orders would finish off the interceptor. By hand, everything can go into the dreadnought.
  const events = s.battles[0]!.events.length;
  s = must(s, 'a', { type: 'battleAssign', ...HERE, targets: can.map((c) => (c.length ? big! : null)) });
  const hits = can.filter((c) => c.length).length;
  const volley = s.battles[0]!.events.slice(events, events + 2);
  assert.ok(volley.every((e) => e.kind === 'shot' && e.target !== small));
  assert.equal(fightAt(s).damage[big!], hits);
  assert.ok(s.ships.some((x) => x.id === small));
});

test('no question is asked when there is nothing to choose', () => {
  let s = setUp(5);
  player(s, 'a').blueprints.interceptor = ['laser', ...SHARP];
  add(s, 'a', 'interceptor');
  add(s, 'b', 'dreadnought');
  s = endRound(s);
  for (let i = 0; i < 60 && s.phase === 'combat' && s.combat!.stage === 'battles'; i++) {
    const w = fightAt(s).waiting!;
    assert.equal(w.step, 'activate', 'one target only: dice land by themselves');
    s = must(s, w.playerId, { type: 'battleAttack', ...HERE });
  }
  // Unarmed ships with nowhere to go have no turn at all.
  let t = setUp(5);
  player(t, 'b').blueprints.interceptor = [null, 'fission', 'ion-drive', null];
  add(t, 'a', 'cruiser');
  add(t, 'b', 'interceptor');
  t = endRound(t);
  assert.equal(fightAt(t).waiting!.playerId, 'a');
});

test('retreating takes a turn: the ships can be shot until they act again', () => {
  let s = setUp(2);
  // b is slower and can only be hit by a 6, and hits a on a 6.
  player(s, 'a').blueprints.cruiser = ['laser', 'aegis', 'aegis', 'fusion', 'hyperdrive', 'shard-hull'];
  player(s, 'b').blueprints.dreadnought = ['laser', 'aegis', 'aegis', 'fusion', 'ion-drive', 'shard-hull', null, null];
  const [mine] = add(s, 'a', 'cruiser');
  add(s, 'b', 'dreadnought');
  s = endRound(s);
  assert.equal(fightAt(s).waiting!.playerId, 'a');
  assert.deepEqual(retreatOptions(s, HERE, 'a').map((x) => [x.q, x.r]), [[BACK.q, BACK.r]]);
  assert.match(refused(s, 'a', { type: 'battleRetreat', ...HERE, to: { q: 0, r: 0 } }), /connected sector of yours/);
  s = must(s, 'a', { type: 'battleRetreat', ...HERE, to: BACK });
  assert.equal(fightAt(s).waiting!.playerId, 'b', 'the enemy gets a shot at them first');
  assert.deepEqual([s.ships.find((x) => x.id === mine)!.q, s.ships.find((x) => x.id === mine)!.r], [HERE.q, HERE.r]);
  s = must(s, 'b', { type: 'battleAttack', ...HERE });
  assert.equal(s.ships.filter((x) => x.owner === 'a' && x.q === BACK.q && x.r === BACK.r).length, 1, 'then they are gone');
  const report = s.battles[0]!;
  assert.deepEqual(report.events.filter((e) => e.kind !== 'shot').map((e) => e.kind), ['round', 'leaving', 'round', 'retreat']);
  assert.ok(!report.events.some((e) => e.kind === 'shot' && e.shooter === mine), 'they do not shoot any more');
  assert.equal(report.winner, 'b');
  assert.equal(report.reputationDraws['a'], 0, 'nothing for showing up and leaving');
  assert.equal(report.reputationDraws['b'], 1);
});

test('one type can hold the line while another leaves', () => {
  let s = setUp(2);
  player(s, 'a').blueprints.interceptor = ['laser', 'fission', 'ion-drive', 'shard-hull'];
  player(s, 'b').blueprints.dreadnought = ['laser', 'aegis', 'aegis', 'fusion', 'ion-drive', 'shard-hull', null, null];
  const [fast] = add(s, 'a', 'interceptor');
  const [slow] = add(s, 'a', 'cruiser');
  add(s, 'b', 'dreadnought');
  s = endRound(s);
  s = must(s, 'a', { type: 'battleRetreat', ...HERE, to: BACK });
  s = play(s, (x) => fightAt(x).round === 2 && fightAt(x).waiting?.kind === 'cruiser');
  assert.equal(s.ships.find((x) => x.id === fast)?.q ?? BACK.q, BACK.q);
  assert.ok(s.ships.some((x) => x.id === slow && x.q === HERE.q));
  assert.equal(s.battles[0]!.live, true);
});

test('Starbases and ships without a way out cannot retreat', () => {
  let s = setUp(4);
  add(s, 'a', 'starbase');
  add(s, 'b', 'interceptor');
  s = endRound(s);
  assert.equal(fightAt(s).waiting!.kind, 'starbase');
  assert.match(refused(s, 'a', { type: 'battleRetreat', ...HERE, to: BACK }), /can't move/);
  // An enemy next door closes the way.
  let t = setUp(4);
  add(t, 'a', 'cruiser');
  add(t, 'b', 'cruiser');
  add(t, 'b', 'interceptor', 1, BACK);
  t = endRound(t);
  assert.deepEqual(retreatOptions(t, HERE, 'a'), []);
});

test('leaving a battle to your orders finishes your part of it', () => {
  let s = setUp(6);
  add(s, 'a', 'cruiser', 2);
  add(s, 'b', 'cruiser', 2);
  s = endRound(s);
  s = must(s, 'a', { type: 'battleAuto', ...HERE });
  while (s.phase === 'combat' && s.combat!.stage === 'battles') {
    assert.deepEqual(combatWaiting(s), ['b'], 'only b is asked from now on');
    s = play(s, (x) => x !== s);
  }
  // Orders for every battle, and autopilot, do the same from the start.
  for (const how of [{ type: 'setOrders', orders: { target: 'smart', retreat: 'never', claim: true, fight: 'auto' } }, { type: 'setAutopilot', on: true }] as Move[]) {
    let t = setUp(6);
    add(t, 'a', 'cruiser', 2);
    add(t, 'b', 'cruiser', 2);
    t = endRound(t);
    t = must(must(t, 'a', how), 'b', how);
    assert.notEqual(t.phase, 'combat', 'handing over mid-battle carries it on at once');
  }
});

test('battles in different sectors run side by side', () => {
  let s = setUp(7, ['a', 'b', 'c']);
  const other = { q: -1, r: -1 };
  s.sectors.push(sector(other.q, other.r, null));
  add(s, 'a', 'cruiser');
  add(s, 'b', 'interceptor');
  add(s, 'a', 'interceptor', 1, other);
  add(s, 'c', 'dreadnought', 1, other);
  s = endRound(s);
  assert.equal(s.combat!.fights.length, 2);
  assert.deepEqual(combatWaiting(s).sort(), ['a', 'b']);
  // b's battle goes on without anyone touching the other one.
  s = must(s, 'b', { type: 'battleAttack', ...HERE });
  assert.equal(s.combat!.fights.find((f) => f.q === other.q)!.round, 1);
});

test('three fleets: the latest arrivals fight first, whoever holds the sector last, and damage stays', () => {
  let s = setUp(8, ['a', 'b', 'c']);
  sectorAt(s, HERE)!.owner = 'a';
  sectorAt(s, HERE)!.planets = [{ type: 'money', advanced: false, cube: 'money' }];
  player(s, 'a').populationOnTrack.money -= 1;
  add(s, 'c', 'cruiser', 3);
  add(s, 'b', 'interceptor');
  add(s, 'a', 'interceptor');
  s = endRound(s);
  assert.deepEqual([fightAt(s).defender, fightAt(s).attacker], ['c', 'b'], 'b came after c; a holds the sector');
  const f = fightAt(s);
  f.damage[shipsAt(s, HERE).find((x) => x.owner === 'c')!.id] = 1;
  s = play(s, (x) => x.battles.length === 2);
  const second = s.battles[1]!;
  assert.equal(second.sides[0]!.owner, 'a');
  if (second.sides[1]!.owner === 'c') assert.ok(second.sides[1]!.ships.some((x) => x.damage === 1), 'still damaged');
});

test('Ancients shoot by themselves, at the biggest ship they can destroy', () => {
  let s = setUp(9);
  player(s, 'a').blueprints.cruiser = [null, 'fission', 'ion-drive', null, null, null];
  player(s, 'a').blueprints.interceptor = ['laser', 'fission', 'ion-drive', null];
  const [big] = add(s, 'a', 'cruiser');
  add(s, 'a', 'interceptor');
  add(s, 'ancient', null);
  s = endRound(s);
  assert.deepEqual(combatWaiting(s), ['a']);
  s = play(s);
  const first = s.battles[0]!.events.find((e) => e.kind === 'shot' && e.hit && s.battles[0]!.sides[0]!.ships.some((x) => x.id === e.shooter));
  assert.ok(first && first.kind === 'shot');
  assert.equal(first.target, big);
});

test('missiles are aimed by hand too, before anything else', () => {
  let s = setUp(10);
  player(s, 'a').blueprints.cruiser = ['plasma-torpedo', ...SHARP, 'ion-drive', 'fusion'];
  add(s, 'a', 'cruiser');
  const foes = add(s, 'b', 'interceptor', 3);
  s = endRound(s);
  const w = fightAt(s).waiting!;
  assert.ok(w.step === 'assign' && w.playerId === 'a');
  assert.equal(fightAt(s).round, 0);
  assert.equal(w.dice.length, 2);
  s = must(s, 'a', { type: 'battleAssign', ...HERE, targets: w.dice.map((d, i) => (dieTargets(s, fightAt(s), d, 'a').length ? foes[i]! : null)) });
  assert.equal(fightAt(s).round, 1);
});

test('a Beam Splitter spreads each point of a Disruptor over the ships you choose', () => {
  for (let seed = 1; ; seed++) {
    assert.ok(seed < 40);
    let s = setUp(seed);
    player(s, 'a').techs.push('beam-splitter');
    player(s, 'a').blueprints.cruiser = ['disruptor', 'hypergrid', 'neural', 'hyperdrive', 'quantum', null];
    add(s, 'a', 'cruiser');
    const foes = add(s, 'b', 'interceptor', 4);
    s = must(endRound(s), 'a', { type: 'battleAttack', ...HERE });
    const w = fightAt(s).waiting;
    if (w?.step !== 'assign') continue; // rolled a 1
    assert.deepEqual(w.dice.map((d) => d.damage), [1, 1, 1, 1]);
    assert.equal(new Set(w.dice.map((d) => d.die)).size, 1, 'one die');
    s = must(s, 'a', { type: 'battleAssign', ...HERE, targets: foes });
    assert.equal(s.ships.filter((x) => foes.includes(x.id)).length, 0, 'four kills with one shot');
    assert.equal(s.battles[0]!.reputationDraws['a'], 5);
    return;
  }
});

test('Living Field mends a point of damage after every engagement round', () => {
  let s = setUp(11);
  player(s, 'a').blueprints.cruiser = ['laser', 'living-field', 'shard-hull', 'shard-hull', 'fission', 'ion-drive'];
  player(s, 'b').blueprints.cruiser = ['laser', 'aegis', 'aegis', 'fusion', 'ion-drive', 'shard-hull'];
  const [mine] = add(s, 'a', 'cruiser');
  add(s, 'b', 'cruiser');
  s = endRound(s);
  fightAt(s).damage[mine!] = 4;
  s = play(s, (x) => fightAt(x).round === 2);
  const taken = s.battles[0]!.events.filter((e) => e.kind === 'shot' && e.target === mine).length;
  assert.equal(fightAt(s).damage[mine!], 4 + taken - 1);
});

test('after the battle you pick which cubes your hits destroy', () => {
  for (let seed = 1; ; seed++) {
    assert.ok(seed < 60, 'one or two hits come up sooner or later');
    let s = setUp(seed);
    const sec = sectorAt(s, HERE)!;
    sec.owner = 'b';
    sec.planets = (['money', 'science', 'materials'] as const).map((type) => ({ type, advanced: false, cube: type }));
    for (const r of ['money', 'science', 'materials'] as const) player(s, 'b').populationOnTrack[r] -= 1;
    add(s, 'a', 'interceptor', 3);
    s = endRound(s);
    const c = s.combat?.choices[0];
    if (!c) continue;
    assert.ok(c.kind === 'bombard' && c.playerId === 'a' && c.hits < 3);
    const planets = [2, 1].slice(0, c.hits);
    assert.match(refused(s, 'a', { type: 'bombard', ...HERE, planets: [0, 1, 2] }), /Choose/);
    assert.match(refused(s, 'a', { type: 'bombard', ...HERE, planets: planets.map(() => 7) }), /Choose/);
    assert.match(refused(s, 'b', { type: 'bombard', ...HERE, planets }), /no population/);
    s = must(s, 'a', { type: 'bombard', ...HERE, planets });
    const left = sectorAt(s, HERE)!.planets.map((p) => p.cube);
    assert.equal(left[0], 'money');
    assert.equal(left[2], null);
    assert.equal(sectorAt(s, HERE)!.owner, 'b', 'someone still lives there');
    return;
  }
});

test('you decide whether to take the sector', () => {
  for (const take of [true, false]) {
    let s = setUp(12);
    add(s, 'a', 'interceptor');
    s = endRound(s);
    assert.deepEqual(s.combat!.choices, [{ q: HERE.q, r: HERE.r, playerId: 'a', kind: 'claim' }]);
    assert.match(refused(s, 'b', { type: 'claimSector', ...HERE, take }), /no sector/);
    s = must(s, 'a', { type: 'claimSector', ...HERE, take });
    assert.equal(sectorAt(s, HERE)!.owner, take ? 'a' : null);
    assert.equal(s.round, 2);
  }
});

test('with one disc left, only one of two sectors can be taken', () => {
  let s = setUp(12);
  const other = { q: -1, r: -1 };
  s.sectors.push(sector(other.q, other.r, null));
  add(s, 'a', 'interceptor');
  add(s, 'a', 'interceptor', 1, other);
  player(s, 'a').discsOnTrack = 1;
  s = endRound(s);
  assert.equal(s.combat!.choices.length, 2);
  s = must(s, 'a', { type: 'claimSector', ...HERE, take: true });
  assert.notEqual(s.phase, 'combat', 'no disc, no more questions');
  assert.equal(sectorAt(s, other)!.owner, null);
});

test('discoveries, offers and actions wait until the battles are over', () => {
  let s = setUp(13);
  add(s, 'a', 'cruiser');
  add(s, 'b', 'cruiser');
  player(s, 'a').discoveries.push({ id: 'cache-credits', status: 'new', ...HERE });
  s = endRound(s);
  assert.match(refused(s, 'a', { type: 'resolveDiscovery', index: 0, keep: false }), /battles/);
});

test('the dice to come stay secret, and old games are left alone', () => {
  let s = setUp(14);
  add(s, 'a', 'cruiser');
  add(s, 'b', 'cruiser');
  s = endRound(s);
  assert.ok(!('rngSeed' in viewFor(s, 'a')));
  assert.ok(viewFor(s, 'a').combat!.fights.length === 1);
  const old = setUp(14);
  old.edition = 1;
  add(old, 'a', 'cruiser');
  add(old, 'b', 'cruiser');
  assert.notEqual(endRound(old).phase, 'combat');
});

test('bots never keep a battle waiting', () => {
  let s = createGame('g', 3);
  s = must(s, 'h', { type: 'join', name: 'H' });
  for (let i = 0; i < 3; i++) s = must(s, 'h', { type: 'addBot' });
  s = must(s, 'h', { type: 'start' });
  s = must(s, 'h', { type: 'setAutopilot', on: true });
  for (let i = 0; i < 6000 && s.status === 'playing'; i++) {
    assert.notEqual(s.phase, 'combat');
    const n = nextComputerMove(s)!;
    s = must(s, n.playerId, n.move);
  }
  assert.equal(s.status, 'finished');
});

test('by hand or on orders, both ways follow the same odds', () => {
  // Same fleets many times: always attacking by hand wins about as often as on orders.
  const wins = { hand: 0, orders: 0 };
  const N = 150;
  for (let seed = 1; seed <= N; seed++) {
    for (const how of ['hand', 'orders'] as const) {
      let s = setUp(seed * (how === 'hand' ? 1 : 1000));
      add(s, 'a', 'cruiser', 2);
      add(s, 'b', 'interceptor', 2);
      if (how === 'orders') runCombatPhase(s);
      else s = play(endRound(s));
      if (s.battles[0]!.winner === 'a') wins[how]++;
    }
  }
  assert.ok(Math.abs(wins.hand - wins.orders) < N * 0.16, JSON.stringify(wins));
  assert.ok(wins.hand > N * 0.5, 'and Cruisers beat as many Interceptors more often than not');
});

test('whole battles played at random stay sound', () => {
  const kinds: ShipType[] = ['interceptor', 'cruiser', 'dreadnought', 'starbase'];
  for (let seed = 1; seed <= 60; seed++) {
    let s = setUp(seed, ['a', 'b', 'c']);
    const pick = (n: number) => ((seed * 7919 + s.version * 31) >>> 0) % n;
    for (const [i, id] of ['a', 'b', 'c'].entries()) for (let k = 0; k <= (seed + i) % 3; k++) add(s, id, kinds[(seed + k + i) % 4]!);
    if (seed % 3 === 0) add(s, 'ancient', null);
    s = endRound(s);
    let steps = 0;
    while (s.phase === 'combat' && steps++ < 900) {
      const total = s.ships.length;
      const f = s.combat!.fights.find((x) => x.waiting);
      if (f?.waiting?.step === 'activate') {
        const id = f.waiting.playerId;
        const out = retreatOptions(s, f, id)[0];
        const r = out && pick(4) === 0 ? applyMove(s, id, { type: 'battleRetreat', q: f.q, r: f.r, to: { q: out.q, r: out.r } }) : null;
        s = r?.ok ? r.state : must(s, id, { type: 'battleAttack', q: f.q, r: f.r });
      } else if (f?.waiting?.step === 'assign') {
        const w = f.waiting;
        s = must(s, w.playerId, { type: 'battleAssign', q: f.q, r: f.r, targets: w.dice.map((d) => { const t = dieTargets(s, f, d, w.playerId); return t.length ? t[pick(t.length)]! : null; }) });
      } else s = play(s, (x) => x !== s);
      assert.ok(s.ships.length <= total);
      if (s.combat) for (const w of combatWaiting(s)) assert.ok(player(s, w));
    }
    assert.notEqual(s.phase, 'combat', `seed ${seed} ended`);
    const owners = new Set(shipsAt(s, HERE).map((x) => x.owner));
    assert.ok(owners.size <= 1, 'one side is left');
  }
});

test('startCombat lists only contested sectors', () => {
  const s = setUp();
  add(s, 'a', 'cruiser');
  startCombat(s);
  assert.equal(s.combat!.fights.length, 0);
});

test('suggested targets are always legal, and spread over ships instead of piling on', () => {
  let checked = 0;
  for (let seed = 1; seed < 30; seed++) {
    let s = setUp(seed);
    player(s, 'a').blueprints.cruiser = ['laser', 'laser', ...SHARP, 'hyperdrive'];
    add(s, 'a', 'cruiser', 2);
    add(s, 'b', 'interceptor', 6);
    s = play(endRound(s), (x) => x.phase !== 'combat' || (fightAt(x).waiting?.step === 'assign' && fightAt(x).waiting?.playerId === 'a'));
    if (s.phase !== 'combat') continue;
    const f = fightAt(s);
    const w = f.waiting!;
    assert.ok(w.step === 'assign');
    const t = suggestTargets(s, f);
    const aimed = t.filter((x) => x);
    if (s.ships.filter((x) => x.owner === 'b').length >= aimed.length) assert.equal(new Set(aimed).size, aimed.length, 'one hit each is enough');
    s = must(s, 'a', { type: 'battleAssign', ...HERE, targets: t });
    checked++;
  }
  assert.ok(checked > 10);
});

test('the lowest roll that hits', () => {
  for (let computer = 0; computer <= 6; computer++) {
    for (let shield = 0; shield <= 4; shield++) {
      const lowest = [1, 2, 3, 4, 5, 6].find((r) => isHit(r, computer, shield));
      assert.equal(hitsOn(computer, shield), lowest, `+${computer} against −${shield}`);
    }
  }
});

test('discs are remembered on the action they were spent on, and come back after the round', () => {
  let s = setUp(15);
  s = must(s, 'a', { type: 'upgrade', changes: [{ ship: 'interceptor', slot: 3, part: 'plating' }] });
  s = must(s, 'b', { type: 'pass' });
  s = must(s, 'a', { type: 'upgrade', changes: [{ ship: 'cruiser', slot: 5, part: 'plating' }] });
  assert.deepEqual(player(s, 'a').actionDiscs, { upgrade: 2 });
  assert.equal(player(s, 'a').discsOnActions, 2);
  // A reaction counts too.
  s = must(s, 'b', { type: 'upgrade', changes: [{ ship: 'interceptor', slot: 3, part: 'plating' }] });
  assert.deepEqual(player(s, 'b').actionDiscs, { upgrade: 1 });
  assert.deepEqual(viewFor(s, 'a').players[1]!.actionDiscs, { upgrade: 1 }, 'everyone can see them');
  s = must(s, 'a', { type: 'pass', reactions: false });
  assert.equal(s.round, 2);
  assert.equal(player(s, 'a').actionDiscs, undefined);
});

test('Neutron Bombs clear every cube, unless the defender has Bomb Shelters', () => {
  for (const sheltered of [false, true]) {
    let spared = 0;
    for (let seed = 1; seed < 30; seed++) {
      let s = setUp(seed);
      const sec = sectorAt(s, HERE)!;
      sec.owner = 'b';
      sec.planets = [0, 1, 2].map(() => ({ type: 'money' as const, advanced: false, cube: 'money' as const }));
      player(s, 'b').populationOnTrack.money -= 3;
      player(s, 'a').techs.push('neutron-bombs');
      if (sheltered) player(s, 'b').techs.push('bomb-shelters');
      add(s, 'a', 'interceptor');
      s = endRound(s);
      if (sectorAt(s, HERE)!.planets.some((x) => x.cube)) spared++;
    }
    assert.ok(sheltered ? spared === 29 : spared === 0, sheltered ? 'one Interceptor rolls one die, so it has to roll' : 'no roll needed');
  }
});
