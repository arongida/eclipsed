/** Bumped when saved games can no longer be read by this version. */
export const SCHEMA_VERSION = 3;

export const MAX_PLAYERS = 4;
export const MIN_PLAYERS = 2;
export const ROUNDS = 8;
/** Zones up to this many steps from the centre can be explored. */
export const MAP_RADIUS = 4;

export const PLAYER_COLORS = ['red', 'blue', 'green', 'yellow'] as const;
export type PlayerColor = (typeof PLAYER_COLORS)[number];

export const RESOURCES = ['money', 'science', 'materials'] as const;
export type Resource = (typeof RESOURCES)[number];
export type Resources = Record<Resource, number>;

export type GameStatus = 'lobby' | 'playing' | 'finished';

/**
 * actions: players take turns.
 * upkeep: everyone has passed; players who can't pay upkeep trade and/or give up
 * sectors, all at the same time, and the next round starts once nobody is short.
 */
export type GamePhase = 'actions' | 'upkeep';

/** Ring I is next to the centre, II around it, III is everything further out. */
export type Ring = 1 | 2 | 3;

export interface Player {
  id: string;
  name: string;
  color: PlayerColor;
  seat: number;
  passed: boolean;
  storage: Resources;
  /** Population cubes still on each track. Cubes on planets raise production. */
  populationOnTrack: Resources;
  /** Influence discs still on the influence track. */
  discsOnTrack: number;
  /** Discs spent on actions this round; they come back at cleanup. */
  discsOnActions: number;
  /** Face-up colony ships. */
  colonyShips: number;
}

export interface Planet {
  /** 'wild' takes a cube of any type. */
  type: Resource | 'wild';
  /** Advanced planets need a tech before they can be colonized (step 4). */
  advanced: boolean;
  /** The track the cube on this planet came from, or null when empty. */
  cube: Resource | null;
}

export type SectorKind = 'center' | 'home' | 'sector';

export interface Sector {
  q: number;
  r: number;
  kind: SectorKind;
  tileId: string;
  /** 0–5: how many 60° steps the tile is turned clockwise. */
  rotation: number;
  vp: number;
  /** Wormholes on each edge, already rotated, indexed like HEX_DIRECTIONS. */
  wormholes: boolean[];
  planets: Planet[];
  owner: string | null;
  /** Cannot be controlled yet (the Galactic Center waits for combat in step 4). */
  guarded: boolean;
}

export interface PendingExplore {
  playerId: string;
  q: number;
  r: number;
  ring: Ring;
  tileId: string;
  /** Rotations that connect a wormhole to one of the explorer's sectors. Empty: must discard. */
  rotations: number[];
}

export interface LogEntry {
  round: number;
  text: string;
}

/**
 * The full, authoritative game state. Only the server holds this;
 * players get a {@link PlayerView} with the secret parts removed.
 */
export interface GameState {
  schemaVersion: 3;
  id: string;
  /** Number of moves applied. Used for optimistic saving. */
  version: number;
  createdAt: string;
  updatedAt: string;
  status: GameStatus;
  phase: GamePhase;
  /** During upkeep: players who still can't pay and have something they could trade or give up. */
  upkeepPending: string[];
  hostId: string | null;
  players: Player[];
  round: number;
  activeSeat: number;
  /** Seat of the first player to pass this round; they start the next round. */
  firstPasserSeat: number | null;
  sectors: Sector[];
  /** An explored tile waiting for its explorer to place or discard it. */
  pending: PendingExplore | null;
  /** SECRET: face-down sector tiles per ring. */
  stacks: Record<Ring, string[]>;
  /** Discarded tiles per ring, face up; shuffled back in when a stack runs out. */
  discards: Record<Ring, string[]>;
  /** SECRET: seed for the deterministic random number generator. */
  rngSeed: number;
  log: LogEntry[];
  winnerIds: string[];
}

/** What one player is allowed to see. */
export type PlayerView = Omit<GameState, 'stacks' | 'rngSeed'> & {
  stackCounts: Record<Ring, number>;
  /** The id of the player this view was made for, or null for a spectator. */
  you: string | null;
};

export interface InfluenceStep {
  /** 'track' or a sector you control. */
  from: 'track' | { q: number; r: number };
  /** 'track' or an uncontrolled sector connected to one of yours. */
  to: 'track' | { q: number; r: number };
}

export type Move =
  | { type: 'join'; name: string }
  | { type: 'start' }
  | { type: 'explore'; q: number; r: number }
  | { type: 'placeSector'; rotation: number; takeControl: boolean }
  | { type: 'discardSector' }
  | { type: 'influence'; steps: InfluenceStep[] }
  | { type: 'colonize'; q: number; r: number; planet: number; cube: Resource }
  | { type: 'trade'; from: Resource; to: Resource; amount: number }
  | { type: 'abandonSector'; q: number; r: number }
  | { type: 'pass' };

export type MoveResult = { ok: true; state: GameState } | { ok: false; error: string };
