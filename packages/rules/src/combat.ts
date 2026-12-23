import { connectedNeighbors, friendly, shipsAt } from './map.js';
import { speciesOf } from './species.js';
import { nextRandom, shuffle } from './rng.js';
import { NO_STATS, NPC_STATS, SHIP_CLASSES, npcStats, blueprintStats, isNpc, type ShipStats } from './ships.js';
import type { BattleEvent, BattleReport, BattleShip, CombatOrders, GameState, Player, Sector, Ship } from './types.js';

export const DEFAULT_ORDERS: CombatOrders = { target: 'smart', retreat: 'never', claim: true };

export function ordersOf(p: Pick<Player, 'orders'> | undefined): CombatOrders {
  return { ...DEFAULT_ORDERS, ...p?.orders };
}

/** At most this many reputation tiles kept per player. */
export const REPUTATION_SLOTS = 4;
/** At most this many reputation tiles drawn after one battle. */
export const REPUTATION_MAX_DRAW = 5;
/** VP values in the reputation bag. */
export const REPUTATION_TILES: number[] = [
  ...Array<number>(12).fill(1),
  ...Array<number>(10).fill(2),
  ...Array<number>(7).fill(3),
  ...Array<number>(4).fill(4),
];

const MAX_ENGAGEMENT_ROUNDS = 40;

/** How much a ship is worth to shoot first: bigger ships draw fire. */
const KIND_VALUE: Record<string, number> = { interceptor: 1, starbase: 1, ancient: 1, cruiser: 2, guardian: 2, dreadnought: 3, gcds: 4 };

export function shipStats(s: GameState, ship: Ship): ShipStats {
  if (isNpc(ship.owner)) return npcStats(ship.owner, s.edition);
  const p = s.players.find((x) => x.id === ship.owner);
  if (!p || !ship.type) return NO_STATS;
  return blueprintStats(ship.type, p.blueprints[ship.type], p);
}

export function shipKind(ship: Ship): string {
  return ship.type ?? ship.owner;
}

/** Who must fight where: sectors holding ships of two or more owners. */
export function contestedSectors(s: GameState): Sector[] {
  return s.sectors.filter((sec) => {
    const owners = [...new Set(shipsAt(s, sec).map((x) => x.owner))];
    return owners.some((a) => owners.some((b) => !friendly(s, a, b)));
  });
}

function roll(s: GameState): number {
  const r = nextRandom(s.rngSeed);
  s.rngSeed = r.seed;
  return Math.floor(r.value * 6) + 1;
}

interface Unit {
  ship: Ship;
  stats: ShipStats;
  damage: number;
  side: 0 | 1;
  alive: boolean;
}

/** A shot hits on a 6, never on a 1, otherwise when roll + computer − shield reaches 6. */
export function isHit(rollValue: number, computer: number, shield: number): boolean {
  if (rollValue === 6) return true;
  if (rollValue === 1) return false;
  return rollValue + computer - shield >= 6;
}

/**
 * Pick a target, following the shooter's standing orders (NPCs play smart):
 * - smart: finish off the most valuable ship this shot destroys; otherwise keep hitting
 *   the most valuable ship it can hit, most damaged first.
 * - weakest: the ship closest to destruction, to thin out the enemy's numbers.
 * - biggest: always the most valuable ship it can hit.
 */
function chooseTarget(enemies: Unit[], rollValue: number, computer: number, damage: number, mode: CombatOrders['target'] = 'smart'): Unit | null {
  const hittable = enemies.filter((e) => e.alive && isHit(rollValue, computer, e.stats.shield));
  if (hittable.length === 0) return null;
  const value = (u: Unit) => KIND_VALUE[shipKind(u.ship)] ?? 1;
  const left = (u: Unit) => u.stats.hull + 1 - u.damage;
  if (mode === 'weakest') return [...hittable].sort((a, b) => left(a) - left(b) || value(b) - value(a))[0] ?? null;
  if (mode === 'biggest') return [...hittable].sort((a, b) => value(b) - value(a) || b.damage - a.damage)[0] ?? null;
  const kills = hittable.filter((e) => e.damage + damage > e.stats.hull);
  const pool = kills.length > 0 ? kills : hittable;
  return [...pool].sort((a, b) => value(b) - value(a) || b.damage - a.damage)[0] ?? null;
}

