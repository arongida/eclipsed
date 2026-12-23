/**
 * A simple computer player. `botMove` looks at the game from one player's seat and returns
 * the next move it wants to make, or null when it has nothing to do right now. Every move
 * it returns has been checked with `applyMove`, so a driver can apply it blindly.
 *
 * Every action it could take gets a worth in rough victory points, and it takes the best
 * one: settle and research early, arm and upgrade a fleet, then go after guards and
 * rivals. Battles are judged by playing them out with its own dice (`forecastBattle`), and
 * fleets gather over several turns before a big attack. It leaves partners alone, defends
 * what it can, and never goes broke on upkeep.
 * Deterministic: the same state gives the same move. Used by the server to fill seats
 * (and to autopilot a player) and by the tests to play whole games.
 */
import { production, upkeep } from './economy.js';
import { activePlayer, activationsFor, applyMove, buildCost, canAct, canExploreMore, canReact, diplomacyProblem, exploreTargets, tradeRate } from './game.js';
import { findPath, friendly, hostileShipsAt, influenceTargets, reachableSectors, sectorAt, shipsAt, unpinnedCount, validRotations } from './map.js';
import { PARTS, SHIP_CLASSES, SHIP_TYPES, SHIP_TECH, blueprintProblem, blueprintStats, hullOf, isNpc, type ShipStats, type ShipType } from './ships.js';
import { reputationRoom, forecastBattle, ordersOf, shipStats } from './combat.js';
import { speciesOf } from './species.js';
import { STRUCTURES, structureCost, type StructureKind } from './discovery.js';
import { bestTrack, techCost, techVp, techsOnTrack, trackChoices } from './tech.js';
import { rotatedWormholes, tile } from './tiles.js';
import { HEX_DIRECTIONS } from './hex.js';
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
  if (me.relics) {
    const need = [...RESOURCES].sort((a, b) => me.storage[a] - me.storage[b])[0]!;
    const m = ok({ type: 'claimRelic', resource: need });
    if (m) return m;
  }
  for (const offer of s.proposals.filter((o) => o.to === playerId)) {
    const cube = richestTrack(me);
    const from = s.players.find((p) => p.id === offer.from);
    const m = (cube && from && wantsRelations(s, me, from) && ok({ type: 'answerDiplomacy', from: offer.from, accept: true, cube })) || ok({ type: 'answerDiplomacy', from: offer.from, accept: false });
    if (m) return m;
  }

  if (s.phase === 'upkeep') return s.upkeepPending.includes(playerId) ? payUpkeep(s, me, ok) : null;
  if (s.phase !== 'actions') return null;

  // Settling planets is free and only ever helps, as long as the action phase runs.
  const settle = settleMove(s, me, ok);
  if (settle) return settle;

  if (s.pending?.playerId === playerId) return placeMove(s, me, ok);
  if (canExploreMore(s, playerId)) {
    const more = exploreOption(s, me);
    return (more && more.worth > 0 && ok(more.move)) || ok({ type: 'endExplore' });
  }
  if (canReact(s, playerId)) {
    // After passing: only answer an invasion, one activation at a time.
    const answer = affordsAnotherDisc(me) ? defendOption(s, me) : null;
    return (answer && answer.worth > ACT_THRESHOLD && ok(answer.move)) || ok({ type: 'skipReaction', rest: !invaded(s, me).length && !threatenedSectors(s, me).size });
  }
  if (!canAct(s, playerId)) return null;

  // A bot's fleets save themselves from hopeless fights, except in the last battles, when
  // ships are worth nothing afterwards. A person on autopilot keeps their own orders.
  if (me.bot) {
    const retreat = s.round >= LAST_ROUND ? 'never' : 'outgunned';
    if (ordersOf(me).retreat !== retreat) {
      const m = ok({ type: 'setOrders', orders: { ...ordersOf(me), retreat } });
      if (m) return m;
    }
  }

  // Offering relations is free on your turn.
  for (const other of s.players) {
    if (other.id === playerId || diplomacyProblem(s, me, other) || !wantsRelations(s, me, other)) continue;
    if (s.proposals.some((o) => o.from === playerId || o.to === playerId)) break;
    const cube = richestTrack(me);
    const m = cube && ok({ type: 'proposeDiplomacy', to: other.id, cube });
    if (m) return m;
  }

  // Each action uses a disc, and discs out cost upkeep: only act if next round's money stays positive.
  if (affordsAnotherDisc(me, conquests(s, me))) {
    const options = [
      ...attackOptions(s, me),
      defendOption(s, me),
      influenceOption(s, me),
      exploreOption(s, me),
      researchOption(s, me),
      buildOption(s, me),
      upgradeOption(s, me),
    ].filter((o): o is Option => !!o && o.worth > ACT_THRESHOLD);
    options.sort((a, b) => b.worth - a.worth);
    for (const o of options) {
      const m = ok(o.move);
      if (m) return m;
    }
  }
  // Stay alert for reactions when somebody could still come for us.
  return ok({ type: 'pass', reactions: threatenedSectors(s, me).size > 0 });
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

