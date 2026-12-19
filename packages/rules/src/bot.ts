/**
 * A simple computer player. `botMove` looks at the game from one player's seat and returns
 * the next move it wants to make, or null when it has nothing to do right now. Every move
 * it returns has been checked with `applyMove`, so a driver can apply it blindly.
 *
 * It plays a plain, sensible game: claim and settle nearby sectors, research what it can
 * afford, keep a fleet, attack guards and rivals it can beat, never go broke on upkeep.
 * Deterministic: the same state gives the same move. Used by the server to fill seats
 * (and to autopilot a player) and by the tests to play whole games.
 */
import { UPKEEP, production, totalDiscs } from './economy.js';
import { activePlayer, activationsFor, applyMove, buildCost, canAct, canReact, diplomacyProblem, tradeRate } from './game.js';
import { explorableZones, hostileShipsAt, influenceTargets, reachableSectors, shipsAt, validRotations } from './map.js';
import { PARTS, SHIP_CLASSES, SHIP_TYPES, blueprintProblem, isNpc, type ShipType } from './ships.js';
import { shipStats } from './combat.js';
import { techCost, TECHS } from './tech.js';
import { tile } from './tiles.js';
import { RESOURCES, type GameState, type Move, type Player, type Resource, type Sector, type Ship } from './types.js';

export const BOT_NAMES = ['Ada', 'Turing', 'Hopper', 'Lovelace', 'Babbage', 'Knuth'];

/** The next move for `playerId`, or null if it has nothing to do at the moment. */
export function botMove(s: GameState, playerId: string): Move | null {
  if (s.status !== 'playing') return null;
  const me = s.players.find((p) => p.id === playerId);
  if (!me) return null;
  const ok = (m: Move | null): Move | null => (m && applyMove(s, playerId, m).ok ? m : null);

  // Things a player may do any time: decide discoveries, answer offers.
  for (const [index, d] of me.discoveries.entries()) {
    if (d.status !== 'new') continue;
    // Use the reward when it can be used; otherwise keep it for VP.
    const m = ok({ type: 'resolveDiscovery', index, keep: false }) ?? ok({ type: 'resolveDiscovery', index, keep: true });
    if (m) return m;
  }
  for (const offer of s.proposals.filter((o) => o.to === playerId)) {
    const cube = richestTrack(me);
    const m = (cube && ok({ type: 'answerDiplomacy', from: offer.from, accept: true, cube })) || ok({ type: 'answerDiplomacy', from: offer.from, accept: false });
    if (m) return m;
  }

  if (s.phase === 'upkeep') return s.upkeepPending.includes(playerId) ? payUpkeep(s, me, ok) : null;
  if (s.phase !== 'actions') return null;

  // Settling planets is free and only ever helps, as long as the action phase runs.
  const settle = settleMove(s, me, ok);
  if (settle) return settle;

  if (s.pending?.playerId === playerId) return placeMove(s, me, ok);
  if (canReact(s, playerId)) return ok({ type: 'skipReaction', rest: true });
  if (!canAct(s, playerId)) return null;

  // Offering relations is free on your turn.
  for (const other of s.players) {
    if (other.id === playerId || diplomacyProblem(s, me, other)) continue;
    if (s.proposals.some((o) => o.from === playerId || o.to === playerId)) break;
    const cube = richestTrack(me);
    const m = cube && ok({ type: 'proposeDiplomacy', to: other.id, cube });
    if (m) return m;
  }

  // Each action uses a disc, and discs out cost upkeep: only act if next round's money stays positive.
  if (!affordsAnotherDisc(me)) return pass(s, ok);

  // Grow early, fight and tech up in the middle, cash in at the end.
  const early = s.round <= 4;
  return (
    attackMove(s, me, ok) ??
    (early ? exploreMove(s, me, ok) : null) ??
    influenceMove(s, me, ok) ??
    (s.round >= 2 && s.round % 2 === 0 ? buildMove(s, me, ok) : null) ??
    researchMove(s, me, ok) ??
    buildMove(s, me, ok) ??
    upgradeMove(s, me, ok) ??
    exploreMove(s, me, ok) ??
    pass(s, ok)
  );
}

/** True when a seat should be played by the computer (a bot, or a player on autopilot). */
export function isComputer(p: Pick<Player, 'bot' | 'autopilot'>): boolean {
  return !!p.bot || !!p.autopilot;
}