/** Expected damage a side deals per round, times how much punishment it can still take. */
function sidePower(units: Unit[], foes: Unit[]): number {
  const shield = foes.length ? foes.reduce((a, u) => a + u.stats.shield, 0) / foes.length : 0;
  return units.reduce((sum, u) => {
    const chance = Math.min(5, Math.max(1, 1 + u.stats.computer - shield)) / 6;
    return sum + u.stats.cannons.reduce((a, d) => a + d, 0) * chance * (u.stats.hull + 1 - u.damage);
  }, 0);
}

/** A neighbouring sector a player can pull back to: theirs, connected, and free of enemies. */
function retreatTarget(s: GameState, sector: Sector, owner: string): Sector | null {
  return (
    connectedNeighbors(s, sector)
      .filter((n) => n.owner === owner && shipsAt(s, n).every((x) => friendly(s, owner, x.owner)))
      .sort((a, b) => b.vp - a.vp)[0] ?? null
  );
}

/**
 * Fight one battle between two owners in a sector. Ships fire in initiative order
 * (the defender wins ties) until one side is gone, or neither can hurt the other.
 * Mutates `s.ships` and the random seed; returns the report and who destroyed what.
 */
function fight(s: GameState, sector: Sector, defender: string, attacker: string): { report: BattleReport; kills: Record<string, number>; fled: string[] } {
  const here = shipsAt(s, sector);
  const units: Unit[] = here
    .filter((x) => x.owner === defender || x.owner === attacker)
    .map((ship) => ({ ship, stats: shipStats(s, ship), damage: 0, side: ship.owner === defender ? 0 : 1, alive: true }));
  const toBattleShip = (u: Unit): BattleShip => ({ id: u.ship.id, owner: u.ship.owner, kind: shipKind(u.ship), hull: u.stats.hull });
  const report: BattleReport = {
    round: s.round,
    q: sector.q,
    r: sector.r,
    sides: [
      { owner: defender, ships: units.filter((u) => u.side === 0).map(toBattleShip) },
      { owner: attacker, ships: units.filter((u) => u.side === 1).map(toBattleShip) },
    ],
    events: [],
    winner: null,
    reputationDraws: {},
  };
  const kills: Record<string, number> = { [defender]: 0, [attacker]: 0 };
  const events: BattleEvent[] = report.events;
  const sideAlive = (side: 0 | 1) => units.some((u) => u.side === side && u.alive);
  const armed = (side: 0 | 1) => units.some((u) => u.side === side && u.alive && u.stats.cannons.length > 0);
  /** Owners whose last ships left the battle. */
  const fled: string[] = [];
  // Higher initiative first; the defender wins ties; bigger ships before smaller ones.
  const order = [...units].sort(
    (a, b) =>
      b.stats.initiative - a.stats.initiative ||
      a.side - b.side ||
      (KIND_VALUE[shipKind(b.ship)] ?? 0) - (KIND_VALUE[shipKind(a.ship)] ?? 0),
  );

  const orders = (owner: string) => (isNpc(owner) ? DEFAULT_ORDERS : ordersOf(s.players.find((p) => p.id === owner)));
  const retreated = new Set<string>();
  const startCount = [units.filter((u) => u.side === 0).length, units.filter((u) => u.side === 1).length];

  const splitter = (owner: string) => !!s.players.find((p) => p.id === owner)?.techs.includes('beam-splitter');
  /** One die. A Disruptor's damage may be spread over several ships with a Beam Splitter. */
  const shoot = (shooter: Unit, damage: number) => {
    const enemies = units.filter((u) => u.side !== shooter.side);
    const r = roll(s);
    let left = damage;
    do {
      const target = chooseTarget(enemies, r, shooter.stats.computer, left, orders(shooter.ship.owner).target);
      const dealt = target && damage === 4 && splitter(shooter.ship.owner) ? Math.min(left, target.stats.hull + 1 - target.damage) : left;
      left -= dealt;
      let destroyed = false;
      if (target) {
        target.damage += dealt;
        if (target.damage > target.stats.hull) {
          target.alive = false;
          destroyed = true;
          kills[shooter.ship.owner] = (kills[shooter.ship.owner] ?? 0) + bounty(target.ship);
        }
      }
      events.push({ kind: 'shot', shooter: shooter.ship.id, target: target?.ship.id ?? null, roll: r, damage: dealt, hit: !!target, destroyed });
      if (!target) break;
    } while (left > 0 && enemies.some((e) => e.alive));
  };
  /** Pull one side's survivors out to a neighbouring sector of theirs, if there is one. */
  const pullOut = (side: 0 | 1): boolean => {
    const owner = side === 0 ? defender : attacker;
    const mine = units.filter((u) => u.side === side && u.alive);
    // Starbases can't leave.
    const mobile = mine.filter((u) => u.stats.move > 0);
    const to = mobile.length ? retreatTarget(s, sector, owner) : null;
    if (!to) return false;
    for (const u of mobile) {
      u.alive = false;
      retreated.add(u.ship.id);
      u.ship.q = to.q;
      u.ship.r = to.r;
    }
    if (mobile.length === mine.length) fled.push(owner);
    events.push({ kind: 'retreat', owner, ships: mobile.map((u) => u.ship.id), q: to.q, r: to.r });
    s.log.push({ round: s.round, text: `${ownerName(s, owner)} retreated ${mobile.length === 1 ? 'a ship' : `${mobile.length} ships`} from a ${sector.vp} VP sector.` });
    return true;
  };

  if (units.some((u) => u.stats.missiles.length > 0)) {
    events.push({ kind: 'missiles' });
    for (const shooter of order) {
      if (!shooter.alive) continue;
      for (const damage of shooter.stats.missiles) if (sideAlive(shooter.side === 0 ? 1 : 0)) shoot(shooter, damage);
    }
  }
  for (let n = 1; n <= MAX_ENGAGEMENT_ROUNDS && sideAlive(0) && sideAlive(1); n++) {
    if (!armed(0) && !armed(1)) break;
    events.push({ kind: 'round', n });
    for (const shooter of order) {
      if (!shooter.alive) continue;
      for (const damage of shooter.stats.cannons) if (sideAlive(shooter.side === 0 ? 1 : 0)) shoot(shooter, damage);
    }
    for (const u of units) if (u.alive && u.stats.repair) u.damage = Math.max(0, u.damage - u.stats.repair);
    // After each round, a player whose orders say so pulls their survivors out.
    for (const side of [0, 1] as const) {
      const owner = side === 0 ? defender : attacker;
      if (isNpc(owner) || !sideAlive(side) || !sideAlive(side === 0 ? 1 : 0)) continue;
      const mine = units.filter((u) => u.side === side && u.alive);
      const theirs = units.filter((u) => u.side !== side && u.alive);
      const rule = orders(owner).retreat;
      const losing = rule === 'firstLoss' ? mine.length < startCount[side]! : rule === 'outgunned' ? sidePower(mine, theirs) * 2 < sidePower(theirs, mine) : false;
      if (losing) pullOut(side);
    }
  }
  // Nobody can finish it: the attacker has to leave, or loses the ships.
  if (s.edition !== 1 && sideAlive(0) && sideAlive(1) && !isNpc(attacker) && !pullOut(1)) {
    for (const u of units) if (u.side === 1) u.alive = false;
    s.log.push({ round: s.round, text: `${ownerName(s, attacker)} could neither win nor retreat, and lost the ships there.` });
  }

  const dead = new Set(units.filter((u) => !u.alive && !retreated.has(u.ship.id)).map((u) => u.ship.id));
  s.ships = s.ships.filter((x) => !dead.has(x.id));
  report.winner = sideAlive(0) && !sideAlive(1) ? defender : sideAlive(1) && !sideAlive(0) ? attacker : null;
  return { report, kills, fled };
}

