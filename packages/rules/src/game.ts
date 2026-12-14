import { hexEquals, hexesInRadius, hexKey, hexNeighbors, type Hex } from './hex.js';
import { shuffle } from './rng.js';
import {
  ACTIONS_PER_ROUND,
  HOME_SECTOR_VALUE,
  MAP_RADIUS,
  MAX_PLAYERS,
  MIN_PLAYERS,
  PLAYER_COLORS,
  ROUNDS,
  type GameState,
  type Move,
  type MoveResult,
  type Player,
  type PlayerView,
  type Sector,
} from './types.js';

/** Home sectors on the outer ring corners, ordered so 2 or 3 players sit far apart. */
const HOME_POSITIONS: readonly Hex[] = [
  { q: MAP_RADIUS, r: 0 },
  { q: -MAP_RADIUS, r: 0 },
  { q: 0, r: -MAP_RADIUS },
  { q: 0, r: MAP_RADIUS },
];

/** Face-down sector values, scaled to the number of explorable sectors. */
function buildDeckValues(count: number): number[] {
  const pattern = [0, 1, 1, 2, 1, 0, 2, 3, 1, 2, 1, 0];
  return Array.from({ length: count }, (_, i) => pattern[i % pattern.length] as number);
}

export function createGame(id: string, seed: number, now = new Date().toISOString()): GameState {
  return {
    schemaVersion: 1,
    id,
    version: 0,
    createdAt: now,
    updatedAt: now,
    status: 'lobby',
    hostId: null,
    players: [],
    round: 0,
    activeSeat: 0,
    firstPasserSeat: null,
    sectors: [],
    sectorDeck: [],
    rngSeed: seed >>> 0,
    log: [],
    winnerIds: [],
  };
}

export function viewFor(state: GameState, playerId: string | null): PlayerView {
  const { sectorDeck, rngSeed: _seed, ...visible } = state;
  return structuredClone({ ...visible, sectorDeckCount: sectorDeck.length, you: playerId });
}

export function activePlayer(state: Pick<GameState, 'players' | 'activeSeat' | 'status'>): Player | null {
  if (state.status !== 'playing') return null;
  return state.players.find((p) => p.seat === state.activeSeat) ?? null;
}

/** Sectors the player could explore right now (ignores whose turn it is). */
export function explorableSectors(state: Pick<GameState, 'sectors'>, playerId: string): Sector[] {
  const owned = state.sectors.filter((s) => s.owner === playerId);
  const ownedKeys = new Set(owned.map(hexKey));
  const reachable = new Set<string>();
  for (const s of owned) for (const n of hexNeighbors(s)) reachable.add(hexKey(n));
  return state.sectors.filter(
    (s) => s.kind === 'unexplored' && s.owner === null && reachable.has(hexKey(s)) && !ownedKeys.has(hexKey(s)),
  );
}

export function scores(state: Pick<GameState, 'players' | 'sectors'>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const p of state.players) out[p.id] = 0;
  for (const s of state.sectors) if (s.owner && s.owner in out) out[s.owner] = (out[s.owner] ?? 0) + s.value;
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
    case 'join':
      return join(s, playerId, move.name);
    case 'start':
      return start(s, playerId);
    case 'explore':
      return explore(s, playerId, { q: move.q, r: move.r });
    case 'pass':
      return pass(s, playerId);
    default:
      return 'Unknown move.';
  }
}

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
    actionsLeft: ACTIONS_PER_ROUND,
    passed: false,
  });
  if (!s.hostId) s.hostId = playerId;
  s.log.push({ round: 0, text: `${name} joined.` });
  return null;
}