/** The computer seat whose move comes next, with that move; null when no computer has one. */
export function nextComputerMove(s: GameState): { playerId: string; move: Move } | null {
  // The active player first, so turns keep flowing; then anyone with free things to do.
  const order = [activePlayer(s), ...s.players].filter((p): p is Player => !!p && isComputer(p));
  for (const p of order) {
    const move = botMove(s, p.id);
    if (move) return { playerId: p.id, move };
  }
  return null;
}

// ---- Pieces ------------------------------------------------------------------------

type Check = (m: Move | null) => Move | null;

function pass(s: GameState, ok: Check): Move | null {
  return ok({ type: 'pass', reactions: false });
}

function richestTrack(p: Player): Resource | null {
  const best = [...RESOURCES].sort((a, b) => p.populationOnTrack[b] - p.populationOnTrack[a])[0]!;
  return p.populationOnTrack[best] > 0 ? best : null;
}

function affordsAnotherDisc(p: Player): boolean {
  const out = totalDiscs(p) - p.discsOnTrack;
  const nextUpkeep = UPKEEP[Math.min(out + 1, UPKEEP.length - 1)] ?? 99;
  // Spare science and materials can be traded for money at upkeep, keeping a little back.
  const tradeable = Math.floor((Math.max(0, p.storage.science - 4) + Math.max(0, p.storage.materials - 4)) / tradeRate(p));
  return p.discsOnTrack > 0 && p.storage.money + production(p, 'money') + tradeable - nextUpkeep >= 0;
}

function payUpkeep(s: GameState, me: Player, ok: Check): Move | null {
  for (const from of ['materials', 'science'] as const) {
    if (me.storage[from] >= tradeRate(me)) {
      const m = ok({ type: 'trade', from, to: 'money', amount: 1 });
      if (m) return m;
    }
  }
  // Give up the least valuable sector that isn't home.
  const mine = s.sectors.filter((x) => x.owner === me.id).sort((a, b) => sectorValue(a) - sectorValue(b) || (a.kind === 'home' ? 1 : -1));
  for (const sec of mine) {
    const m = ok({ type: 'abandonSector', q: sec.q, r: sec.r });
    if (m) return m;
  }
  return null;
}

function settleMove(s: GameState, me: Player, ok: Check): Move | null {
  if (me.colonyShips <= 0) return null;
  for (const sec of s.sectors.filter((x) => x.owner === me.id)) {
    for (const [planet, pl] of sec.planets.entries()) {
      if (pl.cube) continue;
      const options: Resource[] = pl.type === 'wild' ? [...RESOURCES] : pl.type === 'orbital' ? ['money', 'science'] : [pl.type];
      // Money keeps the lights on; then whatever track is fullest.
      options.sort((a, b) => (b === 'money' ? 1 : 0) - (a === 'money' ? 1 : 0) || me.populationOnTrack[b] - me.populationOnTrack[a]);
      for (const cube of options) {
        const m = ok({ type: 'colonize', q: sec.q, r: sec.r, planet, cube });
        if (m) return m;
      }
    }
  }
  return null;
}

function sectorValue(sec: Pick<Sector, 'vp' | 'planets'>): number {
  return sec.vp * 2 + sec.planets.length * 3 + sec.planets.filter((p) => !p.advanced).length;
}

/** Which way to lay an explored tile: the most wormholes touching our sectors. */
function placeMove(s: GameState, me: Player, ok: Check): Move | null {
  const pending = s.pending!;
  const t = tile(pending.tileId);
  const guarded = t.guards.some((g) => !(g === 'ancient' && me.species === 'draco'));
  const take = !guarded && me.discsOnTrack > 1 && affordsAnotherDisc(me);
  const rotations = pending.rotations.length ? pending.rotations : validRotations(s, me.id, pending, pending.tileId);
  for (const rotation of rotations) {
    const m = ok({ type: 'placeSector', rotation, takeControl: take });
    if (m) return m;
  }
  return ok({ type: 'discardSector' });
}

function influenceMove(s: GameState, me: Player, ok: Check): Move | null {
  const targets = influenceTargets(s, me.id).filter((x) => x.owner === null).sort((a, b) => sectorValue(b) - sectorValue(a));
  const best = targets[0];
  if (!best || sectorValue(best) < 2) return null;
  return ok({ type: 'influence', steps: [{ from: 'track', to: { q: best.q, r: best.r } }] });
}