function bounty(ship: Ship): number {
  if (isNpc(ship.owner)) return NPC_STATS[ship.owner].bounty;
  return ship.type ? SHIP_CLASSES[ship.type].bounty : 1;
}

function ownerName(s: GameState, owner: string): string {
  if (isNpc(owner)) return NPC_STATS[owner].name + 's';
  return s.players.find((p) => p.id === owner)?.name ?? 'Someone';
}

/** Draw reputation tiles and keep the best one; the rest go back into the bag. */
/** Spaces left for reputation tiles, counting the ones ambassadors sit on. */
export function reputationRoom(p: Pick<Player, 'species' | 'ambassadors'>): number {
  const sp = speciesOf(p);
  return sp.reputationSlots - Math.max(0, (p.ambassadors?.length ?? 0) - sp.ambassadorSlots);
}

function drawReputation(s: GameState, p: Player, count: number): void {
  const drawn = s.reputationBag.splice(0, Math.min(count, s.reputationBag.length)).sort((a, b) => b - a);
  if (drawn.length === 0) return;
  const best = drawn[0]!;
  const returned = drawn.slice(1);
  // Ambassadors share the reputation track.
  if (p.reputation.length < reputationRoom(p)) {
    p.reputation.push(best);
  } else {
    const lowest = p.reputation.length ? Math.min(...p.reputation) : Infinity;
    if (best > lowest) {
      p.reputation.splice(p.reputation.indexOf(lowest), 1, best);
      returned.push(lowest);
    } else {
      returned.push(best);
    }
  }
  p.reputation.sort((a, b) => b - a);
  const reshuffled = shuffle([...s.reputationBag, ...returned], s.rngSeed);
  s.reputationBag = reshuffled.items;
  s.rngSeed = reshuffled.seed;
}

