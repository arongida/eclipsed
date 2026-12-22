import {
  COLONY_SHIPS,
  COLONY_SHIPS_PER_INFLUENCE,
  INFLUENCE_DISCS,
  POPULATION_PER_TRACK,
  STARTING_STORAGE,
  production,
  upkeep,
  upkeepBalance,
  totalDiscs,
} from './economy.js';
import { HEX_DIRECTIONS, hexEquals, type Hex } from './hex.js';
import { REPUTATION_TILES, runCombatPhase, shipStats } from './combat.js';
import {
  connectedNeighbors,
  explorableZones,
  friendly,
  wormholeConnected,
  hostileShipsAt,
  influenceTargets,
  ringOf,
  sectorAt,
  shipsAt,
  unpinnedCount,
  validRotations,
} from './map.js';
import { DISCOVERIES, DISCOVERY_VP, MONOLITH_VP, STRUCTURES, allDiscoveryTiles, type StructureKind } from './discovery.js';
import { shuffle } from './rng.js';
import { SPECIES, SPECIES_IDS, isSpecies, speciesOf, type Activations, type SpeciesId } from './species.js';
import { BOT_NAMES } from './bot.js';
import { SHIP_CLASSES, SHIP_TYPES, STARTING_BLUEPRINTS, ancientPartsProblem, blueprintProblem, type Blueprints, type ShipType } from './ships.js';
import { ADVANCED_PLANET_TECH, RARE_TECHS, TECHS, TECH_ROUND_DRAW, TECH_START_DRAW, allTechTiles, techCost, techVp } from './tech.js';
import { RING_TILE_IDS, rotatedWormholes, tile } from './tiles.js';
import {
  MAX_PLAYERS,
  MIN_PLAYERS,
  PLAYER_COLORS,
  RESOURCES,
  ROUNDS,
  SCHEMA_VERSION,
  type GameState,
  type InfluenceStep,
  type Move,
  type MoveResult,
  type Player,
  type PlayerView,
  type Resource,
  type Ring,
  type Sector,
  type CombatOrders,
} from './types.js';

/** Home sectors sit on ring II, spread out for the number of players. */
const HOME_CORNERS: Record<number, number[]> = { 2: [0, 3], 3: [0, 2, 4], 4: [0, 1, 3, 4] };

export function createGame(id: string, seed: number, now = new Date().toISOString()): GameState {
  return {
    schemaVersion: SCHEMA_VERSION,
    id,
    version: 0,
    createdAt: now,
    updatedAt: now,
    status: 'lobby',
    phase: 'actions',
    upkeepPending: [],
    hostId: null,
    players: [],
    round: 0,
    activeSeat: 0,
    firstPasserSeat: null,
    sectors: [],
    pending: null,
    stacks: { 1: [], 2: [], 3: [] },
    discards: { 1: [], 2: [], 3: [] },
    ships: [],
    nextShipId: 1,
    techMarket: [],
    techBag: [],
    reputationBag: [],
    discoveryTiles: {},
    discoveryBag: [],
    battles: [],
    diplomacy: null,
    proposals: [],
    traitor: null,
    rngSeed: seed >>> 0,
    log: [],
    winnerIds: [],
  };
}

/** Brings a game saved by an older version up to date, or returns null if it can't. */
export function upgradeState(saved: unknown): GameState | null {
  const s = structuredClone(saved) as Record<string, unknown> & { schemaVersion?: number };
  if (s?.schemaVersion === SCHEMA_VERSION) return s as unknown as GameState;
  if (s?.schemaVersion === 2) {
    // v3 added the simultaneous upkeep phase.
    Object.assign(s, { schemaVersion: 3, phase: 'actions', upkeepPending: [] });
  }
  if (s?.schemaVersion === 3) {
    // v4 added ships, research and combat.
    const g = s as unknown as GameState;
    Object.assign(g, { schemaVersion: 4 as unknown as 5, ships: [], nextShipId: 1, techMarket: [], techBag: [], reputationBag: [], battles: [] });
    for (const p of g.players) Object.assign(p, { techs: [], blueprints: structuredClone(STARTING_BLUEPRINTS), reputation: [] });
    for (const sec of g.sectors) sec.guarded = false;
    if (g.status !== 'lobby') setUpWarfare(g, false);
  }
  if (s?.schemaVersion === 4) {
    // v5 added reactions.
    const g = s as unknown as GameState;
    (g as { schemaVersion: number }).schemaVersion = 5;
    for (const p of g.players) p.reactions = true;
  }
  if (s?.schemaVersion === 5) {
    // v6 added discovery tiles and structures. Sectors already on the map get none.
    const g = s as unknown as GameState;
    (g as { schemaVersion: number }).schemaVersion = 6;
    for (const p of g.players) Object.assign(p, { discoveries: [], ancientParts: [] });
    for (const sec of g.sectors) Object.assign(sec, { discovery: false, structures: [] });
    g.discoveryTiles = {};
    const bag = shuffle(allDiscoveryTiles(), g.rngSeed);
    g.discoveryBag = g.status === 'lobby' ? [] : bag.items;
    g.rngSeed = bag.seed;
  }
  if (s?.schemaVersion === 6) {
    // v7 added species. Everyone in a running game plays the standard one.
    const g = s as unknown as GameState;
    (g as { schemaVersion: number }).schemaVersion = 7;
    for (const p of g.players) p.species = 'terran';
  }
  if (s?.schemaVersion === 7) {
    // v8 added diplomacy and rare techs (shuffled into the bag of a running game).
    const g = s as unknown as GameState;
    (g as { schemaVersion: number }).schemaVersion = 8;
    for (const p of g.players) p.ambassadors = [];
    Object.assign(g, { diplomacy: g.status === 'lobby' ? null : false, proposals: [], traitor: null });
    if (g.status !== 'lobby') {
      const bag = shuffle([...g.techBag, ...RARE_TECHS], g.rngSeed);
      g.techBag = bag.items;
      g.rngSeed = bag.seed;
    }
  }
  if (s?.schemaVersion === 8) {
    // v9 added computer players; nothing to change in a saved game.
    (s as { schemaVersion: number }).schemaVersion = 9;
  }
  if (s?.schemaVersion === 9) {
    // v10 repairs Quantum Grids learned from an Ancient Library: their 2 discs never arrived.
    const g = s as unknown as GameState;
    g.schemaVersion = 10;
    for (const p of g.players) {
      if (!p.techs.includes('quantum-grid')) continue;
      const inUse = p.discsOnActions + g.sectors.filter((x) => x.owner === p.id).length;
      p.discsOnTrack = Math.max(p.discsOnTrack, totalDiscs(p) - inUse);
    }
    return g;
  }
  return null;
}

/** What `playerId` may see. Others' reputation values stay hidden until the game ends. */
export function viewFor(state: GameState, playerId: string | null): PlayerView {
  const { stacks, rngSeed: _seed, techBag, reputationBag: _rep, discoveryTiles: _tiles, discoveryBag: _bag, ...visible } = state;
  const stackCounts = { 1: stacks[1].length, 2: stacks[2].length, 3: stacks[3].length };
  const view = structuredClone({ ...visible, stackCounts, techBagCount: techBag.length, you: playerId });
  if (state.status !== 'finished') {
    delete view.scoreHistory;
    for (const p of view.players) {
      if (p.id === playerId) continue;
      p.reputation = p.reputation.map(() => 0);
      // A used tile shows its reward; one still face down (or kept for VP) stays secret.
      for (const d of p.discoveries) if (d.status !== 'used') d.id = '?';
    }
  }
  return view;
}

