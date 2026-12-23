/**
 * The combat phase, played by hand. Every contested sector is a battle of its own, and all
 * of them run side by side so nobody waits for a fight they aren't in. A battle goes on by
 * itself until a person has something to decide: attack or retreat with a ship type, or
 * which ship each die hits. Bots, people on autopilot, and anyone who prefers it fight on
 * their standing orders instead.
 *
 * After the battles, ships left alone bomb population (the attacker picks the cubes), and
 * may take the sector.
 */
import { DEFAULT_ORDERS, KIND_VALUE, REPUTATION_MAX_DRAW, bounty, chooseTarget, classicCombatPhase, contestedSectors, drawReputation, isHit, ordersOf, ownerName, roll, shipKind, shipStats, sidePower } from './combat.js';
import type { Hex } from './hex.js';
import { connectedNeighbors, friendly, sectorAt, shipsAt } from './map.js';
import { isNpc, type ShipStats } from './ships.js';
import { speciesOf } from './species.js';
import type { BattleDie, BattleReport, CombatChoice, CombatState, Fight, GameState, Player, Sector, Ship } from './types.js';

const MAX_ROUNDS = 40;

interface Unit {
  ship: Ship;
  stats: ShipStats;
  damage: number;
  alive: boolean;
}

const same = (a: Hex, b: Hex) => a.q === b.q && a.r === b.r;
const groupKey = (owner: string, kind: string) => `${owner}|${kind}`;

/** The part of a game a battle is read from; a player's view has it too. */
type Field = Pick<GameState, 'ships' | 'players' | 'sectors' | 'edition'>;

function units(s: Field, f: Fight, owner: string): Unit[] {
  return shipsAt(s, f)
    .filter((x) => x.owner === owner)
    .map((ship) => ({ ship, stats: shipStats(s, ship), damage: f.damage[ship.id] ?? 0, alive: true }));
}

const foeOf = (f: Fight, owner: string) => (owner === f.defender ? f.attacker : f.defender);
const reportOf = (s: GameState, f: Fight): BattleReport => s.battles[f.report]!;

/** Whether nobody needs to ask this side anything. */
function onOrders(s: GameState, owner: string, f?: Fight): boolean {
  if (isNpc(owner) || s.combat?.auto) return true;
  const p = s.players.find((x) => x.id === owner);
  return !p || !!p.bot || !!p.autopilot || !!p.eliminated || ordersOf(p).fight === 'auto' || !!f?.auto.includes(owner);
}

/** Sectors a player can retreat to: next door through a wormhole, theirs, and free of enemies. */
export function retreatOptions(s: Pick<GameState, 'sectors' | 'ships' | 'players'>, from: Hex, owner: string): Sector[] {
  const here = sectorAt(s, from);
  if (!here) return [];
  return connectedNeighbors(s, here)
    .filter((n) => n.owner === owner && shipsAt(s, n).every((x) => friendly(s, owner, x.owner)))
    .sort((a, b) => b.vp - a.vp);
}

/** When this side came to the sector: the earliest arrival among its ships there. */
function arrival(s: GameState, sec: Hex, owner: string): number {
  return Math.min(...shipsAt(s, sec).filter((x) => x.owner === owner).map((x) => x.since ?? 0));
}

/**
 * The next two sides to fight in a sector: the latest arrivals first. Whoever controls the
 * sector fights last, except for its guards, who take on the last player standing.
 */
function nextPair(s: GameState, sec: Sector): [defender: string, attacker: string] | null {
  const rank = (o: string) => (isNpc(o) ? -2 : o === sec.owner ? -1 : arrival(s, sec, o));
  const newest = (o: string) => Math.max(...shipsAt(s, sec).filter((x) => x.owner === o).map((x) => Number(x.id.slice(1)) || 0));
  const owners = [...new Set(shipsAt(s, sec).map((x) => x.owner))].sort((a, b) => rank(b) - rank(a) || newest(b) - newest(a));
  for (const attacker of owners) {
    const defender = owners.slice(owners.indexOf(attacker) + 1).find((o) => !friendly(s, attacker, o));
    if (defender) return [defender, attacker];
  }
  return null;
}

