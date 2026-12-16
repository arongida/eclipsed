import {
  COLONY_SHIPS,
  COLONY_SHIPS_PER_INFLUENCE,
  INFLUENCE_ACTIVATIONS,
  INFLUENCE_DISCS,
  POPULATION_PER_TRACK,
  STARTING_STORAGE,
  TRADE_RATE,
  production,
  upkeep,
  upkeepBalance,
} from './economy.js';
import { HEX_DIRECTIONS, hexEquals, type Hex } from './hex.js';
import { explorableZones, influenceTargets, ringOf, sectorAt, validRotations } from './map.js';
import { shuffle } from './rng.js';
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
    rngSeed: seed >>> 0,
    log: [],
    winnerIds: [],
  };
}

/** Brings a game saved by an older version up to date, or returns null if it can't. */
export function upgradeState(saved: unknown): GameState | null {
  const s = saved as Partial<GameState> & { schemaVersion?: number };
  if (s?.schemaVersion === SCHEMA_VERSION) return s as GameState;
  if (s?.schemaVersion === 2) {
    // v3 added the simultaneous upkeep phase.
    return { ...(s as GameState), schemaVersion: SCHEMA_VERSION, phase: 'actions', upkeepPending: [] };
  }
  return null;
}

export function viewFor(state: GameState, playerId: string | null): PlayerView {
  const { stacks, rngSeed: _seed, ...visible } = state;
  const stackCounts = { 1: stacks[1].length, 2: stacks[2].length, 3: stacks[3].length };
  return structuredClone({ ...visible, stackCounts, you: playerId });
}

/** Whose turn it is, or null outside the action phase. */
export function activePlayer(state: Pick<GameState, 'players' | 'activeSeat' | 'status' | 'phase'>): Player | null {
  if (state.status !== 'playing' || state.phase !== 'actions') return null;
  return state.players.find((p) => p.seat === state.activeSeat) ?? null;
}

export function scores(state: Pick<GameState, 'players' | 'sectors'>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const p of state.players) out[p.id] = 0;
  for (const s of state.sectors) if (s.owner && s.owner in out) out[s.owner] = (out[s.owner] ?? 0) + s.vp;
  return out;
}