/**
 * The combat phase, after everyone has passed: every contested sector fights it out,
 * then ships alone in an enemy sector bomb its population, and a lone player may take
 * control of an empty sector their ships hold. All automatic, so nobody waits.
 */
export function runCombatPhase(s: GameState): void {
  s.battles = [];
  // Inner rings first, like the board game resolves sectors in descending order.
  const contested = contestedSectors(s).sort((a, b) => b.vp - a.vp);
  for (const sector of contested) {
    let owners = [...new Set(shipsAt(s, sector).map((x) => x.owner))];
    const drawsBy: Record<string, number> = {};
    while (owners.length >= 2) {
      // The sector's owner (or its guards) defends; the most recent arrival attacks first.
      // Allies (Ancients and their heirs) never fight each other.
      const enemiesOf = (o: string) => owners.filter((x) => !friendly(s, o, x));
      const npc = owners.find((o) => isNpc(o) && enemiesOf(o).length > 0);
      const first = owners.find((o) => o === sector.owner && enemiesOf(o).length > 0) ?? npc ?? owners.find((o) => enemiesOf(o).length > 0);
      if (!first) break;
      const defender = first;
      const newest = (o: string) => Math.max(...shipsAt(s, sector).filter((x) => x.owner === o).map((x) => Number(x.id.slice(1)) || 0));
      const attacker = enemiesOf(defender).sort((a, b) => newest(b) - newest(a))[0]!;
      const { report, kills, fled } = fight(s, sector, defender, attacker);
      for (const o of [defender, attacker]) {
        if (isNpc(o)) continue;
        const bonus = speciesOf(s.players.find((p) => p.id === o)).reputationBonus;
        drawsBy[o] = Math.min(REPUTATION_MAX_DRAW + bonus, (drawsBy[o] ?? 0) + (s.edition !== 1 && fled.includes(o) ? 0 : 1) + bonus + (kills[o] ?? 0));
        // Running away with every ship earns nothing for showing up.
      }
      report.reputationDraws = Object.fromEntries([defender, attacker].filter((o) => !isNpc(o)).map((o) => [o, drawsBy[o] ?? 0]));
      s.battles.push(report);
      const result = report.winner ? `${ownerName(s, report.winner)} won` : 'nobody could finish the fight';
      s.log.push({ round: s.round, text: `Battle: ${ownerName(s, attacker)} attacked ${ownerName(s, defender)}; ${result}.` });
      owners = [...new Set(shipsAt(s, sector).map((x) => x.owner))];
      if (!report.winner) break;
    }
    for (const [pid, n] of Object.entries(drawsBy)) {
      const p = s.players.find((x) => x.id === pid);
      if (p && n > 0) drawReputation(s, p, n);
    }
  }

  // Ships left alone in someone else's sector bomb its population.
  for (const sector of s.sectors) {
    const owners = [...new Set(shipsAt(s, sector).map((x) => x.owner))].filter((o) => !isNpc(o) || !sector.owner || !friendly(s, sector.owner, o));
    if (owners.length !== 1) continue;
    const invader = owners[0]!;
    if (isNpc(invader) || !sector.owner || sector.owner === invader) continue;
    const defender = s.players.find((p) => p.id === sector.owner);
    if (!defender) continue;
    let destroyed = 0;
    const attackerPlayer = s.players.find((p) => p.id === invader);
    // Destroyed cubes only come back at the end of the round, after production.
    const grave = s.edition === 1 ? defender.populationOnTrack : (defender.graveyard ??= { money: 0, science: 0, materials: 0 });
    // Neutron Bombs (and fragile species): armed ships wipe out every cube, no rolls needed.
    const neutron = (speciesOf(defender).fragile || (!!attackerPlayer?.techs.includes('neutron-bombs') && !defender.techs.includes('bomb-shelters'))) && shipsAt(s, sector).some((x) => shipStats(s, x).cannons.length > 0);
    for (const planet of neutron ? sector.planets : []) {
      if (!planet.cube) continue;
      grave[planet.cube] += 1;
      planet.cube = null;
      destroyed++;
    }
    for (const ship of shipsAt(s, sector)) {
      const st = shipStats(s, ship);
      for (const damage of st.cannons) {
        if (!sector.planets.some((pl) => pl.cube)) break;
        if (!isHit(roll(s), st.computer, 0)) continue;
        // Every point of damage destroys a cube.
        for (let i = 0; i < (s.edition === 1 ? 1 : damage); i++) {
          const planet = sector.planets.find((pl) => pl.cube);
          if (!planet) break;
          grave[planet.cube!] += 1;
          planet.cube = null;
          destroyed++;
        }
      }
    }
    if (sector.planets.every((pl) => !pl.cube)) {
      sector.owner = null;
      defender.discsOnTrack += 1;
      s.log.push({ round: s.round, text: `${ownerName(s, invader)} wiped out ${defender.name}'s population and the sector is lost.` });
    } else if (destroyed > 0) {
      s.log.push({ round: s.round, text: `${ownerName(s, invader)} destroyed ${destroyed} of ${defender.name}'s population cubes.` });
    }
  }

  // A player alone in an uncontrolled sector takes it, if they have a disc to spare.
  for (const sector of s.sectors) {
    if (sector.owner) continue;
    const all = [...new Set(shipsAt(s, sector).map((x) => x.owner))];
    // Allied Ancients don't stand in the way.
    const owners = all.filter((o) => !isNpc(o) || !all.some((p) => !isNpc(p) && friendly(s, p, o)));
    if (owners.length !== 1 || isNpc(owners[0]!)) continue;
    const p = s.players.find((x) => x.id === owners[0]);
    if (!p || p.discsOnTrack <= 0 || !ordersOf(p).claim) continue;
    sector.owner = p.id;
    p.discsOnTrack -= 1;
    s.log.push({ round: s.round, text: `${p.name} took control of a ${sector.vp} VP sector after the fighting.` });
  }
}