/** Ship types in the order they act: by initiative, the defender first on ties, bigger ships before smaller. */
function turnOrder(s: GameState, f: Fight, missiles: boolean): { owner: string; kind: string }[] {
  const groups = new Map<string, { owner: string; kind: string; stats: ShipStats }>();
  for (const owner of [f.defender, f.attacker]) {
    for (const u of units(s, f, owner)) {
      if (missiles && u.stats.missiles.length === 0) continue;
      groups.set(groupKey(owner, shipKind(u.ship)), { owner, kind: shipKind(u.ship), stats: u.stats });
    }
  }
  return [...groups.values()]
    .sort((a, b) => b.stats.initiative - a.stats.initiative || Number(b.owner === f.defender) - Number(a.owner === f.defender) || (KIND_VALUE[b.kind] ?? 0) - (KIND_VALUE[a.kind] ?? 0))
    .map(({ owner, kind }) => ({ owner, kind }));
}

/** Line up the next two sides, or mark the sector as fought out. */
function openBattle(s: GameState, f: Fight): void {
  const pair = nextPair(s, sectorAt(s, f)!);
  f.waiting = null;
  if (!pair) {
    f.done = true;
    return;
  }
  [f.defender, f.attacker] = pair;
  f.round = 0;
  f.at = 0;
  f.order = turnOrder(s, f, true);
  f.retreating = {};
  f.kills = {};
  f.fled = [];
  f.start = Object.fromEntries(pair.map((o) => [o, units(s, f, o).length]));
  f.report = s.battles.length;
  s.battles.push({
    round: s.round,
    q: f.q,
    r: f.r,
    sides: pair.map((owner) => ({ owner, ships: units(s, f, owner).map((u) => ({ id: u.ship.id, owner, kind: shipKind(u.ship), hull: u.stats.hull, ...(u.damage ? { damage: u.damage } : {}) })) })),
    events: f.order.length ? [{ kind: 'missiles' }] : [],
    winner: null,
    live: true,
    reputationDraws: {},
  });
}

function closeBattle(s: GameState, f: Fight): void {
  const report = reportOf(s, f);
  const left = [f.defender, f.attacker].filter((o) => units(s, f, o).length > 0);
  report.winner = left.length === 1 ? left[0]! : null;
  delete report.live;
  for (const o of [f.defender, f.attacker]) {
    if (isNpc(o)) continue;
    const bonus = speciesOf(s.players.find((p) => p.id === o)).reputationBonus;
    // Running away with every ship earns nothing for showing up.
    const part = f.fled.includes(o) ? 0 : 1;
    f.draws[o] = Math.min(REPUTATION_MAX_DRAW + bonus, (f.draws[o] ?? 0) + part + bonus + (f.kills[o] ?? 0));
    report.reputationDraws[o] = f.draws[o];
  }
  s.log.push({ round: s.round, text: `Battle: ${ownerName(s, f.attacker)} attacked ${ownerName(s, f.defender)}; ${report.winner ? `${ownerName(s, report.winner)} won` : 'nobody was left'}.` });
  openBattle(s, f);
}

/** Ships of one type leave for a neighbouring sector. */
function leave(s: GameState, f: Fight, owner: string, moving: Ship[], to: Hex): void {
  const ids = moving.map((x) => x.id);
  for (const ship of moving) Object.assign(ship, { q: to.q, r: to.r, since: s.version + 1 });
  if (units(s, f, owner).length === 0) f.fled.push(owner);
  reportOf(s, f).events.push({ kind: 'retreat', owner, ships: ids, q: to.q, r: to.r });
  s.log.push({ round: s.round, text: `${ownerName(s, owner)} retreated ${ids.length === 1 ? 'a ship' : `${ids.length} ships`} from a ${sectorAt(s, f)?.vp ?? 0} VP sector.` });
}