function researchMove(s: GameState, me: Player, ok: Check): Move | null {
  if (s.round > 7) return null;
  const market = [...new Set(s.techMarket)].filter((id) => !me.techs.includes(id));
  // Prefer techs that help the fleet or the economy, then the cheapest.
  const score = (id: string) => (PARTS[id] ? 3 : 0) + (id.includes('advanced') ? 2 : 0) + (TECHS[id]?.category === 'rare' ? 1 : 0) - techCost(id, me.techs) / 4;
  const affordable = market.filter((id) => techCost(id, me.techs) <= me.storage.science).sort((a, b) => score(b) - score(a));
  for (const id of affordable) {
    const second = activationsFor(me, 'research') > 1 ? affordable.find((x) => x !== id && techCost(id, me.techs) + techCost(x, [...me.techs, id]) <= me.storage.science) : undefined;
    const m = ok(second ? { type: 'research', tech: id, also: second } : { type: 'research', tech: id });
    if (m) return m;
  }
  return null;
}

/** How much a part adds in a fight; drives and power sources count for nothing by themselves. */
function combatValue(id: string | null): number {
  const p = id ? PARTS[id] : undefined;
  if (!p) return 0;
  return (p.cannon ?? 0) * 3 + (p.computer ?? 0) * 2 + (p.shield ?? 0) * 2 + (p.hull ?? 0) * 2;
}

/**
 * Fit a better combat part on a design we actually fly, replacing a weaker one. If it
 * needs more energy, swap in our best power source as the second part.
 */
function upgradeMove(s: GameState, me: Player, ok: Check): Move | null {
  const owned = Object.values(PARTS).filter((p) => (p.ancient ? me.ancientParts.includes(p.id) : p.tech && me.techs.includes(p.tech)));
  const fighters = owned.filter((p) => combatValue(p.id) > 0).sort((a, b) => combatValue(b.id) - combatValue(a.id));
  const power = owned.filter((p) => p.energy > 0).sort((a, b) => b.energy - a.energy)[0];
  const flown = new Set(s.ships.filter((x) => x.owner === me.id).map((x) => x.type));
  for (const part of fighters) {
    for (const ship of [...SHIP_TYPES].reverse()) {
      if (!flown.has(ship)) continue;
      const bp = me.blueprints[ship];
      // Only clear gains: the weakest combat slot (or an empty one), never a drive or power source.
      const slots = bp
        .map((id, slot) => ({ id, slot }))
        .filter(({ id }) => !id || combatValue(id) > 0)
        .sort((a, b) => combatValue(a.id) - combatValue(b.id));
      const weakest = slots[0];
      if (!weakest || combatValue(weakest.id) + 2 > combatValue(part.id)) continue;
      const next = [...bp];
      next[weakest.slot] = part.id;
      const changes = [{ ship, slot: weakest.slot, part: part.id }];
      if (blueprintProblem(ship, next, me.techs, me.ancientParts) && power && !bp.includes(power.id)) {
        const source = bp.findIndex((id) => id && PARTS[id]!.energy > 0 && PARTS[id]!.energy < power.energy);
        if (source < 0) continue;
        next[source] = power.id;
        changes.push({ ship, slot: source, part: power.id });
      }
      if (blueprintProblem(ship, next, me.techs, me.ancientParts)) continue;
      const m = ok({ type: 'upgrade', changes });
      if (m) return m;
    }
  }
  return null;
}

function buildMove(s: GameState, me: Player, ok: Check): Move | null {
  const fleet = s.ships.filter((x) => x.owner === me.id);
  if (fleet.length >= 2 + s.round) return null;
  const home = s.sectors.filter((x) => x.owner === me.id).sort((a, b) => (a.kind === 'home' ? -1 : 0) - (b.kind === 'home' ? -1 : 0))[0];
  if (!home) return null;
  const pick: ShipType[] = ['dreadnought', 'cruiser', 'interceptor'];
  for (const ship of pick) {
    if (fleet.filter((x) => x.type === ship).length >= SHIP_CLASSES[ship].limit) continue;
    if (buildCost(me, ship) > me.storage.materials) continue;
    const m = ok({ type: 'build', builds: [{ ship, q: home.q, r: home.r }] });
    if (m) return m;
  }
  return null;
}