function start(s: GameState, playerId: string): string | null {
  if (s.status !== 'lobby') return 'The game has already started.';
  if (s.hostId !== playerId) return 'Only the host can start the game.';
  if (s.players.length < MIN_PLAYERS) return `Need at least ${MIN_PLAYERS} players.`;

  const homes = HOME_POSITIONS.slice(0, s.players.length);
  const sectors: Sector[] = hexesInRadius(MAP_RADIUS).map((h) => {
    if (h.q === 0 && h.r === 0) return { ...h, kind: 'center', owner: null, value: 0 };
    const homeIndex = homes.findIndex((home) => hexEquals(home, h));
    if (homeIndex >= 0) {
      return { ...h, kind: 'home', owner: s.players[homeIndex]?.id ?? null, value: HOME_SECTOR_VALUE };
    }
    return { ...h, kind: 'unexplored', owner: null, value: 0 };
  });
  const unexplored = sectors.filter((x) => x.kind === 'unexplored').length;
  const deck = shuffle(buildDeckValues(unexplored), s.rngSeed);

  s.sectors = sectors;
  s.sectorDeck = deck.items;
  s.rngSeed = deck.seed;
  s.status = 'playing';
  s.round = 1;
  s.activeSeat = 0;
  s.firstPasserSeat = null;
  s.log.push({ round: 1, text: 'The game has started. Round 1.' });
  return null;
}

function requireTurn(s: GameState, playerId: string): Player | string {
  if (s.status !== 'playing') return 'The game is not running.';
  const me = s.players.find((p) => p.id === playerId);
  if (!me) return 'You are not in this game.';
  if (me.seat !== s.activeSeat) return 'It is not your turn.';
  return me;
}

function explore(s: GameState, playerId: string, target: Hex): string | null {
  const me = requireTurn(s, playerId);
  if (typeof me === 'string') return me;
  if (me.passed) return 'You have passed this round.';
  if (me.actionsLeft <= 0) return 'You have no actions left this round. Pass.';

  const sector = s.sectors.find((x) => hexEquals(x, target));
  if (!sector) return 'That sector is not on the map.';
  if (!explorableSectors(s, playerId).some((x) => hexEquals(x, target))) {
    return 'You can only explore an unexplored sector next to one you control.';
  }
  const value = s.sectorDeck.shift();
  if (value === undefined) return 'The sector deck is empty.';

  sector.kind = 'explored';
  sector.owner = playerId;
  sector.value = value;
  me.actionsLeft -= 1;
  s.log.push({ round: s.round, text: `${me.name} explored a sector worth ${value} VP.` });
  advanceTurn(s);
  return null;
}

function pass(s: GameState, playerId: string): string | null {
  const me = requireTurn(s, playerId);
  if (typeof me === 'string') return me;
  if (me.passed) return 'You have already passed.';
  me.passed = true;
  if (s.firstPasserSeat === null) s.firstPasserSeat = me.seat;
  s.log.push({ round: s.round, text: `${me.name} passed.` });
  advanceTurn(s);
  return null;
}

/** Hand the turn to the next player who has not passed, or end the round. */
function advanceTurn(s: GameState): void {
  // A player who can no longer act passes automatically.
  for (const p of s.players) {
    if (!p.passed && (p.actionsLeft <= 0 || explorableSectors(s, p.id).length === 0)) {
      p.passed = true;
      if (s.firstPasserSeat === null) s.firstPasserSeat = p.seat;
    }
  }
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

function endRound(s: GameState): void {
  if (s.round >= ROUNDS) {
    finish(s);
    return;
  }
  s.round += 1;
  for (const p of s.players) {
    p.actionsLeft = ACTIONS_PER_ROUND;
    p.passed = explorableSectors(s, p.id).length === 0;
  }
  s.activeSeat = s.firstPasserSeat ?? 0;
  s.firstPasserSeat = null;
  s.log.push({ round: s.round, text: `Round ${s.round} begins.` });
  if (s.players.every((p) => p.passed)) {
    endRound(s);
    return;
  }
  const first = s.players.find((p) => p.seat === s.activeSeat);
  if (first?.passed) {
    s.activeSeat = (s.activeSeat + s.players.length - 1) % s.players.length;
    advanceTurn(s);
  }
}

function finish(s: GameState): void {
  s.status = 'finished';
  const sc = scores(s);
  const best = Math.max(...Object.values(sc));
  s.winnerIds = s.players.filter((p) => sc[p.id] === best).map((p) => p.id);
  const names = s.players.filter((p) => s.winnerIds.includes(p.id)).map((p) => p.name);
  s.log.push({ round: s.round, text: `Game over. Winner: ${names.join(' and ')} with ${best} VP.` });
}