/** True when it is this player's turn and they can take an action right now. */
export function canAct(state: Pick<GameState, 'players' | 'activeSeat' | 'status' | 'phase' | 'pending'>, playerId: string): boolean {
  const p = activePlayer(state);
  return !!p && p.id === playerId && !p.passed && !state.pending;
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
    case 'pass':
      return pass(s, playerId);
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
    storage: { ...STARTING_STORAGE },
    populationOnTrack: { money: POPULATION_PER_TRACK, science: POPULATION_PER_TRACK, materials: POPULATION_PER_TRACK },
    discsOnTrack: INFLUENCE_DISCS,
    discsOnActions: 0,
    colonyShips: COLONY_SHIPS,
  });
  if (!s.hostId) s.hostId = playerId;
  s.log.push({ round: 0, text: `${name} joined.` });
  return null;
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
    guarded: kind === 'center',
  };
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
    p.discsOnTrack -= 1;
    // The home sector starts settled: one cube on each basic planet.
    for (const planet of home.planets) {
      if (!planet.advanced && planet.type !== 'wild') {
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
function requireAction(s: GameState, playerId: string): Player | string {
  if (s.status !== 'playing') return 'The game is not running.';
  const me = findPlayer(s, playerId);
  if (!me) return 'You are not in this game.';
  if (s.phase === 'upkeep') return 'The round is in upkeep; actions start again next round.';
  if (s.pending) {
    return s.pending.playerId === playerId ? 'Place or discard your explored sector first.' : 'It is not your turn.';
  }
  if (me.seat !== s.activeSeat) return 'It is not your turn.';
  if (me.passed) return 'You have passed this round.';
  return me;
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
  s.pending = null;
  let text = `${me.name} explored ring ${roman(pending.ring)} and placed a ${sector.vp} VP sector`;
  if (takeControl && me.discsOnTrack > 0) {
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
  if (!Array.isArray(steps) || steps.length > INFLUENCE_ACTIVATIONS) {
    return `Influence moves at most ${INFLUENCE_ACTIVATIONS} discs.`;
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
        return to.guarded
          ? 'That sector is guarded and cannot be influenced yet.'
          : 'You can only influence an uncontrolled sector connected by a wormhole to one of yours.';
      }
      used.add(key);
      to.owner = playerId;
      changes.push(`took a ${to.vp} VP sector`);
    }
  }
  const flipped = Math.min(COLONY_SHIPS - me.colonyShips, COLONY_SHIPS_PER_INFLUENCE);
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
  if (planet.advanced) return 'Advanced planets need a tech first.';
  if (!RESOURCES.includes(cube)) return 'Unknown resource.';
  if (planet.type !== 'wild' && planet.type !== cube) return `That is a ${planet.type} planet.`;
  if (me.populationOnTrack[cube] <= 0) return `No ${cube} cubes left on your track.`;
  me.populationOnTrack[cube] -= 1;
  me.colonyShips -= 1;
  planet.cube = cube;
  s.log.push({ round: s.round, text: `${me.name} settled a ${cube} planet.` });
  return null;
}

/** Trade at 3:1, any time during the game. */
function trade(s: GameState, playerId: string, from: Resource, to: Resource, amount: number): string | null {
  if (s.status !== 'playing') return 'The game is not running.';
  const me = findPlayer(s, playerId);
  if (!me) return 'You are not in this game.';
  if (!RESOURCES.includes(from) || !RESOURCES.includes(to) || from === to) return 'Pick two different resources.';
  if (!Number.isInteger(amount) || amount < 1 || amount > 50) return 'Trade a whole number, at least 1.';
  const cost = amount * TRADE_RATE;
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

function pass(s: GameState, playerId: string): string | null {
  const me = requireAction(s, playerId);
  if (typeof me === 'string') return me;
  me.passed = true;
  if (s.firstPasserSeat === null) s.firstPasserSeat = me.seat;
  s.log.push({ round: s.round, text: `${me.name} passed.` });
  advanceTurn(s);
  return null;
}

// ---- Round flow --------------------------------------------------------------------

/** Hand the turn to the next player who has not passed, or end the round. */
function advanceTurn(s: GameState): void {
  const count = s.players.length;
  for (let step = 1; step <= count; step++) {
    const seat = (s.activeSeat + step) % count;
    const p = s.players.find((x) => x.seat === seat);
    if (p && !p.passed) {
      s.activeSeat = seat;
      return;
    }
  }
  endRound(s);
}

/** Can't pay upkeep, but could still trade or give something up. */
export function isShortOnUpkeep(s: Pick<GameState, 'sectors'>, p: Player): boolean {
  if (upkeepBalance(p) >= 0) return false;
  const canTrade = p.storage.science >= TRADE_RATE || p.storage.materials >= TRADE_RATE;
  const canGiveUp = s.sectors.some((x) => x.owner === p.id);
  return canTrade || canGiveUp;
}

/** Everyone has passed: start upkeep. It waits only for players who can't pay. */
function endRound(s: GameState): void {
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
    p.colonyShips = COLONY_SHIPS;
    p.passed = false;
  }
  s.phase = 'actions';
  s.upkeepPending = [];

  if (s.round >= ROUNDS) {
    finish(s);
    return;
  }
  s.round += 1;
  s.activeSeat = s.firstPasserSeat ?? 0;
  s.firstPasserSeat = null;
  s.log.push({ round: s.round, text: `Round ${s.round} begins.` });
}

function finish(s: GameState): void {
  s.status = 'finished';
  const sc = scores(s);
  const best = Math.max(...Object.values(sc));
  s.winnerIds = s.players.filter((p) => sc[p.id] === best).map((p) => p.id);
  const names = s.players.filter((p) => s.winnerIds.includes(p.id)).map((p) => p.name);
  s.log.push({ round: s.round, text: `Game over. Winner: ${names.join(' and ')} with ${best} VP.` });
}

// ---- Small helpers -----------------------------------------------------------------

export function roman(ring: Ring): string {
  return ['', 'I', 'II', 'III'][ring] ?? String(ring);
}