export interface BattleForecast {
  /** Chance that `playerId` is the only side left. */
  win: number;
  /** Expected material cost of the ships `playerId` loses. */
  lost: number;
  /** Expected reputation draws. */
  draws: number;
}

/**
 * Play a battle out many times with made-up dice, to judge it before committing. The dice
 * come from `seed`, never from the game's own generator: using that one would reveal the
 * real rolls to come.
 */
export function forecastBattle(s: GameState, sector: Sector, ships: Ship[], playerId: string, runs = 24, seed = 1): BattleForecast {
  const out: BattleForecast = { win: 0, lost: 0, draws: 0 };
  const cost = (x: Ship) => (x.type ? SHIP_CLASSES[x.type].cost : 0);
  const start = ships.filter((x) => x.owner === playerId).reduce((a, x) => a + cost(x), 0);
  const bonus = speciesOf(s.players.find((p) => p.id === playerId)).reputationBonus;
  for (let i = 0; i < runs; i++) {
    const trial: GameState = { ...s, ships: ships.map((x) => ({ ...x })), log: [], rngSeed: (seed * 7919 + i * 104729 + 1) >>> 0 };
    let draws = 0;
    for (;;) {
      const mine = trial.ships.some((x) => x.owner === playerId && x.q === sector.q && x.r === sector.r);
      const foe = trial.ships.find((x) => x.q === sector.q && x.r === sector.r && !friendly(s, playerId, x.owner));
      if (!mine || !foe) {
        if (mine) out.win++;
        break;
      }
      const defending = sector.owner === playerId;
      const { report, kills, fled } = fight(trial, sector, defending ? playerId : foe.owner, defending ? foe.owner : playerId);
      draws = Math.min(REPUTATION_MAX_DRAW + bonus, draws + (fled.includes(playerId) ? 0 : 1) + bonus + (kills[playerId] ?? 0));
      if (!report.winner) break;
    }
    out.draws += draws;
    out.lost += start - trial.ships.filter((x) => x.owner === playerId).reduce((a, x) => a + cost(x), 0);
  }
  return { win: out.win / runs, lost: out.lost / runs, draws: out.draws / runs };
}