function exploreMove(s: GameState, me: Player, ok: Check): Move | null {
  for (const z of explorableZones(s, me.id)) {
    const m = ok({ type: 'explore', q: z.q, r: z.r });
    if (m) return m;
  }
  return null;
}

/** Rough fighting power: expected hits per round times how long the ships last. */
function power(s: GameState, ships: Ship[]): number {
  return ships.reduce((sum, ship) => {
    const st = shipStats(s, ship);
    const hitChance = Math.min(5, 1 + st.computer) / 6;
    const dmg = st.cannons.reduce((a, d) => a + d, 0) * hitChance;
    return sum + dmg * (st.hull + 1);
  }, 0);
}

/** Send the fleet at a nearby sector it can clearly win: guards, or a rival with fewer ships. */
function attackMove(s: GameState, me: Player, ok: Check): Move | null {
  const mine = s.ships.filter((x) => x.owner === me.id && x.type && shipStats(s, x).move > 0);
  if (mine.length === 0) return null;
  const limit = activationsFor(me, 'move');
  let best: { target: Sector; movers: { ship: Ship; path: { q: number; r: number }[] }[]; margin: number } | null = null;
  const targets = s.sectors.filter((sec) => hostileShipsAt(s, sec, me.id).length > 0 && !inRelationsWith(s, me, sec));
  for (const target of targets) {
    const movers: { ship: Ship; path: { q: number; r: number }[] }[] = [];
    for (const ship of mine) {
      if (movers.length >= limit) break;
      if (ship.q === target.q && ship.r === target.r) continue;
      const steps = shipStats(s, ship).move;
      if (!reachableSectors(s, ship, me.id, steps).some((x) => x.q === target.q && x.r === target.r)) continue;
      movers.push({ ship, path: [{ q: target.q, r: target.r }] });
    }
    if (movers.length === 0) continue;
    const already = shipsAt(s, target).filter((x) => x.owner === me.id);
    const ours = power(s, [...already, ...movers.map((m) => m.ship)]);
    const theirs = power(s, hostileShipsAt(s, target, me.id));
    const margin = ours / Math.max(0.1, theirs);
    const reward = sectorValue(target) + (hostileShipsAt(s, target, me.id).some((x) => isNpc(x.owner)) ? 2 : 0);
    if (margin >= 1.6 && (!best || margin * reward > best.margin)) best = { target, movers, margin: margin * reward };
  }
  if (!best) return null;
  // Moves take a real path; try the direct hop first, then let findPath-style paths fail over.
  for (let n = best.movers.length; n >= 1; n--) {
    const moves = best.movers.slice(0, n).map((m) => ({ shipId: m.ship.id, path: pathTo(s, me, m.ship, best!.target) }));
    if (moves.some((m) => !m.path)) continue;
    const m = ok({ type: 'move', moves: moves as { shipId: string; path: { q: number; r: number }[] }[] });
    if (m) return m;
  }
  return null;
}

function inRelationsWith(s: GameState, me: Player, sec: Sector): boolean {
  const owners = new Set(shipsAt(s, sec).map((x) => x.owner));
  return me.ambassadors.some((a) => owners.has(a.from)) || s.players.some((p) => owners.has(p.id) && p.ambassadors.some((a) => a.from === me.id));
}

/** A path for one ship, one sector at a time, along reachable sectors (breadth first). */
function pathTo(s: GameState, me: Player, ship: Ship, target: Sector): { q: number; r: number }[] | null {
  const steps = shipStats(s, ship).move;
  const key = (h: { q: number; r: number }) => `${h.q},${h.r}`;
  const prev = new Map<string, { q: number; r: number } | null>([[key(ship), null]]);
  let frontier: { q: number; r: number }[] = [ship];
  for (let i = 0; i < steps && frontier.length; i++) {
    const next: { q: number; r: number }[] = [];
    for (const h of frontier) {
      for (const n of reachableSectors(s, { ...ship, q: h.q, r: h.r }, me.id, 1)) {
        if (prev.has(key(n))) continue;
        prev.set(key(n), h);
        next.push({ q: n.q, r: n.r });
      }
    }
    frontier = next;
  }
  if (!prev.has(key(target))) return null;
  const path: { q: number; r: number }[] = [];
  for (let h: { q: number; r: number } | null = { q: target.q, r: target.r }; h && key(h) !== key(ship); h = prev.get(key(h)) ?? null) path.unshift(h);
  return path;
}