/** Ships a die could hit. Every one of them is a legal target. */
export function dieTargets(s: Field, f: Fight, die: BattleDie, owner: string): string[] {
  return targetsFor(units(s, f, foeOf(f, owner)), die, shipsAt(s, f).find((x) => x.id === die.shooter), s).map((u) => u.ship.id);
}

function targetsFor(enemies: Unit[], die: BattleDie, shooter: Ship | undefined, s: Field): Unit[] {
  const computer = shooter ? shipStats(s, shooter).computer : 0;
  return enemies.filter((e) => e.alive && isHit(die.roll, computer, e.stats.shield));
}

/** The lowest roll that hits a ship with this shield (a 1 never does, a 6 always). */
export function hitsOn(computer: number, shield: number): number {
  return Math.min(6, Math.max(2, 6 - computer + shield));
}

/** Where a player's orders would send the dice they are holding: a starting point for aiming by hand. */
export function suggestTargets(s: Field, f: Fight): (string | null)[] {
  const w = f.waiting;
  if (w?.step !== 'assign') return [];
  const enemies = units(s, f, foeOf(f, w.playerId));
  const mode = ordersOf(s.players.find((p) => p.id === w.playerId)).target;
  return w.dice.map((die) => {
    const shooter = s.ships.find((x) => x.id === die.shooter);
    const computer = shooter ? shipStats(s, shooter).computer : 0;
    // Once everything it can hit is as good as gone, any legal target will do.
    const target = chooseTarget(enemies, die.roll, computer, die.damage, mode) ?? targetsFor(units(s, f, foeOf(f, w.playerId)), die, shooter, s)[0];
    if (!target) return null;
    target.damage += die.damage;
    if (target.damage > target.stats.hull) target.alive = false;
    return target.ship.id;
  });
}

/** Roll every die of one ship type together. */
function rollGroup(s: GameState, f: Fight, owner: string, kind: string, weapon: 'missiles' | 'cannons'): BattleDie[] {
  const splits = !!s.players.find((p) => p.id === owner)?.techs.includes('beam-splitter');
  const dice: BattleDie[] = [];
  let n = 0;
  for (const u of units(s, f, owner).filter((x) => shipKind(x.ship) === kind)) {
    for (const damage of u.stats[weapon]) {
      const die = { shooter: u.ship.id, die: n++, roll: roll(s), damage };
      // With a Beam Splitter, each point of a Disruptor's damage can go somewhere else.
      if (splits && weapon === 'cannons' && damage === 4) for (let i = 0; i < 4; i++) dice.push({ ...die, damage: 1 });
      else dice.push(die);
    }
  }
  return dice;
}

/** Deal the dice out: to `targets` as chosen, or following the owner's orders. */
function applyDice(s: GameState, f: Fight, owner: string, dice: BattleDie[], targets: (string | null)[] | null): void {
  const report = reportOf(s, f);
  const enemies = units(s, f, foeOf(f, owner));
  const mode = isNpc(owner) ? DEFAULT_ORDERS.target : ordersOf(s.players.find((p) => p.id === owner)).target;
  const lost = new Set<string>();
  dice.forEach((die, i) => {
    const shooter = s.ships.find((x) => x.id === die.shooter);
    const computer = shooter ? shipStats(s, shooter).computer : 0;
    const target = targets ? enemies.find((e) => e.ship.id === targets[i]) : chooseTarget(enemies, die.roll, computer, die.damage, mode);
    let destroyed = false;
    if (target) {
      target.damage += die.damage;
      f.damage[target.ship.id] = target.damage;
      if (target.alive && target.damage > target.stats.hull) {
        target.alive = false;
        destroyed = true;
        lost.add(target.ship.id);
        f.kills[owner] = (f.kills[owner] ?? 0) + bounty(target.ship);
      }
    } else if (!targets && !enemies.some((e) => e.alive)) {
      // Nothing left to shoot at.
      return;
    }
    const last = report.events[report.events.length - 1];
    if (last?.kind === 'shot' && last.shooter === die.shooter && last.die === die.die && last.target === (target?.ship.id ?? null)) {
      last.damage += target ? die.damage : 0;
      last.destroyed ||= destroyed;
      return;
    }
    report.events.push({ kind: 'shot', shooter: die.shooter, target: target?.ship.id ?? null, roll: die.roll, damage: die.damage, hit: !!target, destroyed, die: die.die });
  });
  s.ships = s.ships.filter((x) => !lost.has(x.id));
}