/** Whose turn it is, or null outside the action phase. */
export function activePlayer(state: Pick<GameState, 'players' | 'activeSeat' | 'status' | 'phase'>): Player | null {
  if (state.status !== 'playing' || state.phase !== 'actions') return null;
  return state.players.find((p) => p.seat === state.activeSeat) ?? null;
}

/** VP from sectors, reputation and tech tracks. In a view, others' hidden reputation counts as 0. */
export function scores(state: Pick<GameState, 'players' | 'sectors'> & Partial<Pick<GameState, 'traitor'>>): Record<string, number> {
  const b = scoreBreakdown(state);
  return Object.fromEntries(Object.entries(b).map(([id, x]) => [id, x.total]));
}

/** Discovery tiles not used for their reward are worth 2 VP (also ones never decided on). */
export function discoveryVp(p: Pick<Player, 'discoveries'>): number {
  return (p.discoveries ?? []).filter((d) => d.status !== 'used').length * DISCOVERY_VP;
}

export function monolithVp(state: Pick<GameState, 'sectors'>, playerId: string): number {
  return state.sectors.filter((x) => x.owner === playerId).reduce((a, x) => a + (x.structures ?? []).filter((k) => k === 'monolith').length, 0) * MONOLITH_VP;
}

/** True when it is this player's turn and they can take an action right now. */
export function canAct(state: Pick<GameState, 'players' | 'activeSeat' | 'status' | 'phase' | 'pending'>, playerId: string): boolean {
  const p = activePlayer(state);
  return !!p && p.id === playerId && !p.passed && !state.pending;
}

/** True when it is this player's reaction turn: they have passed, but may still Upgrade, Build or Move once. */
export function canReact(state: Pick<GameState, 'players' | 'activeSeat' | 'status' | 'phase' | 'pending'>, playerId: string): boolean {
  const p = activePlayer(state);
  return !!p && p.id === playerId && p.passed && !state.pending;
}

/** Points by source, for the end of the game. Others' reputation counts as 0 in a view until the end. */
export interface ScoreLine {
  sectors: number;
  reputation: number;
  techs: number;
  discoveries: number;
  monoliths: number;
  /** +1 per ambassador received, −2 for the traitor. */
  diplomacy: number;
  total: number;
}

export const AMBASSADOR_VP = 1;
export const TRAITOR_VP = -2;

export function scoreBreakdown(state: Pick<GameState, 'players' | 'sectors'> & Partial<Pick<GameState, 'traitor'>>): Record<string, ScoreLine> {
  const out: Record<string, ScoreLine> = {};
  for (const p of state.players) {
    const sectors = state.sectors.filter((x) => x.owner === p.id).reduce((a, x) => a + x.vp, 0);
    const reputation = (p.reputation ?? []).reduce((a, b) => a + b, 0);
    const techs = techVp(p.techs ?? []);
    const discoveries = discoveryVp(p);
    const monoliths = monolithVp(state, p.id);
    const diplomacy = (p.ambassadors ?? []).length * AMBASSADOR_VP + (state.traitor === p.id ? TRAITOR_VP : 0);
    out[p.id] = { sectors, reputation, techs, discoveries, monoliths, diplomacy, total: sectors + reputation + techs + discoveries + monoliths + diplomacy };
  }
  return out;
}

/**
 * Apply one move by one player. Pure: never mutates `state`.
 * Returns the new state, or an error explaining why the move is not allowed.
 */
export function applyMove(state: GameState, playerId: string, move: Move, now = new Date().toISOString()): MoveResult {
  const next = structuredClone(state);
  const error = reduce(next, playerId, move);
  if (error) return { ok: false, error };
  next.version += 1;
  next.updatedAt = now;
  return { ok: true, state: next };
}

function reduce(s: GameState, playerId: string, move: Move): string | null {
  switch (move.type) {
    case 'chooseSpecies':
      return chooseSpecies(s, playerId, move.species);
    case 'addBot':
      return addBot(s, playerId);
    case 'removeBot':
      return removeBot(s, playerId, move.playerId);
    case 'setOrders':
      return setOrders(s, playerId, move.orders);
    case 'setAutopilot':
      return setAutopilot(s, playerId, move.on === true);
    case 'setDiplomacy':
      return setDiplomacy(s, playerId, move.on === true);
    case 'proposeDiplomacy':
      return proposeDiplomacy(s, playerId, move.to, move.cube);
    case 'answerDiplomacy':
      return answerDiplomacy(s, playerId, move.from, move.accept === true, move.cube);
    case 'join':
      return join(s, playerId, move.name);
    case 'start':
      return start(s, playerId);
    case 'explore':
      return explore(s, playerId, { q: move.q, r: move.r });
    case 'placeSector':
      return placeSector(s, playerId, move.rotation, move.takeControl);
    case 'discardSector':
      return discardSector(s, playerId);
    case 'influence':
      return influence(s, playerId, move.steps);
    case 'colonize':
      return colonize(s, playerId, { q: move.q, r: move.r }, move.planet, move.cube);
    case 'trade':
      return trade(s, playerId, move.from, move.to, move.amount);
    case 'abandonSector':
      return abandonSector(s, playerId, { q: move.q, r: move.r });
    case 'research':
      return research(s, playerId, move.tech, move.also);
    case 'upgrade':
      return upgrade(s, playerId, move.changes);
    case 'build':
      return build(s, playerId, move.builds);
    case 'move':
      return moveShips(s, playerId, move.moves);
    case 'pass':
      return pass(s, playerId, move.reactions !== false);
    case 'skipReaction':
      return skipReaction(s, playerId, move.rest === true);
    case 'resolveDiscovery':
      return resolveDiscovery(s, playerId, move.index, move.keep === true);
    default:
      return 'Unknown move.';
  }
}

// ---- Setup -------------------------------------------------------------------

function join(s: GameState, playerId: string, rawName: string): string | null {
  if (s.status !== 'lobby') return 'The game has already started.';
  if (s.players.some((p) => p.id === playerId)) return 'You are already in this game.';
  if (s.players.length >= MAX_PLAYERS) return 'The game is full.';
  const name = String(rawName ?? '').trim().slice(0, 24) || `Player ${s.players.length + 1}`;
  const seat = s.players.length;
  s.players.push({
    id: playerId,
    name,
    color: PLAYER_COLORS[seat] ?? 'red',
    seat,
    passed: false,
    reactions: true,
    species: 'terran',
    storage: { ...STARTING_STORAGE },
    populationOnTrack: { money: POPULATION_PER_TRACK, science: POPULATION_PER_TRACK, materials: POPULATION_PER_TRACK },
    discsOnTrack: INFLUENCE_DISCS,
    discsOnActions: 0,
    colonyShips: COLONY_SHIPS,
    techs: [],
    blueprints: structuredClone(STARTING_BLUEPRINTS),
    reputation: [],
    discoveries: [],
    ancientParts: [],
    ambassadors: [],
  });
  if (!s.hostId) s.hostId = playerId;
  s.log.push({ round: 0, text: `${name} joined.` });
  return null;
}

