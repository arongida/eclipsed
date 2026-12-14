export const MAX_PLAYERS = 4;
export const MIN_PLAYERS = 2;
export const ROUNDS = 8;
export const MAP_RADIUS = 3;
export const ACTIONS_PER_ROUND = 2;
export const HOME_SECTOR_VALUE = 2;

export const PLAYER_COLORS = ['red', 'blue', 'green', 'yellow'] as const;
export type PlayerColor = (typeof PLAYER_COLORS)[number];

export type GameStatus = 'lobby' | 'playing' | 'finished';

export interface Player {
  id: string;
  name: string;
  color: PlayerColor;
  seat: number;
  /** Actions left this round. In Eclipse terms: influence discs still on the track. */
  actionsLeft: number;
  passed: boolean;
}

export type SectorKind = 'center' | 'home' | 'unexplored' | 'explored';

export interface Sector {
  q: number;
  r: number;
  kind: SectorKind;
  owner: string | null;
  /** Victory points. 0 while unexplored: the real value is still face down in the deck. */
  value: number;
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
  schemaVersion: 1;
  id: string;
  /** Number of moves applied. Used for optimistic saving. */
  version: number;
  createdAt: string;
  updatedAt: string;
  status: GameStatus;
  hostId: string | null;
  players: Player[];
  round: number;
  activeSeat: number;
  /** Seat of the first player to pass this round; they start the next round. */
  firstPasserSeat: number | null;
  sectors: Sector[];
  /** SECRET: face-down sector values, drawn when someone explores. */
  sectorDeck: number[];
  /** SECRET: seed for the deterministic random number generator. */
  rngSeed: number;
  log: LogEntry[];
  winnerIds: string[];
}

/** What one player is allowed to see. */
export type PlayerView = Omit<GameState, 'sectorDeck' | 'rngSeed'> & {
  sectorDeckCount: number;
  /** The id of the player this view was made for, or null for a spectator. */
  you: string | null;
};

export type Move =
  | { type: 'join'; name: string }
  | { type: 'start' }
  | { type: 'explore'; q: number; r: number }
  | { type: 'pass' };

export type MoveResult = { ok: true; state: GameState } | { ok: false; error: string };