/** Fire with one ship type; stop for its owner if a die could hit more than one ship. */
function fire(s: GameState, f: Fight, owner: string, kind: string, weapon: 'missiles' | 'cannons'): void {
  const dice = rollGroup(s, f, owner, kind, weapon);
  const enemies = units(s, f, foeOf(f, owner));
  const choice = dice.some((d) => targetsFor(enemies, d, s.ships.find((x) => x.id === d.shooter), s).length > 1);
  if (choice && !onOrders(s, owner, f)) {
    f.waiting = { playerId: owner, step: 'assign', kind, dice };
    return;
  }
  applyDice(s, f, owner, dice, null);
  f.at++;
}

/** What someone's orders say when one of their ship types acts: where to retreat to, or null to attack. */
function orderedRetreat(s: GameState, f: Fight, owner: string): Hex | null {
  if (isNpc(owner)) return null;
  const mine = units(s, f, owner);
  const theirs = units(s, f, foeOf(f, owner));
  const rule = ordersOf(s.players.find((p) => p.id === owner)).retreat;
  const losing = rule === 'firstLoss' ? mine.length < (f.start[owner] ?? 0) : rule === 'outgunned' ? sidePower(mine, theirs) * 2 < sidePower(theirs, mine) : false;
  return losing ? (retreatOptions(s, f, owner)[0] ?? null) : null;
}

/** Neither side can finish it: the attacker has to leave, or loses the ships. */
function stalemate(s: GameState, f: Fight): void {
  const mine = units(s, f, f.attacker);
  const mobile = mine.filter((u) => u.stats.move > 0).map((u) => u.ship);
  const to = retreatOptions(s, f, f.attacker)[0];
  if (to && mobile.length) leave(s, f, f.attacker, mobile, to);
  const stuck = new Set(units(s, f, f.attacker).map((u) => u.ship.id));
  if (stuck.size === 0) return;
  s.ships = s.ships.filter((x) => !stuck.has(x.id));
  s.log.push({ round: s.round, text: `${ownerName(s, f.attacker)} could neither win nor retreat, and lost the ships there.` });
}

/** Play one sector on until someone has to decide, or it is over. */
function runFight(s: GameState, f: Fight): void {
  // Someone who was being waited for may have handed the battle to their orders.
  if (f.waiting && onOrders(s, f.waiting.playerId, f)) {
    const w = f.waiting;
    f.waiting = null;
    if (w.step === 'assign') {
      applyDice(s, f, w.playerId, w.dice, null);
      f.at++;
    }
  }
  while (!f.done && !f.waiting) {
    const alive = (o: string) => units(s, f, o).length > 0;
    if (!alive(f.defender) || !alive(f.attacker)) {
      closeBattle(s, f);
      continue;
    }
    const turn = f.order[f.at];
    if (!turn) {
      if (f.round > 0) {
        for (const o of [f.defender, f.attacker]) for (const u of units(s, f, o)) if (u.stats.repair && u.damage) f.damage[u.ship.id] = Math.max(0, u.damage - u.stats.repair);
      }
      const armed = [f.defender, f.attacker].some((o) => units(s, f, o).some((u) => u.stats.cannons.length > 0));
      if (!armed || f.round >= MAX_ROUNDS) {
        stalemate(s, f);
        continue;
      }
      f.round++;
      f.at = 0;
      f.order = turnOrder(s, f, false);
      reportOf(s, f).events.push({ kind: 'round', n: f.round });
      continue;
    }
    const { owner, kind } = turn;
    const mine = units(s, f, owner).filter((u) => shipKind(u.ship) === kind);
    if (mine.length === 0) {
      f.at++;
      continue;
    }
    if (f.round === 0) {
      fire(s, f, owner, kind, 'missiles');
      continue;
    }
    // Ships already on their way out leave now, if the way is still open.
    const key = groupKey(owner, kind);
    const heading = f.retreating[key];
    if (heading) {
      delete f.retreating[key];
      if (retreatOptions(s, f, owner).some((x) => same(x, heading))) {
        leave(s, f, owner, mine.map((u) => u.ship), heading);
        f.at++;
        continue;
      }
    }
    const canLeave = mine[0]!.stats.move > 0;
    if (onOrders(s, owner, f)) {
      const to = canLeave ? orderedRetreat(s, f, owner) : null;
      if (to) startRetreat(s, f, owner, kind, to);
      else fire(s, f, owner, kind, 'cannons');
      continue;
    }
    if (mine[0]!.stats.cannons.length === 0 && (!canLeave || retreatOptions(s, f, owner).length === 0)) {
      f.at++;
      continue;
    }
    f.waiting = { playerId: owner, step: 'activate', kind };
  }
}