/** The host fills a seat with a computer player, with a species nobody has taken. */
function addBot(s: GameState, playerId: string): string | null {
  if (s.status !== 'lobby') return 'Bots join in the lobby.';
  if (s.hostId !== playerId) return 'Only the host can add bots.';
  const n = s.players.filter((p) => p.bot).length;
  const id = `bot-${n + 1}-${s.players.length}`;
  const name = `${BOT_NAMES[n % BOT_NAMES.length]} (bot)`;
  const err = join(s, id, name);
  if (err) return err;
  const bot = findPlayer(s, id)!;
  bot.bot = true;
  const free = SPECIES_IDS.filter((x) => x !== 'terran' && !s.players.some((p) => p.species === x));
  bot.species = free[(s.players.length * 3) % Math.max(1, free.length)] ?? 'terran';
  return null;
}

function removeBot(s: GameState, playerId: string, botId: string): string | null {
  if (s.status !== 'lobby') return 'Bots can only be removed in the lobby.';
  if (s.hostId !== playerId) return 'Only the host can remove bots.';
  const bot = findPlayer(s, botId);
  if (!bot?.bot) return 'That is not a bot.';
  s.players = s.players.filter((p) => p.id !== botId);
  // Seats and colours follow join order.
  s.players.forEach((p, seat) => {
    p.seat = seat;
    p.color = PLAYER_COLORS[seat] ?? 'red';
  });
  s.log.push({ round: 0, text: `${bot.name} left.` });
  return null;
}

/** Standing combat orders: can be changed any time, they apply at the next battle. */
function setOrders(s: GameState, playerId: string, orders: CombatOrders): string | null {
  const me = findPlayer(s, playerId);
  if (!me) return 'You are not in this game.';
  if (!orders || !['smart', 'weakest', 'biggest'].includes(orders.target) || !['never', 'outgunned', 'firstLoss'].includes(orders.retreat) || typeof orders.claim !== 'boolean') {
    return 'Unknown combat orders.';
  }
  me.orders = { target: orders.target, retreat: orders.retreat, claim: orders.claim };
  return null;
}

/** Let the computer play your seat for a while, or take it back. */
function setAutopilot(s: GameState, playerId: string, on: boolean): string | null {
  const me = findPlayer(s, playerId);
  if (!me) return 'You are not in this game.';
  if (me.bot) return 'Bots always play themselves.';
  me.autopilot = on;
  s.log.push({ round: s.round, text: on ? `${me.name} handed their seat to the autopilot.` : `${me.name} took their seat back.` });
  return null;
}

/** Pick a species in the lobby. Each one once per game, except the Terran Union. */
function chooseSpecies(s: GameState, playerId: string, species: SpeciesId): string | null {
  if (s.status !== 'lobby') return 'Species are chosen in the lobby.';
  const me = findPlayer(s, playerId);
  if (!me) return 'Join the game first.';
  if (!isSpecies(species)) return 'Unknown species.';
  if (species !== 'terran' && s.players.some((p) => p.id !== playerId && p.species === species)) return `${SPECIES[species].name} is already taken.`;
  me.species = species;
  s.log.push({ round: 0, text: `${me.name} will lead the ${SPECIES[species].name}.` });
  return null;
}

/** Starting position for a player's species, applied when the game starts. */
function setUpSpecies(s: GameState, p: Player, home: Sector): void {
  const sp = speciesOf(p);
  p.storage = { ...sp.storage };
  p.discsOnTrack = sp.discs;
  p.colonyShips = sp.colonyShips;
  p.techs = [...sp.startTechs];
  // Starting techs come out of the bag so the copies stay limited.
  for (const id of sp.startTechs) {
    const i = s.techBag.indexOf(id);
    if (i >= 0) s.techBag.splice(i, 1);
  }
  for (const ship of sp.startShips) addShip(s, p.id, ship, home);
}

/** How many activations an action gives this player (a reaction always gives one). */
export function activationsFor(p: Pick<Player, 'passed'> & Partial<Pick<Player, 'species'>>, kind: keyof Activations): number {
  return p.passed ? 1 : speciesOf(p).activations[kind];
}

export function tradeRate(p: Partial<Pick<Player, 'species'>>): number {
  return speciesOf(p).tradeRate;
}

function newSector(tileId: string, at: Hex, rotation: number, kind: Sector['kind']): Sector {
  const t = tile(tileId);
  return {
    q: at.q,
    r: at.r,
    kind,
    tileId,
    rotation,
    vp: t.vp,
    wormholes: rotatedWormholes(tileId, rotation),
    planets: t.planets.map((p) => ({ ...p, cube: null })),
    owner: null,
    guarded: false,
    discovery: false,
    structures: [],
  };
}

function addShip(s: GameState, owner: string, type: ShipType | null, at: Hex): void {
  s.ships.push({ id: `s${s.nextShipId++}`, owner, type, q: at.q, r: at.r });
}

/** Non-player ships that start on a tile (Ancients, Guardians, Center Defense). */
function spawnGuards(s: GameState, sector: Sector): void {
  for (const g of tile(sector.tileId).guards) addShip(s, g, null, sector);
}

/** Tech market, reputation bag and the Galactic Center's defenders. */
function setUpWarfare(s: GameState, fresh: boolean): void {
  const tech = shuffle(allTechTiles(), s.rngSeed);
  const n = TECH_START_DRAW[s.players.length] ?? 10;
  s.techMarket = tech.items.slice(0, n).sort();
  s.techBag = tech.items.slice(n);
  const rep = shuffle(REPUTATION_TILES, tech.seed);
  s.reputationBag = rep.items;
  const disc = shuffle(allDiscoveryTiles(), rep.seed);
  s.discoveryBag = disc.items;
  s.rngSeed = disc.seed;
  const center = s.sectors.find((x) => x.kind === 'center');
  if (center && (fresh || !s.ships.some((x) => x.owner === 'gcds'))) spawnGuards(s, center);
}

function start(s: GameState, playerId: string): string | null {
  if (s.status !== 'lobby') return 'The game has already started.';
  if (s.hostId !== playerId) return 'Only the host can start the game.';
  if (s.players.length < MIN_PLAYERS) return `Need at least ${MIN_PLAYERS} players.`;

  s.sectors = [newSector('center', { q: 0, r: 0 }, 0, 'center')];
  const corners = HOME_CORNERS[s.players.length] ?? HOME_CORNERS[4]!;
  s.players.forEach((p, i) => {
    const dir = HEX_DIRECTIONS[corners[i] ?? i] as Hex;
    const home = newSector('home', { q: dir.q * 2, r: dir.r * 2 }, 0, 'home');
    home.owner = p.id;
    // The home sector starts settled: one cube on each basic planet.
    for (const planet of home.planets) {
      if (!planet.advanced && planet.type !== 'wild' && planet.type !== 'orbital') {
        planet.cube = planet.type;
        p.populationOnTrack[planet.type] -= 1;
      }
    }
    s.sectors.push(home);
  });

  let seed = s.rngSeed;
  for (const ring of [1, 2, 3] as Ring[]) {
    const shuffled = shuffle(RING_TILE_IDS[ring], seed);
    s.stacks[ring] = shuffled.items;
    seed = shuffled.seed;
  }
  s.rngSeed = seed;
  setUpWarfare(s, true);
  s.players.forEach((p) => {
    const home = s.sectors.find((x) => x.kind === 'home' && x.owner === p.id)!;
    setUpSpecies(s, p, home);
    p.discsOnTrack -= 1;
  });
  // The Galactic Center hides a discovery under its defenses.
  const center = s.sectors[0]!;
  const prize = s.discoveryBag.shift();
  if (prize) {
    center.discovery = true;
    s.discoveryTiles['0,0'] = prize;
  }
  // Diplomacy needs at least 3 players; by default it is on with 4, as in the board game.
  s.diplomacy = s.players.length >= 3 && (s.diplomacy ?? s.players.length >= 4);
  s.proposals = [];
  s.traitor = null;
  s.status = 'playing';
  s.phase = 'actions';
  s.upkeepPending = [];
  s.round = 1;
  s.activeSeat = 0;
  s.firstPasserSeat = null;
  s.log.push({ round: 1, text: 'The game has started. Round 1.' });
  return null;
}