/** An action and what the bot thinks it is worth, in rough victory points. */
interface Option {
  move: Move;
  worth: number;
}

const LAST_ROUND = 8;
/** Below this an action isn't worth the upkeep its disc costs. */
const ACT_THRESHOLD = 0.3;
/** What a material spent on a lost ship is worth. */
const MATERIAL_WORTH = 0.16;

/** How much of the game is left, 1 at the start and small at the end: what investments are worth. */
function timeLeft(s: GameState): number {
  return Math.max(0, LAST_ROUND + 1 - s.round) / LAST_ROUND;
}

function richestTrack(p: Player): Resource | null {
  const best = [...RESOURCES].sort((a, b) => p.populationOnTrack[b] - p.populationOnTrack[a])[0]!;
  return p.populationOnTrack[best] > 0 ? best : null;
}

function affordsAnotherDisc(p: Player, conquests = 0): boolean {
  // Sectors our fleets are about to take will each use a disc too.
  const nextUpkeep = upkeep({ ...p, discsOnTrack: Math.max(0, p.discsOnTrack - 1 - conquests) });
  // Spare science and materials can be traded for money at upkeep, keeping a little back.
  const tradeable = Math.floor((Math.max(0, p.storage.science - 4) + Math.max(0, p.storage.materials - 4)) / tradeRate(p));
  return p.discsOnTrack > 0 && p.storage.money + production(p, 'money') + tradeable - nextUpkeep >= 0;
}