function startRetreat(s: GameState, f: Fight, owner: string, kind: string, to: Hex): void {
  f.retreating[groupKey(owner, kind)] = { q: to.q, r: to.r };
  reportOf(s, f).events.push({ kind: 'leaving', owner, ships: units(s, f, owner).filter((u) => shipKind(u.ship) === kind).map((u) => u.ship.id) });
  f.at++;
}

// ---- After the battles ----------------------------------------------------------------

/** The one player whose ships hold a sector, counting out Ancients that are their friends. */
function holder(s: GameState, sec: Sector): Player | null {
  const all = [...new Set(shipsAt(s, sec).map((x) => x.owner))];
  const people = all.filter((o) => !isNpc(o));
  if (people.length !== 1 || all.some((o) => isNpc(o) && !friendly(s, people[0]!, o))) return null;
  return s.players.find((p) => p.id === people[0]) ?? null;
}

function destroyCubes(s: GameState, sec: Sector, planets: number[]): void {
  const defender = s.players.find((p) => p.id === sec.owner);
  if (!defender) return;
  // Destroyed cubes only come back at the end of the round, after production.
  const grave = (defender.graveyard ??= { money: 0, science: 0, materials: 0 });
  for (const i of planets) {
    const planet = sec.planets[i];
    if (!planet?.cube) continue;
    grave[planet.cube] += 1;
    planet.cube = null;
  }
}

const settled = (sec: Sector) => sec.planets.flatMap((p, i) => (p.cube ? [i] : []));

/** Every ship alone in a rival's sector attacks its population once. */
function openBombardment(s: GameState, c: CombatState): void {
  for (const sec of s.sectors) {
    const invader = holder(s, sec);
    const defender = s.players.find((p) => p.id === sec.owner);
    if (!invader || !defender || defender.id === invader.id || friendly(s, invader.id, defender.id)) continue;
    const cubes = settled(sec);
    const dice = shipsAt(s, sec).filter((x) => x.owner === invader.id).flatMap((x) => shipStats(s, x).cannons.map((damage) => ({ damage, computer: shipStats(s, x).computer })));
    const neutron = speciesOf(defender).fragile || (invader.techs.includes('neutron-bombs') && !defender.techs.includes('bomb-shelters'));
    // Every point of damage destroys a cube.
    const hits = dice.length && neutron ? cubes.length : cubes.length ? dice.reduce((n, d) => n + (isHit(roll(s), d.computer, 0) ? d.damage : 0), 0) : 0;
    const kinds = new Set(cubes.map((i) => sec.planets[i]!.cube));
    if (hits > 0 && hits < cubes.length && kinds.size > 1 && !onOrders(s, invader.id)) {
      c.choices.push({ q: sec.q, r: sec.r, playerId: invader.id, kind: 'bombard', hits });
    } else {
      destroyCubes(s, sec, cubes.slice(0, hits));
    }
    c.bombed.push({ q: sec.q, r: sec.r, playerId: invader.id, cubes: cubes.length });
  }
}