// ---- Turn helpers ------------------------------------------------------------------

function findPlayer(s: GameState, playerId: string): Player | undefined {
  return s.players.find((p) => p.id === playerId);
}

/** Checks that `playerId` may start an action now. */
function requireAction(s: GameState, playerId: string, allowReaction = false): Player | string {
  if (s.status !== 'playing') return 'The game is not running.';
  const me = findPlayer(s, playerId);
  if (!me) return 'You are not in this game.';
  if (s.phase === 'upkeep') return 'The round is in upkeep; actions start again next round.';
  if (s.pending) {
    return s.pending.playerId === playerId ? 'Place or discard your explored sector first.' : 'It is not your turn.';
  }
  if (me.seat !== s.activeSeat) return 'It is not your turn.';
  if (me.passed && !allowReaction) return 'You have passed: only Upgrade, Build or Move (one each) are allowed as reactions.';
  return me;
}

/** Ships cost less for some species, and with Orbital Yards; never below 1. */
function shipDiscount(p: Pick<Player, 'techs'> & Partial<Pick<Player, 'species'>>): number {
  return (p.techs.includes('orbital-yards') ? 1 : 0) + speciesOf(p).shipDiscount;
}

/** Every action costs a disc from the influence track, which raises upkeep. */
function spendActionDisc(me: Player): string | null {
  if (me.discsOnTrack <= 0) return 'No influence discs left: you can only pass.';
  me.discsOnTrack -= 1;
  me.discsOnActions += 1;
  return null;
}

/** Remove a disc from a sector: its population goes back to the tracks. */
function releaseSector(sector: Sector, owner: Player): void {
  for (const planet of sector.planets) {
    if (planet.cube) {
      owner.populationOnTrack[planet.cube] += 1;
      planet.cube = null;
    }
  }
  sector.owner = null;
}

// ---- Actions -----------------------------------------------------------------------

function explore(s: GameState, playerId: string, zone: Hex): string | null {
  const me = requireAction(s, playerId);
  if (typeof me === 'string') return me;
  if (!explorableZones(s, playerId).some((z) => hexEquals(z, zone))) {
    return 'You can only explore an empty zone that a wormhole of one of your sectors points to.';
  }
  const ring = ringOf(zone);
  if (s.stacks[ring].length === 0 && s.discards[ring].length === 0) return `There are no ring ${roman(ring)} sectors left.`;
  const err = spendActionDisc(me);
  if (err) return err;

  if (s.stacks[ring].length === 0) {
    const reshuffled = shuffle(s.discards[ring], s.rngSeed);
    s.stacks[ring] = reshuffled.items;
    s.rngSeed = reshuffled.seed;
    s.discards[ring] = [];
  }
  const tileId = s.stacks[ring].shift() as string;
  const rotations = validRotations(s, playerId, zone, tileId);
  if (rotations.length === 0) {
    s.discards[ring].push(tileId);
    s.log.push({ round: s.round, text: `${me.name} explored a ring ${roman(ring)} sector that could not connect, and discarded it.` });
    advanceTurn(s);
    return null;
  }
  s.pending = { playerId, q: zone.q, r: zone.r, ring, tileId, rotations };
  return null;
}

function requirePending(s: GameState, playerId: string) {
  if (!s.pending || s.pending.playerId !== playerId) return null;
  return { pending: s.pending, me: findPlayer(s, playerId) as Player };
}

function placeSector(s: GameState, playerId: string, rotation: number, takeControl: boolean): string | null {
  const ctx = requirePending(s, playerId);
  if (!ctx) return 'You have no explored sector to place.';
  const { pending, me } = ctx;
  if (!pending.rotations.includes(rotation)) return 'That rotation does not connect to one of your sectors.';
  const sector = newSector(pending.tileId, pending, rotation, 'sector');
  s.sectors.push(sector);
  spawnGuards(s, sector);
  s.pending = null;
  // Guards that would fight the explorer; allied Ancients let them straight in.
  const guards = tile(sector.tileId).guards.filter((g) => !friendly(s, playerId, g)).length;
  const allies = tile(sector.tileId).guards.length - guards;
  let text = `${me.name} explored ring ${roman(pending.ring)} and placed a ${sector.vp} VP sector`;
  if (guards > 0) text += ` guarded by ${guards} ship${guards === 1 ? '' : 's'}`;
  if (allies > 0) text += ` with ${allies} allied Ancient${allies === 1 ? '' : 's'}`;
  if (tile(sector.tileId).discovery) {
    const found = s.discoveryBag.shift();
    if (found) {
      sector.discovery = true;
      s.discoveryTiles[`${sector.q},${sector.r}`] = found;
      // Unguarded: the explorer takes it now. Guarded: it waits for whoever beats the guards.
      if (guards === 0) {
        takeDiscovery(s, me, sector);
        text += ', found a discovery';
      } else {
        text += ' over a discovery';
      }
    }
  }
  if (takeControl && guards === 0 && me.discsOnTrack > 0) {
    sector.owner = playerId;
    me.discsOnTrack -= 1;
    text += ' and took control of it';
  }
  s.log.push({ round: s.round, text: `${text}.` });
  advanceTurn(s);
  return null;
}

function discardSector(s: GameState, playerId: string): string | null {
  const ctx = requirePending(s, playerId);
  if (!ctx) return 'You have no explored sector to discard.';
  s.discards[ctx.pending.ring].push(ctx.pending.tileId);
  s.pending = null;
  s.log.push({ round: s.round, text: `${ctx.me.name} explored ring ${roman(ctx.pending.ring)} and discarded the sector.` });
  advanceTurn(s);
  return null;
}

function influence(s: GameState, playerId: string, steps: InfluenceStep[]): string | null {
  const me = requireAction(s, playerId);
  if (typeof me === 'string') return me;
  const influenceLimit = activationsFor(me, 'influence');
  if (!Array.isArray(steps) || steps.length > influenceLimit) {
    return `Influence moves at most ${influenceLimit} discs.`;
  }
  const err = spendActionDisc(me);
  if (err) return err;

  const used = new Set<string>();
  const changes: string[] = [];
  for (const step of steps) {
    // Lift the disc.
    if (step.from === 'track') {
      if (me.discsOnTrack <= 0) return 'No influence discs left on your track.';
      me.discsOnTrack -= 1;
    } else {
      const from = sectorAt(s, step.from);
      if (from && used.has(`${from.q},${from.r}`)) return 'Each sector can be used once per Influence action.';
      if (!from || from.owner !== playerId) return 'You can only take a disc back from a sector you control.';
      const key = `${from.q},${from.r}`;
      used.add(key);
      releaseSector(from, me);
      changes.push(`left a ${from.vp} VP sector`);
    }
    // Put it down.
    if (step.to === 'track') {
      me.discsOnTrack += 1;
    } else {
      const to = sectorAt(s, step.to);
      if (!to) return 'That sector is not on the map.';
      const key = `${to.q},${to.r}`;
      if (used.has(key)) return 'Each sector can be used once per Influence action.';
      if (!influenceTargets(s, playerId).some((t) => hexEquals(t, to))) {
        return hostileShipsAt(s, to, playerId).length > 0
          ? 'Enemy ships are in that sector: defeat them first.'
          : 'You can only influence an uncontrolled sector connected by a wormhole to one of yours, or one where only you have ships.';
      }
      used.add(key);
      to.owner = playerId;
      changes.push(`took a ${to.vp} VP sector`);
    }
  }
  const flipped = Math.min(speciesOf(me).colonyShips - me.colonyShips, COLONY_SHIPS_PER_INFLUENCE);
  me.colonyShips += flipped;
  if (flipped > 0) changes.push(`readied ${flipped} colony ship${flipped === 1 ? '' : 's'}`);
  s.log.push({ round: s.round, text: `${me.name} used Influence${changes.length ? `: ${changes.join(', ')}` : ''}.` });
  advanceTurn(s);
  return null;
}