/** Sectors our ships are in and could take after this round's battles. */
function conquests(s: GameState, me: Player): number {
  return s.sectors.filter((x) => x.owner !== me.id && shipsAt(s, x).some((y) => y.owner === me.id)).length;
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

function sectorValue(sec: { vp: number; planets: readonly { advanced: boolean }[] }): number {
  return sec.vp * 2 + sec.planets.length * 3 + sec.planets.filter((p) => !p.advanced).length;
}

/** Which way to lay an explored tile: the most wormholes touching our sectors. */
function placeMove(s: GameState, me: Player, ok: Check): Move | null {
  const pending = s.pending!;
  // With two sectors to choose from, look at the better one.
  const value = (id: string) => {
    const x = tile(id);
    const blocked = x.guards.some((g) => !friendly(s, me.id, g));
    return sectorValue(x) * (blocked ? 0.5 : 1) + (x.discovery && x.guards.length === 0 ? 3 : 0);
  };
  if (pending.other && value(pending.other.tileId) > value(pending.tileId)) return ok({ type: 'swapSector' });
  const t = tile(pending.tileId);
  const guarded = t.guards.some((g) => !friendly(s, me.id, g));
  const take = !guarded && me.discsOnTrack > 1 && affordsAnotherDisc(me);
  // More connections to our own sectors make a compact, defensible home.
  const links = (rotation: number) => {
    const w = rotatedWormholes(pending.tileId, rotation);
    return HEX_DIRECTIONS.filter((dir, d) => {
      const n = sectorAt(s, { q: pending.q + dir.q, r: pending.r + dir.r });
      return !!n && n.owner === me.id && w[d] && n.wormholes[(d + 3) % 6];
    }).length;
  };
  const rotations = [...(pending.rotations.length ? pending.rotations : validRotations(s, me.id, pending, pending.tileId))].sort((a, b) => links(b) - links(a));
  for (const rotation of rotations) {
    const m = ok({ type: 'placeSector', rotation, takeControl: take });
    if (m) return m;
  }
  return ok({ type: 'discardSector' });
}

function influenceOption(s: GameState, me: Player): Option | null {
  if (me.discsOnTrack < 2) return null;
  const best = influenceTargets(s, me.id)
    .map((sec) => ({ sec, worth: holdingWorth(s, me, sec) }))
    .sort((a, b) => b.worth - a.worth)[0];
  if (!best) return null;
  return { move: { type: 'influence', steps: [{ from: 'track', to: { q: best.sec.q, r: best.sec.r } }] }, worth: best.worth - 0.3 };
}

/** What owning a sector until the end is worth: its VP, and what its planets still produce. */
function holdingWorth(s: GameState, me: Player, sec: Sector): number {
  const usable = sec.planets.filter((p) => !p.advanced || speciesOf(me).advancedWithoutTech || me.techs.includes('metasynthesis') || me.techs.includes(ADVANCED[p.type] ?? '')).length;
  return sec.vp + speciesOf(me).vpPerSector + usable * 1.6 * timeLeft(s);
}

const ADVANCED: Record<string, string> = { money: 'advanced-economy', science: 'advanced-labs', materials: 'advanced-mining' };

function exploreOption(s: GameState, me: Player): Option | null {
  // Sectors nobody has taken yet come first; more of the map can wait.
  const waiting = influenceTargets(s, me.id).length;
  const worth = 2.6 * timeLeft(s) - 0.35 * waiting - (me.discsOnTrack < 3 ? 0.8 : 0);
  const mine = (z: { q: number; r: number }) => HEX_DIRECTIONS.filter((d) => sectorAt(s, { q: z.q + d.q, r: z.r + d.r })?.owner === me.id).length;
  const zone = exploreTargets(s, me.id).sort((a, b) => mine(b) - mine(a))[0];
  return zone ? { move: { type: 'explore', q: zone.q, r: zone.r }, worth } : null;
}

/** What a tech is worth over a whole game; most of it fades as the end nears. */
const TECH_WORTH: Record<string, number> = {
  neural: 2.4, stellar: 1.8, hyperdrive: 1.4, 'plasma-torpedo': 2.4, 'starbase-tech': 1.2, nanoforge: 1.4, automation: 2.4, 'wormhole-generator': 1.2, 'relic-key': 1.0,
  'beam-splitter': 0.5, 'bomb-shelters': 0.4, 'flex-hull': 2.2, 'solar-shield': 1.8, 'jump-logistics': 1.4, graviton: 2.4, 'slip-drive': 1.4, 'swarm-missile': 2.0, microfab: 1.2, 'vacuum-core': 1.8,
  plasma: 2.6, disruptor: 2.4, quantum: 2.4, fusion: 2.0, composite: 2.4, 'sentient-hull': 2.2, deflector: 1.8, aegis: 2.0,
  'warp-drive': 1.6, 'orbital-yards': 1.9, 'monolith-tech': 1.8, 'orbital-tech': 1.4, 'neutron-bombs': 2.0, 'phase-cloak': 0.8,
  'quantum-grid': 3.0, 'xeno-archive': 2.4, 'advanced-economy': 1.2, 'advanced-labs': 1.0, 'advanced-mining': 1.2, metasynthesis: 1.6,
};

function techWorth(s: GameState, me: Player, id: string): number {
  // Advanced planets we already hold start paying at once.
  const opened = s.sectors
    .filter((x) => x.owner === me.id)
    .flatMap((x) => x.planets)
    .filter((p) => !p.cube && p.advanced && (id === 'metasynthesis' || ADVANCED[p.type] === id)).length;
  const track = bestTrack(id, me);
  const gained = techVp({ ...me, techs: [...me.techs, id], rareTracks: { ...me.rareTracks, ...(track ? { [id]: track } : {}) } }) - techVp(me);
  const sameTrack = track ? techsOnTrack(track, me).length : 0;
  // A Relic Key pays 5 resources for every relic we hold.
  const relics = id === 'relic-key' ? s.sectors.filter((x) => x.owner === me.id && tile(x.tileId).relic).length * 0.9 : 0;
  return ((TECH_WORTH[id] ?? 1) + opened * 1.3 + relics) * timeLeft(s) + gained + 0.12 * sameTrack - techCost(id, me) * 0.05;
}

function researchOption(s: GameState, me: Player): Option | null {
  const market = [...new Set(s.techMarket)].filter((id) => !me.techs.includes(id) && (s.edition === 1 || trackChoices(id, me).length > 0));
  const ranked = market
    .filter((id) => techCost(id, me) <= me.storage.science)
    .map((id) => ({ id, worth: techWorth(s, me, id) }))
    .sort((a, b) => b.worth - a.worth);
  const best = ranked[0];
  if (!best) return null;
  const second =
    activationsFor(me, 'research') > 1
      ? ranked.find((x) => x.id !== best.id && x.worth > 0 && techCost(best.id, me) + techCost(x.id, me) <= me.storage.science)
      : undefined;
  return { move: second ? { type: 'research', tech: best.id, also: second.id } : { type: 'research', tech: best.id }, worth: best.worth + (second?.worth ?? 0) };
}

/** How good a design is in a fight against a typical ship: damage dealt times shots survived. */
function designStrength(st: ShipStats): number {
  const hit = Math.min(5, Math.max(1, 1 + st.computer - 0.5)) / 6;
  // A little damage counts even without cannons, so hulls and engines still compare.
  // Missiles fire once, but before anyone can shoot back.
  const punch = (dice: number[]) => dice.reduce((a, d) => a + Math.min(d, 3), 0) * hit;
  const damage = 0.1 + punch(st.cannons) + punch(st.missiles) * 0.7;
  const survive = (st.hull + 1 + st.repair) / (Math.max(1, 2.5 - st.shield) / 6);
  return Math.sqrt(damage * survive) * (1 + 0.05 * st.initiative) * (1 + 0.04 * Math.min(3, st.move));
}

/** Refit the ships we fly or could build: the best few part swaps, one at a time or in pairs when power runs short. */
function upgradeOption(s: GameState, me: Player): Option | null {
  const limit = activationsFor(me, 'upgrade');
  const parts = Object.values(PARTS).filter((p) => !p.external && (p.ancient ? me.ancientParts.includes(p.id) : !p.tech || me.techs.includes(p.tech)));
  const designs = structuredClone(me.blueprints);
  const start = Object.fromEntries(SHIP_TYPES.map((t) => [t, designStrength(blueprintStats(t, designs[t], me))])) as Record<ShipType, number>;
  // Material value of the ships a design improves; one more for the ships still to come.
  const weight = (t: ShipType) => SHIP_TECH[t] && !me.techs.includes(SHIP_TECH[t]!) ? 0 : s.ships.filter((x) => x.owner === me.id && x.type === t).length * SHIP_CLASSES[t].cost + SHIP_CLASSES[t].cost * timeLeft(s);
  const strength = (t: ShipType, bp: (string | null)[]) => (blueprintProblem(t, bp, me.techs, me.ancientParts, me) ? -1 : designStrength(blueprintStats(t, bp, me)));
  const changes: { ship: ShipType; slot: number; part: string | null }[] = [];
  let worth = 0;
  // A part that sits outside the slots goes on the design we fly most.
  for (const id of me.ancientParts.filter((x) => PARTS[x]?.external && !SHIP_TYPES.some((t) => designs[t].includes(x)))) {
    const ship = [...SHIP_TYPES].sort((a, b) => weight(b) - weight(a))[0]!;
    if (changes.length >= limit || designs[ship].length > hullOf(ship, me).slots) break;
    changes.push({ ship, slot: designs[ship].length, part: id });
    designs[ship].push(id);
    worth += 2;
  }
  while (changes.length < limit) {
    let best: { gain: number; ship: ShipType; swaps: { slot: number; part: string }[] } | null = null;
    for (const ship of SHIP_TYPES) {
      const bp = designs[ship];
      const now = designStrength(blueprintStats(ship, bp, me));
      const w = weight(ship) / Math.max(0.1, start[ship]);
      const consider = (swaps: { slot: number; part: string }[]) => {
        const next = [...bp];
        for (const x of swaps) next[x.slot] = x.part;
        const gain = ((strength(ship, next) - now) * w) / swaps.length;
        if (gain > 0.01 && (!best || gain > best.gain)) best = { gain, ship, swaps };
      };
      const free = bp.map((_, slot) => slot).filter((slot) => slot < hullOf(ship, me).slots && !changes.some((c) => c.ship === ship && c.slot === slot));
      const cores = parts.filter((p) => p.energy > 0 && !p.ancient);
      for (const slot of free) {
        for (const part of parts) {
          if (bp[slot] === part.id) continue;
          // Ancient parts are one of a kind.
          if (part.ancient && SHIP_TYPES.some((t) => designs[t].includes(part.id))) continue;
          consider([{ slot, part: part.id }]);
          // A hungry part may need a better core with it.
          if (changes.length + 2 > limit || part.energy >= 0) continue;
          for (const other of free) if (other !== slot) for (const core of cores) consider([{ slot, part: part.id }, { slot: other, part: core.id }]);
        }
      }
    }
    const pick = best as { gain: number; ship: ShipType; swaps: { slot: number; part: string }[] } | null;
    if (!pick) break;
    for (const x of pick.swaps) {
      designs[pick.ship][x.slot] = x.part;
      changes.push({ ship: pick.ship, slot: x.slot, part: x.part });
    }
    worth += pick.gain * pick.swaps.length;
  }
  if (changes.length === 0) return null;
  return { move: { type: 'upgrade', changes }, worth: Math.min(3, worth * 0.22) };
}

/** Where new ships do the most good: a sector under threat, else the one closest to a rival. */
function shipyard(s: GameState, me: Player): Sector | null {
  const mine = s.sectors.filter((x) => x.owner === me.id && hostileShipsAt(s, x, me.id).length === 0);
  const threats = threatenedSectors(s, me);
  const rivals = s.sectors.filter((x) => x.owner && x.owner !== me.id && !partners(s, me, x.owner));
  const score = (x: Sector) => {
    const near = rivals.length ? Math.min(...rivals.map((r) => findPath({ sectors: s.sectors }, x, r, me.id, 8)?.length ?? 9)) : 0;
    return (threats.has(key(x)) ? x.vp + 1 : 0) + (x.kind === 'home' ? 1 : 0) - near;
  };
  return mine.map((x) => ({ x, n: score(x) })).sort((a, b) => b.n - a.n)[0]?.x ?? null;
}

function canBuild(me: Player, t: ShipType): boolean {
  const tech = SHIP_TECH[t];
  return !tech || me.techs.includes(tech);
}

function buildOption(s: GameState, me: Player): Option | null {
  const limit = activationsFor(me, 'build');
  let money = me.storage.materials;
  const builds: { ship: ShipType | StructureKind; q: number; r: number }[] = [];
  let worth = 0;
  const own = s.sectors.filter((x) => x.owner === me.id && hostileShipsAt(s, x, me.id).length === 0);
  for (const kind of ['monolith', 'orbital'] as const) {
    const st = STRUCTURES[kind];
    if (!me.techs.includes(st.tech)) continue;
    for (const x of own) {
      const cost = structureCost(me, kind);
      if (builds.length >= limit || money < cost || x.structures.includes(kind)) continue;
      const w = kind === 'monolith' ? 3 : 2 * timeLeft(s) - 0.4;
      if (w <= ACT_THRESHOLD) continue;
      builds.push({ ship: kind, q: x.q, r: x.r });
      money -= cost;
      worth += w;
    }
  }
  const yard = shipyard(s, me);
  const count = Object.fromEntries(SHIP_TYPES.map((t) => [t, s.ships.filter((x) => x.owner === me.id && x.type === t).length])) as Record<ShipType, number>;
  while (yard && builds.length < limit) {
    // The most fighting strength for one activation; a big ship if we can pay for it.
    // Starbases stay put, so they are only for sectors somebody could attack.
    const pick = SHIP_TYPES.filter((t) => canBuild(me, t) && (t !== 'starbase' || threatenedSectors(s, me).has(key(yard))) && count[t] < SHIP_CLASSES[t].limit && buildCost(me, t) <= money)
      .map((t) => ({ t, n: designStrength(blueprintStats(t, me.blueprints[t], me)) }))
      .sort((a, b) => b.n - a.n)[0];
    if (!pick) break;
    builds.push({ ship: pick.t, q: yard.q, r: yard.r });
    count[pick.t]++;
    money -= buildCost(me, pick.t);
    worth += SHIP_CLASSES[pick.t].cost * 0.21 * Math.min(1, timeLeft(s) + 0.35);
  }
  return builds.length ? { move: { type: 'build', builds }, worth } : null;
}

// ---- War ---------------------------------------------------------------------------

const key = (h: { q: number; r: number }) => `${h.q},${h.r}`;

function partners(s: GameState, me: Player, other: string): boolean {
  return me.ambassadors.some((a) => a.from === other) || !!s.players.find((p) => p.id === other)?.ambassadors.some((a) => a.from === me.id);
}

/** Whether a partner owns this sector or has ships in it: moving there would break relations. */
function partnerAt(s: GameState, me: Player, h: { q: number; r: number }): boolean {
  const owners = [sectorAt(s, h)?.owner, ...shipsAt(s, h).map((x) => x.owner)];
  return owners.some((o) => !!o && !isNpc(o) && o !== me.id && partners(s, me, o));
}

function fleetStrength(s: GameState, owner: string): number {
  return s.ships.filter((x) => x.owner === owner).reduce((a, x) => a + designStrength(shipStats(s, x)), 0);
}

/**
 * One partner is a safe border and a victory point; more would leave nobody to fight. The
 * weaker neighbour is prey, not a partner.
 */
function wantsRelations(s: GameState, me: Player, other: Player): boolean {
  if (s.players.length < 3 || s.round >= LAST_ROUND) return false;
  if (s.players.some((p) => p.id !== me.id && partners(s, me, p.id))) return false;
  return fleetStrength(s, other.id) >= fleetStrength(s, me.id) * 0.8;
}

/** Our sectors with enemy ships in them right now. */
function invaded(s: GameState, me: Player): Sector[] {
  return s.sectors.filter((x) => x.owner === me.id && hostileShipsAt(s, x, me.id).length > 0);
}

/** Our sectors a rival's armed ships could reach with one Move. */
function threatenedSectors(s: GameState, me: Player): Set<string> {
  const out = new Set<string>();
  for (const ship of s.ships) {
    if (isNpc(ship.owner) || ship.owner === me.id || partners(s, me, ship.owner)) continue;
    const st = shipStats(s, ship);
    if (!st.cannons.length) continue;
    for (const x of [sectorAt(s, ship), ...reachableSectors(s, ship, ship.owner, st.move, st.jump)]) if (x?.owner === me.id) out.add(key(x));
  }
  return out;
}

/** Points a reputation draw should bring: the best of a handful of tiles, over the worst we'd replace. */
function reputationWorth(me: Player, draws: number): number {
  if (draws <= 0) return 0;
  const best = [0, 2.1, 2.8, 3.2, 3.4, 3.5];
  const lo = Math.min(5, Math.floor(draws));
  const expected = best[lo]! + (best[Math.min(5, lo + 1)]! - best[lo]!) * (Math.min(5, draws) - lo);
  const full = me.reputation.length >= reputationRoom(me);
  return full ? Math.max(0, expected - (me.reputation.length ? Math.min(...me.reputation) : expected)) : expected;
}

/** What the coming battle phase in `sec` is worth to us if `ships` are what's there. */
function battleWorth(s: GameState, me: Player, sec: Sector, ships: Ship[], discsLeft: number): { worth: number; win: number } {
  const mine = ships.filter((x) => x.owner === me.id);
  const foes = ships.filter((x) => !friendly(s, me.id, x.owner));
  if (mine.length === 0) return { worth: 0, win: 0 };
  let win = 1;
  let worth = 0;
  if (foes.length) {
    const seed = s.round * 31 + sec.q * 7 + sec.r * 13 + mine.length + 1000;
    const f = forecastBattle(s, sec, ships, me.id, FORECAST_RUNS, seed);
    win = f.win;
    worth += reputationWorth(me, f.draws) - f.lost * MATERIAL_WORTH * (s.round >= LAST_ROUND ? 0 : 1);
  }
  if (sec.owner === me.id) return { worth: worth + win * holdingWorth(s, me, sec), win };
  // Taking the sector: its people must go first if it's a rival's, and it needs a disc.
  let empty = 1;
  if (sec.owner) {
    const cubes = sec.planets.filter((p) => p.cube).length;
    const shots = mine.map((x) => shipStats(s, x)).flatMap((st) => st.cannons.map((d) => (Math.min(5, 1 + st.computer) / 6) * (s.edition === 1 ? 1 : d)));
    if (shots.length === 0) return { worth, win };
    const hits = shots.reduce((a, b) => a + b, 0);
    empty = cubes === 0 || me.techs.includes('neutron-bombs') || speciesOf(s.players.find((p) => p.id === sec.owner)).fragile ? 1 : Math.min(1, hits / cubes) ** 1.5;
    // Whatever happens, dead population and a lost sector hurt the rival.
    worth += win * (Math.min(cubes, hits) * 0.35 * timeLeft(s) + empty * sec.vp * 0.4);
    // Not done yet? The siege goes on next round.
    if (s.round < LAST_ROUND) empty += (1 - empty) * 0.5;
  }
  const discovery = sec.discovery && !ships.some((x) => x.owner === 'ancient' && friendly(s, me.id, x.owner)) ? 1.8 : 0;
  worth += win * empty * ((discsLeft > 0 ? holdingWorth(s, me, sec) : 0) + discovery);
  return { worth, win };
}

const FORECAST_RUNS = 24;

/** Ships that can leave where they are: enemies there pin some, and a besieger stays put. */
function freeShips(s: GameState, me: Player): Ship[] {
  const left = new Map<string, number>();
  return s.ships
    .filter((x) => x.owner === me.id && x.type && shipStats(s, x).move > 0)
    .sort((a, b) => designStrength(shipStats(s, b)) - designStrength(shipStats(s, a)))
    .filter((x) => {
      const here = sectorAt(s, x);
      // Sieges end faster when nobody wanders off.
      if (here?.owner && here.owner !== me.id && !partners(s, me, here.owner)) return false;
      if (!left.has(key(x))) left.set(key(x), unpinnedCount(s, x, me.id));
      const n = left.get(key(x))!;
      left.set(key(x), n - 1);
      return n > 0;
    });
}

/**
 * Attacks worth making now, and marches towards ones worth making soon. A target is judged
 * by the whole force that can get there within a couple of Move actions, so a big fleet is
 * sent in waves; the next turn finishes what this one started.
 */
function attackOptions(s: GameState, me: Player): Option[] {
  const ships = freeShips(s, me);
  if (ships.length === 0) return [];
  const limit = activationsFor(me, 'move');
  const threats = threatenedSectors(s, me);
  const out: Option[] = [];
  const targets = s.sectors.filter((sec) => {
    if (sec.owner === me.id) return false; // defending is defendOption's job
    const foes = hostileShipsAt(s, sec, me.id);
    if (partnerAt(s, me, sec)) return false;
    return foes.length > 0 || !!sec.owner;
  });
  // Leaving a threatened sector without a guard may cost it.
  const exposure = (leaving: Ship[]) =>
    s.sectors.reduce((sum, x) => {
      if (x.owner !== me.id || !threats.has(key(x))) return sum;
      const here = shipsAt(s, x).filter((y) => y.owner === me.id);
      return here.length > 0 && here.every((y) => leaving.includes(y)) ? sum + holdingWorth(s, me, x) * 0.35 : sum;
    }, 0);

  for (const target of targets) {
    const there = shipsAt(s, target);
    const discsLeft = me.discsOnTrack - 1;
    const hopeful = ships.map((ship) => ({ ship, path: findPath(s, ship, target, me.id, 8, shipStats(s, ship).jump) })).filter((x): x is { ship: Ship; path: { q: number; r: number }[] } => !!x.path);
    const now = hopeful.filter((x) => x.path.length <= shipStats(s, x.ship).move);
    const waves = Math.min(discsLeft + 1, 2);
    const already = there.some((x) => x.owner === me.id) ? battleWorth(s, me, target, there, me.discsOnTrack).worth : 0;
    const force = (movers: Ship[]) => [...there, ...movers.map((x) => ({ ...x, q: target.q, r: target.r }))];
    let best = -Infinity;
    for (let n = 1; n <= Math.min(now.length, limit * waves); n++) {
      const movers = now.slice(0, n).map((x) => x.ship);
      const { worth } = battleWorth(s, me, target, force(movers), discsLeft);
      const actions = Math.ceil(n / limit);
      const net = worth - already - exposure(movers) - 0.35 * actions;
      if (net <= best + 0.05) continue;
      best = net;
      const moves = now.slice(0, Math.min(n, limit)).map((x) => ({ shipId: x.ship.id, path: x.path }));
      out.push({ move: { type: 'move', moves }, worth: net });
    }
    // Not in reach yet: gather the fleet next door.
    if (s.round >= LAST_ROUND || best > ACT_THRESHOLD) continue;
    const near = hopeful.filter((x) => x.path.length <= shipStats(s, x.ship).move * 3).sort((a, b) => a.path.length - b.path.length).slice(0, limit * 2);
    const marching = near.filter((x) => x.path.length > shipStats(s, x.ship).move);
    if (marching.length === 0) continue;
    const { worth, win } = battleWorth(s, me, target, force(near.map((x) => x.ship)), discsLeft);
    if (win < 0.6) continue;
    const movers = marching.slice(0, limit);
    // Later is worth less, and every extra Move action has its price.
    const net = worth * 0.55 - exposure(movers.map((x) => x.ship)) - 0.35 * (1 + Math.ceil(near.length / limit));
    const moves = movers.map((x) => ({ shipId: x.ship.id, path: x.path.slice(0, Math.min(shipStats(s, x.ship).move, x.path.length - 1)) }));
    // Camping in a partner's sector, or beside their ships, would break relations.
    if (moves.some((m) => partnerAt(s, me, m.path[m.path.length - 1]!))) continue;
    out.push({ move: { type: 'move', moves }, worth: net });
  }
  return out;
}

/** Answer an invasion: build in the sector or bring ships in, whichever changes the battle most. */
function defendOption(s: GameState, me: Player): Option | null {
  let best: Option | null = null;
  const discsLeft = me.discsOnTrack - 1;
  for (const sec of invaded(s, me)) {
    const there = shipsAt(s, sec);
    const before = there.some((x) => x.owner === me.id) ? battleWorth(s, me, sec, there, discsLeft).worth : 0;
    const consider = (move: Move, extra: Ship[]) => {
      const gain = battleWorth(s, me, sec, [...there, ...extra], discsLeft).worth - before - 0.3;
      if (!best || gain > best.worth) best = { move, worth: gain };
    };
    // New ships, the strongest we can pay for.
    let money = me.storage.materials;
    const built: Ship[] = [];
    const n = activationsFor(me, 'build');
    for (const t of SHIP_TYPES.filter((x) => canBuild(me, x)).sort((a, b) => designStrength(blueprintStats(b, me.blueprints[b], me)) - designStrength(blueprintStats(a, me.blueprints[a], me)))) {
      let have = s.ships.filter((x) => x.owner === me.id && x.type === t).length;
      while (built.length < n && have < SHIP_CLASSES[t].limit && buildCost(me, t) <= money) {
        money -= buildCost(me, t);
        have++;
        built.push({ id: `s${100000 + built.length}`, owner: me.id, type: t, q: sec.q, r: sec.r });
      }
    }
    if (built.length) {
      const cost = built.reduce((a, x) => a + buildCost(me, x.type!), 0);
      consider({ type: 'build', builds: built.map((x) => ({ ship: x.type!, q: sec.q, r: sec.r })) }, built);
      const b = best as Option | null;
      if (b && b.move.type === 'build') b.worth -= cost * 0.05;
    }
    // Or the nearest fleet.
    const movers = freeShips(s, me)
      .filter((x) => x.q !== sec.q || x.r !== sec.r)
      .map((ship) => ({ ship, path: findPath(s, ship, sec, me.id, shipStats(s, ship).move, shipStats(s, ship).jump) }))
      .filter((x): x is { ship: Ship; path: { q: number; r: number }[] } => !!x.path)
      .slice(0, activationsFor(me, 'move'));
    if (movers.length) consider({ type: 'move', moves: movers.map((x) => ({ shipId: x.ship.id, path: x.path })) }, movers.map((x) => ({ ...x.ship, q: sec.q, r: sec.r })));
  }
  return best;
}