function closeBombardment(s: GameState, c: CombatState): void {
  for (const b of c.bombed) {
    const sec = sectorAt(s, b)!;
    const defender = s.players.find((p) => p.id === sec.owner)!;
    const left = settled(sec).length;
    if (left === 0) {
      sec.owner = null;
      defender.discsOnTrack += 1;
      s.log.push({ round: s.round, text: `${ownerName(s, b.playerId)} wiped out ${defender.name}'s population and the sector is lost.` });
    } else if (left < b.cubes) {
      s.log.push({ round: s.round, text: `${ownerName(s, b.playerId)} destroyed ${b.cubes - left} of ${defender.name}'s population cubes.` });
    }
  }
}

/** Ships alone in a sector nobody controls may take it. */
function openClaims(s: GameState, c: CombatState): void {
  for (const sec of s.sectors) {
    if (sec.owner) continue;
    const p = holder(s, sec);
    if (!p || p.discsOnTrack <= 0) continue;
    if (!onOrders(s, p.id)) c.choices.push({ q: sec.q, r: sec.r, playerId: p.id, kind: 'claim' });
    else if (ordersOf(p).claim) takeSector(s, sec, p);
  }
}

function takeSector(s: GameState, sec: Sector, p: Player): void {
  sec.owner = p.id;
  p.discsOnTrack -= 1;
  s.log.push({ round: s.round, text: `${p.name} took control of a ${sec.vp} VP sector after the fighting.` });
}

/** Choices that someone's orders can make by now. */
function settleChoices(s: GameState, c: CombatState): void {
  c.choices = c.choices.filter((x) => {
    const p = s.players.find((y) => y.id === x.playerId)!;
    const sec = sectorAt(s, x)!;
    if (x.kind === 'claim' && p.discsOnTrack <= 0) return false;
    if (!onOrders(s, x.playerId)) return true;
    if (x.kind === 'bombard') destroyCubes(s, sec, settled(sec).slice(0, x.hits));
    else if (ordersOf(p).claim) takeSector(s, sec, p);
    return false;
  });
}

// ---- The phase --------------------------------------------------------------------------

export function startCombat(s: GameState, auto = false): void {
  s.battles = [];
  s.combat = { stage: 'battles', fights: [], choices: [], bombed: [], ...(auto ? { auto } : {}) };
  for (const sec of contestedSectors(s).sort((a, b) => b.vp - a.vp)) {
    const f: Fight = { q: sec.q, r: sec.r, defender: '', attacker: '', report: 0, round: 0, order: [], at: 0, waiting: null, retreating: {}, damage: {}, kills: {}, fled: [], start: {}, draws: {}, auto: [], done: false };
    openBattle(s, f);
    s.combat.fights.push(f);
  }
}

/** Carry the phase on as far as it goes without asking anyone. True once it is over. */
export function advanceCombat(s: GameState): boolean {
  const c = s.combat;
  if (!c) return true;
  if (c.stage === 'battles') {
    for (const f of c.fights) runFight(s, f);
    if (c.fights.some((f) => !f.done)) return false;
    for (const f of c.fights) {
      for (const [pid, n] of Object.entries(f.draws)) {
        const p = s.players.find((x) => x.id === pid);
        if (p && n > 0) drawReputation(s, p, n);
      }
    }
    c.stage = 'bombard';
    openBombardment(s, c);
  }
  if (c.stage === 'bombard') {
    settleChoices(s, c);
    if (c.choices.length) return false;
    closeBombardment(s, c);
    c.stage = 'claim';
    openClaims(s, c);
  }
  settleChoices(s, c);
  if (c.choices.length) return false;
  s.combat = null;
  return true;
}

/** The whole phase in one go, with everyone on their orders. */
export function runCombatPhase(s: GameState): void {
  if (s.edition === 1) return classicCombatPhase(s);
  startCombat(s, true);
  advanceCombat(s);
}

/** Who the combat phase is waiting for. */
export function combatWaiting(s: Partial<Pick<GameState, 'combat'>>): string[] {
  const c = s.combat;
  if (!c) return [];
  return [...new Set([...c.fights.flatMap((f) => (f.waiting ? [f.waiting.playerId] : [])), ...c.choices.map((x) => x.playerId)])];
}