/**
 * Colony ships move a cube from a population track onto a planet in a sector you control.
 * Allowed any time during the action phase, not only on your turn, so nobody waits for it.
 */
function colonize(s: GameState, playerId: string, at: Hex, planetIndex: number, cube: Resource): string | null {
  if (s.status !== 'playing') return 'The game is not running.';
  const me = findPlayer(s, playerId);
  if (!me) return 'You are not in this game.';
  if (me.passed || s.phase !== 'actions') return 'You have passed this round.';
  if (me.colonyShips <= 0) return 'No colony ships left this round. Influence readies two of them.';
  const sector = sectorAt(s, at);
  if (!sector || sector.owner !== playerId) return 'You can only colonize sectors you control.';
  const planet = sector.planets[planetIndex];
  if (!planet) return 'There is no such planet.';
  if (planet.cube) return 'That planet is already populated.';
  if (!RESOURCES.includes(cube)) return 'Unknown resource.';
  if (planet.type === 'orbital') {
    if (cube === 'materials') return 'Orbitals hold money or science cubes.';
  } else {
    if (planet.advanced && !speciesOf(me).advancedWithoutTech && !me.techs.includes('metasynthesis')) {
      const needed = ADVANCED_PLANET_TECH[planet.type === 'wild' ? cube : planet.type];
      if (!me.techs.includes(needed)) return `Advanced planets need ${TECHS[needed]?.name ?? 'a tech'} first.`;
    }
    if (planet.type !== 'wild' && planet.type !== cube) return `That is a ${planet.type} planet.`;
  }
  if (me.populationOnTrack[cube] <= 0) return `No ${cube} cubes left on your track.`;
  me.populationOnTrack[cube] -= 1;
  me.colonyShips -= 1;
  planet.cube = cube;
  s.log.push({ round: s.round, text: `${me.name} settled a ${cube} ${planet.type === 'orbital' ? 'orbital' : 'planet'}.` });
  return null;
}

/** Trade at 3:1, any time during the game. */
function trade(s: GameState, playerId: string, from: Resource, to: Resource, amount: number): string | null {
  if (s.status !== 'playing') return 'The game is not running.';
  const me = findPlayer(s, playerId);
  if (!me) return 'You are not in this game.';
  if (!RESOURCES.includes(from) || !RESOURCES.includes(to) || from === to) return 'Pick two different resources.';
  if (!Number.isInteger(amount) || amount < 1 || amount > 50) return 'Trade a whole number, at least 1.';
  const cost = amount * tradeRate(me);
  if (me.storage[from] < cost) return `You need ${cost} ${from} for that.`;
  me.storage[from] -= cost;
  me.storage[to] += amount;
  s.log.push({ round: s.round, text: `${me.name} traded ${cost} ${from} for ${amount} ${to}.` });
  if (s.phase === 'upkeep') refreshUpkeep(s);
  return null;
}

/** During upkeep, a player who can't pay may give up a sector of their choice. */
function abandonSector(s: GameState, playerId: string, at: Hex): string | null {
  if (s.status !== 'playing' || s.phase !== 'upkeep') return 'You can only give up sectors during upkeep.';
  const me = findPlayer(s, playerId);
  if (!me) return 'You are not in this game.';
  if (!s.upkeepPending.includes(playerId)) return 'You can pay your upkeep, so you keep your sectors.';
  const sector = sectorAt(s, at);
  if (!sector || sector.owner !== playerId) return 'You can only give up a sector you control.';
  releaseSector(sector, me);
  me.discsOnTrack += 1;
  s.log.push({ round: s.round, text: `${me.name} gave up a ${sector.vp} VP sector to pay upkeep.` });
  refreshUpkeep(s);
  return null;
}

/** Research one tech from the market, paying science (cheaper for each tech you own in its category). */
function research(s: GameState, playerId: string, techId: string, also?: string): string | null {
  const me = requireAction(s, playerId);
  if (typeof me === 'string') return me;
  const ids = also ? [techId, also] : [techId];
  if (ids.length > activationsFor(me, 'research')) return 'Research takes one tech.';
  // Bought one after the other: the first one already makes the second cheaper.
  const owned = [...me.techs];
  const market = [...s.techMarket];
  let total = 0;
  const bought: string[] = [];
  for (const id of ids) {
    const t = TECHS[id];
    if (!t || !market.includes(id)) return 'That tech is not in the market.';
    if (owned.includes(id)) return `You already have ${t.name}.`;
    const cost = techCost(id, owned);
    total += cost;
    if (me.storage.science < total) return ids.length > 1 ? `Those cost ${total} science together.` : `${t.name} costs ${cost} science.`;
    owned.push(id);
    market.splice(market.indexOf(id), 1);
    bought.push(`${t.name} for ${cost}`);
  }
  const err = spendActionDisc(me);
  if (err) return err;
  me.storage.science -= total;
  me.techs = owned;
  s.techMarket = market;
  s.log.push({ round: s.round, text: `${me.name} researched ${bought.join(' and ')} science.` });
  for (const id of ids) applyInstantTech(s, me, id);
  advanceTurn(s);
  return null;
}


/** Put up to 2 parts on your blueprints; taking parts off is free. */
function upgrade(s: GameState, playerId: string, changes: { ship: ShipType; slot: number; part: string | null }[]): string | null {
  const me = requireAction(s, playerId, true);
  if (typeof me === 'string') return me;
  const limit = activationsFor(me, 'upgrade');
  if (!Array.isArray(changes) || changes.length === 0) return 'Choose at least one change.';
  if (changes.filter((c) => c.part !== null).length > limit) return `${me.passed ? 'A reaction' : 'Upgrade'} places at most ${limit} part${limit === 1 ? '' : 's'}.`;
  const next: Blueprints = structuredClone(me.blueprints);
  for (const c of changes) {
    if (!SHIP_TYPES.includes(c.ship)) return 'Unknown ship type.';
    const bp = next[c.ship];
    if (!Number.isInteger(c.slot) || c.slot < 0 || c.slot >= bp.length) return 'No such slot.';
    bp[c.slot] = c.part;
  }
  for (const t of SHIP_TYPES) {
    const problem = blueprintProblem(t, next[t], me.techs, me.ancientParts);
    if (problem) return problem;
  }
  const ancient = ancientPartsProblem(next, me.ancientParts);
  if (ancient) return ancient;
  const err = spendActionDisc(me);
  if (err) return err;
  me.blueprints = next;
  const placed = changes.filter((c) => c.part !== null).length;
  s.log.push({ round: s.round, text: `${me.name} ${me.passed ? 'reacted: ' : ''}upgraded their ship designs (${placed} new part${placed === 1 ? '' : 's'}).` });
  advanceTurn(s);
  return null;
}