// ---- Moves --------------------------------------------------------------------------------

function myFight(s: GameState, playerId: string, at: Hex, step?: 'activate' | 'assign'): Fight | string {
  const f = s.combat?.fights.find((x) => same(x, at) && !x.done);
  if (!f) return 'There is no battle there.';
  if (f.defender !== playerId && f.attacker !== playerId) return 'You are not in this battle.';
  if (step && (f.waiting?.playerId !== playerId || f.waiting.step !== step)) return 'It is not your turn in this battle.';
  return f;
}

export function battleAttack(s: GameState, playerId: string, at: Hex): string | null {
  const f = myFight(s, playerId, at, 'activate');
  if (typeof f === 'string') return f;
  const { kind } = f.waiting!;
  f.waiting = null;
  fire(s, f, playerId, kind, 'cannons');
  return null;
}

export function battleRetreat(s: GameState, playerId: string, at: Hex, to: Hex): string | null {
  const f = myFight(s, playerId, at, 'activate');
  if (typeof f === 'string') return f;
  const { kind } = f.waiting!;
  if (units(s, f, playerId).some((u) => shipKind(u.ship) === kind && u.stats.move <= 0)) return "Those ships can't move.";
  if (!retreatOptions(s, f, playerId).some((x) => same(x, to))) return 'You can only retreat to a connected sector of yours without enemy ships.';
  f.waiting = null;
  startRetreat(s, f, playerId, kind, to);
  return null;
}

export function battleAssign(s: GameState, playerId: string, at: Hex, targets: (string | null)[]): string | null {
  const f = myFight(s, playerId, at, 'assign');
  if (typeof f === 'string') return f;
  const w = f.waiting!;
  if (w.step !== 'assign') return 'It is not your turn in this battle.';
  if (!Array.isArray(targets) || targets.length !== w.dice.length) return 'Choose a target for every die.';
  for (const [i, die] of w.dice.entries()) {
    const options = dieTargets(s, f, die, playerId);
    const t = targets[i] ?? null;
    if (options.length ? !t || !options.includes(t) : t !== null) return options.length ? 'That die has to hit a ship it can hit.' : 'That die misses.';
  }
  f.waiting = null;
  applyDice(s, f, playerId, w.dice, targets);
  f.at++;
  return null;
}

/** Leave the rest of this battle to your standing orders. */
export function battleAuto(s: GameState, playerId: string, at: Hex): string | null {
  const f = myFight(s, playerId, at);
  if (typeof f === 'string') return f;
  if (!f.auto.includes(playerId)) f.auto.push(playerId);
  return null;
}

function myChoice(s: GameState, playerId: string, at: Hex, kind: CombatChoice['kind']): CombatChoice | undefined {
  return s.combat?.choices.find((x) => x.playerId === playerId && x.kind === kind && same(x, at));
}

export function bombard(s: GameState, playerId: string, at: Hex, planets: number[]): string | null {
  const c = myChoice(s, playerId, at, 'bombard');
  if (!c || c.kind !== 'bombard') return 'You have no population to attack there.';
  const sec = sectorAt(s, at)!;
  const cubes = settled(sec);
  if (!Array.isArray(planets) || new Set(planets).size !== planets.length || planets.length !== c.hits || planets.some((i) => !cubes.includes(i))) return `Choose ${c.hits} population cube${c.hits === 1 ? '' : 's'}.`;
  destroyCubes(s, sec, planets);
  s.combat!.choices = s.combat!.choices.filter((x) => x !== c);
  return null;
}

export function claimSector(s: GameState, playerId: string, at: Hex, take: boolean): string | null {
  const c = myChoice(s, playerId, at, 'claim');
  if (!c) return 'You have no sector to take there.';
  const p = s.players.find((x) => x.id === playerId)!;
  if (take) {
    if (p.discsOnTrack <= 0) return 'You have no influence discs left.';
    takeSector(s, sectorAt(s, at)!, p);
  }
  s.combat!.choices = s.combat!.choices.filter((x) => x !== c);
  return null;
}