export function buildCost(p: Pick<Player, 'techs'> & Partial<Pick<Player, 'species'>>, type: ShipType): number {
  return Math.max(1, SHIP_CLASSES[type].cost - shipDiscount(p));
}

/** Build up to 2 ships in sectors you control, paying materials. */
function build(s: GameState, playerId: string, builds: { ship: ShipType | StructureKind; q: number; r: number }[]): string | null {
  const me = requireAction(s, playerId, true);
  if (typeof me === 'string') return me;
  const limit = activationsFor(me, 'build');
  if (!Array.isArray(builds) || builds.length === 0) return 'Choose what to build.';
  if (builds.length > limit) return `${me.passed ? 'A reaction' : 'Build'} makes at most ${limit} thing${limit === 1 ? '' : 's'}.`;
  let cost = 0;
  for (const b of builds) {
    const sector = sectorAt(s, b);
    if (!sector || sector.owner !== playerId) return 'You can only build in sectors you control.';
    if (b.ship === 'orbital' || b.ship === 'monolith') {
      const st = STRUCTURES[b.ship];
      if (!me.techs.includes(st.tech)) return `${st.name}s need the ${TECHS[st.tech]?.name ?? st.name} tech first.`;
      const twice = builds.filter((x) => x.ship === b.ship && x.q === b.q && x.r === b.r).length > 1;
      if (twice || sector.structures.includes(b.ship)) return `A sector holds at most one ${st.name}.`;
      cost += st.cost;
      continue;
    }
    if (!SHIP_TYPES.includes(b.ship)) return 'Unknown ship type.';
    const have = s.ships.filter((x) => x.owner === playerId && x.type === b.ship).length;
    const adding = builds.filter((x) => x.ship === b.ship).length;
    if (have + adding > SHIP_CLASSES[b.ship].limit) return `You can have at most ${SHIP_CLASSES[b.ship].limit} ${SHIP_CLASSES[b.ship].name}s.`;
    cost += buildCost(me, b.ship);
  }
  if (me.storage.materials < cost) return `That costs ${cost} materials.`;
  const err = spendActionDisc(me);
  if (err) return err;
  me.storage.materials -= cost;
  const names: string[] = [];
  for (const b of builds) {
    if (b.ship === 'orbital' || b.ship === 'monolith') {
      placeStructure(sectorAt(s, b)!, b.ship);
      names.push(`${b.ship === 'orbital' ? 'an' : 'a'} ${STRUCTURES[b.ship].name}`);
    } else {
      addShip(s, playerId, b.ship, b);
      names.push(`${/^[AEIOU]/.test(SHIP_CLASSES[b.ship].name) ? 'an' : 'a'} ${SHIP_CLASSES[b.ship].name}`);
    }
  }
  s.log.push({ round: s.round, text: `${me.name} ${me.passed ? 'reacted: ' : ''}built ${names.join(' and ')}.` });
  advanceTurn(s);
  return null;
}

/**
 * Move up to 3 times; each activation moves one ship up to its drive's range through
 * wormholes. Hostile ships pin yours (one each), and entering their sector ends the move.
 */
function moveShips(s: GameState, playerId: string, moves: { shipId: string; path: Hex[] }[]): string | null {
  const me = requireAction(s, playerId, true);
  if (typeof me === 'string') return me;
  const limit = activationsFor(me, 'move');
  if (!Array.isArray(moves) || moves.length === 0) return 'Choose a ship to move.';
  if (moves.length > limit) return `${me.passed ? 'A reaction' : 'Move'} makes at most ${limit} move${limit === 1 ? '' : 's'}.`;
  const work = structuredClone(s.ships);
  const board = { sectors: s.sectors, ships: work, players: s.players };
  for (const m of moves) {
    const ship = work.find((x) => x.id === m.shipId);
    if (!ship || ship.owner !== playerId) return 'You can only move your own ships.';
    const range = shipStats(s, ship).move;
    if (!Array.isArray(m.path) || m.path.length === 0) return 'Choose where to move.';
    if (m.path.length > range) return `That ship moves at most ${range}.`;
    if (unpinnedCount(board, ship, playerId) <= 0) return 'That ship is pinned by enemy ships.';
    let here = sectorAt(s, ship);
    for (let i = 0; i < m.path.length; i++) {
      const step = m.path[i]!;
      const next = here && connectedNeighbors(s, here).find((n) => n.q === step.q && n.r === step.r);
      if (!here || !next) return 'Ships move one wormhole connection at a time.';
      if (i < m.path.length - 1 && hostileShipsAt(board, next, playerId).length > 0) return 'Ships must stop when they meet enemy ships.';
      here = next;
    }
    ship.q = here!.q;
    ship.r = here!.r;
  }
  const err = spendActionDisc(me);
  if (err) return err;
  s.ships = work;
  s.log.push({ round: s.round, text: `${me.name} ${me.passed ? 'reacted: ' : ''}moved ${moves.length === 1 ? 'a ship' : `${moves.length} ships`}.` });
  // Moving into a partner's sector, or next to their ships, is an act of aggression.
  for (const m of moves) {
    const end = m.path[m.path.length - 1]!;
    const sector = sectorAt(s, end);
    for (const other of s.players) {
      if (other.id === playerId || !inRelations(me, other)) continue;
      const theirs = sector?.owner === other.id || s.ships.some((x) => x.owner === other.id && x.q === end.q && x.r === end.r);
      if (theirs) breakRelations(s, me, other);
    }
  }
  advanceTurn(s);
  return null;
}

/** The first player to pass this round gets this much money and starts the next round. */
export const FIRST_PASS_BONUS = 2;

function pass(s: GameState, playerId: string, reactions: boolean): string | null {
  const me = requireAction(s, playerId);
  if (typeof me === 'string') return me;
  me.passed = true;
  me.reactions = reactions;
  let text = `${me.name} passed`;
  if (s.firstPasserSeat === null) {
    s.firstPasserSeat = me.seat;
    me.storage.money += FIRST_PASS_BONUS;
    text += ` first (+${FIRST_PASS_BONUS} money, starts next round)`;
  }
  s.log.push({ round: s.round, text: `${text}.` });
  advanceTurn(s);
  return null;
}

function skipReaction(s: GameState, playerId: string, rest: boolean): string | null {
  const me = requireAction(s, playerId, true);
  if (typeof me === 'string') return me;
  if (!me.passed) return 'Pass first; reactions come after passing.';
  if (rest) {
    me.reactions = false;
    s.log.push({ round: s.round, text: `${me.name} is done reacting this round.` });
  }
  advanceTurn(s);
  return null;
}

// ---- Round flow --------------------------------------------------------------------

/** A passed player gets reaction turns while they want them and have a disc to spend. */
function wantsReaction(p: Player): boolean {
  return p.passed && p.reactions && p.discsOnTrack > 0;
}

/**
 * Hand the turn on. Once everyone has passed the action phase ends at once; until then
 * the turn goes round to players still acting, and to passed players who may react.
 */
function advanceTurn(s: GameState): void {
  if (s.players.every((p) => p.passed)) {
    endRound(s);
    return;
  }
  const count = s.players.length;
  for (let step = 1; step <= count; step++) {
    const seat = (s.activeSeat + step) % count;
    const p = s.players.find((x) => x.seat === seat);
    if (p && (!p.passed || wantsReaction(p))) {
      s.activeSeat = seat;
      return;
    }
  }
}

/** Can't pay upkeep, but could still trade or give something up. */
export function isShortOnUpkeep(s: Pick<GameState, 'sectors'>, p: Player): boolean {
  if (upkeepBalance(p) >= 0) return false;
  const canTrade = p.storage.science >= tradeRate(p) || p.storage.materials >= tradeRate(p);
  const canGiveUp = s.sectors.some((x) => x.owner === p.id);
  return canTrade || canGiveUp;
}

/** Everyone has passed: fight, then start upkeep. Upkeep waits only for players who can't pay. */
function endRound(s: GameState): void {
  runCombatPhase(s);
  awardGuardedDiscoveries(s);
  s.phase = 'upkeep';
  s.upkeepPending = s.players.filter((p) => isShortOnUpkeep(s, p)).map((p) => p.id);
  if (s.upkeepPending.length > 0) {
    const names = s.players.filter((p) => s.upkeepPending.includes(p.id)).map((p) => p.name);
    s.log.push({ round: s.round, text: `Upkeep: ${names.join(' and ')} can't pay yet and must trade or give up sectors.` });
  }
  refreshUpkeep(s);
}

/** Drop players who can now pay; once nobody is short, finish the round. */
function refreshUpkeep(s: GameState): void {
  s.upkeepPending = s.upkeepPending.filter((id) => {
    const p = findPlayer(s, id);
    return !!p && isShortOnUpkeep(s, p);
  });
  if (s.upkeepPending.length === 0) finishRound(s);
}

/** Pay upkeep, collect science and materials, clean up, then the next round (or the end). */
function finishRound(s: GameState): void {
  for (const p of [...s.players].sort((a, b) => a.seat - b.seat)) {
    const cost = upkeep(p);
    // Only someone with nothing left to trade or give up can still be short: they end at 0.
    p.storage.money = Math.max(0, upkeepBalance(p));
    s.log.push({ round: s.round, text: `Upkeep: ${p.name} paid ${cost} and has ${p.storage.money} money.` });
  }
  for (const p of s.players) {
    p.storage.science += production(p, 'science');
    p.storage.materials += production(p, 'materials');
    p.discsOnTrack += p.discsOnActions;
    p.discsOnActions = 0;
    p.colonyShips = speciesOf(p).colonyShips;
    p.passed = false;
    p.reactions = true;
  }
  s.phase = 'actions';
  s.upkeepPending = [];
  const draw = s.techBag.splice(0, TECH_ROUND_DRAW[s.players.length] ?? 4);
  s.techMarket = [...s.techMarket, ...draw].sort();
  s.scoreHistory = [...(s.scoreHistory ?? []), scores(s)];

  if (s.round >= ROUNDS) {
    finish(s);
    return;
  }
  s.round += 1;
  s.activeSeat = s.firstPasserSeat ?? 0;
  s.firstPasserSeat = null;
  s.log.push({ round: s.round, text: `Round ${s.round} begins.` });
}

/** Most VP wins; a tie goes to the most resources left (money + science + materials). */
function finish(s: GameState): void {
  s.status = 'finished';
  const sc = scores(s);
  const best = Math.max(...Object.values(sc));
  const tied = s.players.filter((p) => sc[p.id] === best);
  const wealth = (p: Player) => p.storage.money + p.storage.science + p.storage.materials;
  const richest = Math.max(...tied.map(wealth));
  s.winnerIds = tied.filter((p) => wealth(p) === richest).map((p) => p.id);
  const names = s.players.filter((p) => s.winnerIds.includes(p.id)).map((p) => p.name);
  const tieNote = tied.length > 1 ? ` (tie on VP, broken by resources left)` : '';
  s.log.push({ round: s.round, text: `Game over. Winner: ${names.join(' and ')} with ${best} VP${tieNote}.` });
}

/** Rare techs that do something the moment they are gained, by research or for free. */
function applyInstantTech(s: GameState, me: Player, id: string): void {
  if (id === 'quantum-grid') me.discsOnTrack += 2;
  if (id === 'xeno-archive') {
    const found = s.discoveryBag.shift();
    const home = s.sectors.find((x) => x.kind === 'home' && x.owner === me.id) ?? s.sectors[0]!;
    if (found) {
      me.discoveries.push({ id: found, status: 'new', q: home.q, r: home.r });
      s.log.push({ round: s.round, text: `${me.name} found a discovery in the Xeno Archive.` });
    }
  }
}

// ---- Diplomacy ---------------------------------------------------------------------------

function setDiplomacy(s: GameState, playerId: string, on: boolean): string | null {
  if (s.status !== 'lobby') return 'Diplomacy is set in the lobby.';
  if (s.hostId !== playerId) return 'Only the host can change that.';
  s.diplomacy = on;
  return null;
}

export function inRelations(a: Pick<Player, 'id' | 'ambassadors'>, b: Pick<Player, 'id' | 'ambassadors'>): boolean {
  return (a.ambassadors ?? []).some((x) => x.from === b.id) || (b.ambassadors ?? []).some((x) => x.from === a.id);
}

function freeSlots(p: Player): number {
  return speciesOf(p).reputationSlots - p.reputation.length - p.ambassadors.length;
}

/**
 * Why `a` and `b` can't form diplomatic relations right now, or null if they can:
 * their controlled sectors must touch through a wormhole connection, neither may have
 * ships in the other's sectors or alongside the other's ships, and both need a free
 * reputation slot. The traitor can't.
 */
export function diplomacyProblem(s: Pick<GameState, 'sectors' | 'ships' | 'diplomacy' | 'traitor' | 'status'>, a: Player, b: Player): string | null {
  if (!s.diplomacy) return 'Diplomacy is off in this game.';
  if (a.id === b.id) return 'Pick another player.';
  if (inRelations(a, b)) return 'You already have relations.';
  if (s.traitor === a.id || s.traitor === b.id) return `${s.traitor === a.id ? 'You hold' : `${b.name} holds`} the Traitor tile.`;
  const mineA = s.sectors.filter((x) => x.owner === a.id);
  const mineB = s.sectors.filter((x) => x.owner === b.id);
  if (!mineA.some((x) => mineB.some((y) => wormholeConnected(x, y)))) return 'Your sectors must be connected by a wormhole.';
  const intrudes = (p: Player, q: Player) =>
    s.ships.some((x) => x.owner === p.id && (s.sectors.some((y) => y.owner === q.id && y.q === x.q && y.r === x.r) || s.ships.some((z) => z.owner === q.id && z.q === x.q && z.r === x.r)));
  if (intrudes(a, b) || intrudes(b, a)) return 'Ships are in each other\'s space.';
  if (freeSlots(a) <= 0 || freeSlots(b) <= 0) return `${freeSlots(a) <= 0 ? 'You have' : `${b.name} has`} no free reputation slot.`;
  return null;
}

/** On your turn, offer relations to a neighbour. Free: it doesn't use your action. */
function proposeDiplomacy(s: GameState, playerId: string, to: string, cube: Resource): string | null {
  const me = requireAction(s, playerId);
  if (typeof me === 'string') return me;
  const other = findPlayer(s, to);
  if (!other) return 'No such player.';
  const problem = diplomacyProblem(s, me, other);
  if (problem) return problem;
  if (!RESOURCES.includes(cube) || me.populationOnTrack[cube] <= 0) return 'Pick a population track with a cube to send.';
  if (s.proposals.some((x) => (x.from === me.id && x.to === to) || (x.from === to && x.to === me.id))) return 'There is already an offer between you.';
  s.proposals.push({ from: me.id, to, cube });
  s.log.push({ round: s.round, text: `${me.name} offered diplomatic relations to ${other.name}.` });
  return null;
}

/** Answer an offer any time; accepting sends your own ambassador back. */
function answerDiplomacy(s: GameState, playerId: string, from: string, accept: boolean, cube?: Resource): string | null {
  if (s.status !== 'playing') return 'The game is not running.';
  const me = findPlayer(s, playerId);
  const other = findPlayer(s, from);
  const i = s.proposals.findIndex((x) => x.from === from && x.to === playerId);
  if (!me || !other || i < 0) return 'No such offer.';
  const offer = s.proposals[i]!;
  if (!accept) {
    s.proposals.splice(i, 1);
    s.log.push({ round: s.round, text: `${me.name} declined ${other.name}'s offer of relations.` });
    return null;
  }
  if (!cube || !RESOURCES.includes(cube) || me.populationOnTrack[cube] <= 0) return 'Pick a population track with a cube to send.';
  const problem = diplomacyProblem(s, me, other);
  if (problem) return problem;
  if (other.populationOnTrack[offer.cube] <= 0) return `${other.name} has no ${offer.cube} cube left to send.`;
  s.proposals.splice(i, 1);
  other.populationOnTrack[offer.cube] -= 1;
  me.ambassadors.push({ from: other.id, cube: offer.cube });
  me.populationOnTrack[cube] -= 1;
  other.ambassadors.push({ from: me.id, cube });
  s.log.push({ round: s.round, text: `${me.name} and ${other.name} exchanged ambassadors.` });
  return null;
}

/** Ambassadors go home (their cubes back to the senders' tracks); the aggressor becomes the traitor. */
function breakRelations(s: GameState, aggressor: Player, victim: Player): void {
  for (const [holder, sender] of [[aggressor, victim], [victim, aggressor]] as const) {
    for (const amb of holder.ambassadors.filter((x) => x.from === sender.id)) sender.populationOnTrack[amb.cube] += 1;
    holder.ambassadors = holder.ambassadors.filter((x) => x.from !== sender.id);
  }
  s.traitor = aggressor.id;
  s.proposals = s.proposals.filter((x) => x.from !== aggressor.id && x.to !== aggressor.id);
  s.log.push({ round: s.round, text: `${aggressor.name} broke relations with ${victim.name} and is now the traitor (−2 VP).` });
}

// ---- Discoveries and structures -------------------------------------------------------

function placeStructure(sector: Sector, kind: StructureKind): void {
  sector.structures.push(kind);
  // An Orbital is one more population square, for money or science.
  if (kind === 'orbital') sector.planets.push({ type: 'orbital', advanced: false, cube: null });
}

/** Move the face-down tile on `sector` to `p`, still to be decided on. */
function takeDiscovery(s: GameState, p: Player, sector: Sector): void {
  const key = `${sector.q},${sector.r}`;
  const id = s.discoveryTiles[key];
  if (!id) return;
  delete s.discoveryTiles[key];
  sector.discovery = false;
  p.discoveries.push({ id, status: 'new', q: sector.q, r: sector.r });
}

/** After combat: a discovery whose guards are gone goes to the sector's controller (or the only fleet there). */
export function awardGuardedDiscoveries(s: GameState): void {
  for (const sector of s.sectors) {
    if (!sector.discovery) continue;
    const here = shipsAt(s, sector);
    const fleets = [...new Set(here.filter((x) => x.type !== null).map((x) => x.owner))];
    const winnerId = sector.owner ?? (fleets.length === 1 ? fleets[0] : null);
    const winner = winnerId ? findPlayer(s, winnerId) : undefined;
    if (!winner) continue;
    // Guards still there keep it, unless they are the winner's allies.
    if (here.some((x) => x.type === null && !friendly(s, winner.id, x.owner))) continue;
    takeDiscovery(s, winner, sector);
    s.log.push({ round: s.round, text: `${winner.name} found a discovery in a ${sector.vp} VP sector.` });
  }
}

/**
 * Turn a found tile over for its reward, or keep it face down for 2 VP. Like colonizing,
 * this can be done any time while the game runs, so nobody waits on it. Tiles never
 * decided on count as kept.
 */
function resolveDiscovery(s: GameState, playerId: string, index: number, keep: boolean): string | null {
  if (s.status !== 'playing') return 'The game is not running.';
  const me = findPlayer(s, playerId);
  if (!me) return 'You are not in this game.';
  const found = Number.isInteger(index) ? me.discoveries[index] : undefined;
  if (!found || found.status !== 'new') return 'No such discovery waiting.';
  const def = DISCOVERIES[found.id];
  if (!def) return 'Unknown discovery.';
  if (keep) {
    found.status = 'kept';
    s.log.push({ round: s.round, text: `${me.name} kept a discovery for ${DISCOVERY_VP} VP.` });
    return null;
  }
  const err = applyReward(s, me, found);
  if (err) return err;
  found.status = 'used';
  s.log.push({ round: s.round, text: `${me.name} used a discovery: ${def.name} (${def.text}).` });
  return null;
}

function applyReward(s: GameState, me: Player, found: { id: string; q: number; r: number }): string | null {
  const reward = DISCOVERIES[found.id]!.reward;
  const there = sectorAt(s, found);
  const home = s.sectors.find((x) => x.kind === 'home' && x.owner === me.id);
  switch (reward.kind) {
    case 'resource':
      me.storage[reward.resource] += reward.amount;
      return null;
    case 'tech': {
      const options = s.techMarket.filter((id) => !me.techs.includes(id)).sort((a, b) => techCost(a, me.techs) - techCost(b, me.techs) || a.localeCompare(b));
      const pick = options[0];
      if (!pick) return 'There is no tech on the market you lack. Keep it for VP instead.';
      me.techs.push(pick);
      s.techMarket.splice(s.techMarket.indexOf(pick), 1);
      s.log.push({ round: s.round, text: `${me.name} learned ${TECHS[pick]!.name} from an Ancient Library.` });
      applyInstantTech(s, me, pick);
      return null;
    }
    case 'cruiser': {
      const at = there?.owner === me.id ? there : home;
      if (!at) return 'You need to control the sector it was found in, or your home sector. Keep it for VP instead.';
      if (s.ships.filter((x) => x.owner === me.id && x.type === 'cruiser').length >= SHIP_CLASSES.cruiser.limit) {
        return `You already have ${SHIP_CLASSES.cruiser.limit} Cruisers. Keep it for VP instead.`;
      }
      addShip(s, me.id, 'cruiser', at);
      return null;
    }
    case 'part':
      me.ancientParts.push(reward.part);
      return null;
    case 'structure': {
      if (!there || there.owner !== me.id) return 'You need to control the sector it was found in. Take it first, or keep it for VP.';
      if (there.structures.includes(reward.structure)) return `That sector already has a ${STRUCTURES[reward.structure].name}.`;
      placeStructure(there, reward.structure);
      return null;
    }
  }
}

// ---- Small helpers -----------------------------------------------------------------

export function roman(ring: Ring): string {
  return ['', 'I', 'II', 'III'][ring] ?? String(ring);
}

