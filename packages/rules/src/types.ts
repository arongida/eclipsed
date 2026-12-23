import type { Hex } from './hex.js';
import type { StructureKind } from './discovery.js';
import type { LobbySpeciesId, SpeciesId } from './species.js';
import type { Blueprints, NpcKind, ShipType } from './ships.js';

/** Bumped when saved games can no longer be read by this version. */
export const SCHEMA_VERSION = 12;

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
export type GamePhase = 'actions' | 'combat' | 'upkeep';

/** Ring I is next to the centre, II around it, III is everything further out. */
export type Ring = 1 | 2 | 3;

export interface Player {
  id: string;
  name: string;
  color: PlayerColor;
  seat: number;
  passed: boolean;
  /** After passing: still take reaction turns (Upgrade, Build or Move with one activation). */
  reactions: boolean;
  /** Chosen in the lobby; changes the starting position and a few rules. */
  species: SpeciesId;
  /** A computer player, added by the host. */
  bot?: boolean;
  /** A human seat the computer is playing for now (handy for testing, or when someone is away). */
  autopilot?: boolean;
  /** Standing orders for battles, which are fought without anyone waiting. Missing: the defaults. */
  orders?: CombatOrders;
  storage: Resources;
  /** Population cubes still on each track. Cubes on planets raise production. */
  populationOnTrack: Resources;
  /** Influence discs still on the influence track. */
  discsOnTrack: number;
  /** Discs spent on actions this round; they come back at cleanup. */
  discsOnActions: number;
  /** Which actions those discs are on. Missing for discs spent before this was recorded. */
  actionDiscs?: Partial<Record<ActionKind, number>>;
  /** Face-up colony ships. */
  colonyShips: number;
  /** Researched techs, by id. */
  techs: string[];
  blueprints: Blueprints;
  /** SECRET to other players: VP values of the reputation tiles kept. */
  reputation: number[];
  /** Discovery tiles found: waiting for a decision, used for their reward, or kept for 2 VP. */
  discoveries: FoundDiscovery[];
  /** One-of-a-kind ship parts from discoveries, usable on blueprints without research. */
  ancientParts: string[];
  /** Ambassadors received from other players: one VP each; each takes a reputation slot. */
  ambassadors: Ambassador[];
  /** Which track each rare tech was put on. */
  rareTracks?: Record<string, 'military' | 'grid' | 'nano'>;
  /** Population destroyed this round: it returns to the tracks at the end of the round. */
  graveyard?: Resources;
  /** Relics still to be cashed in for 5 resources each. */
  relics?: number;
  /** Out of the game: bankrupt, or no ships and sectors left. */
  eliminated?: boolean;
}

/**
 * Combat runs on its own at the end of the round, so instead of stopping the game for
 * every decision, each player sets standing orders that their fleets follow.
 */
export interface CombatOrders {
  /** smart: finish off ships when a hit can, else the most valuable; weakest: the most damaged; biggest: the most valuable. */
  target: 'smart' | 'weakest' | 'biggest';
  /** never; outgunned: pull out when clearly losing; firstLoss: pull out once a ship is lost. */
  retreat: 'never' | 'outgunned' | 'firstLoss';
  /** Take control of an empty sector your ships hold alone after the fighting (it uses a disc). */
  claim: boolean;
  /** manual (the default): you decide in your battles; auto: these orders do, and nobody waits for you. */
  fight?: 'manual' | 'auto';
}

export interface Ambassador {
  /** Who sent it. */
  from: string;
  /** The population cube the sender took off their own track to send it. */
  cube: Resource;
}

export interface DiplomacyProposal {
  from: string;
  to: string;
  /** The cube the proposer will send. */
  cube: Resource;
}

export interface FoundDiscovery {
  id: string;
  status: 'new' | 'used' | 'kept';
  /** The sector it was found in (where a cruiser or structure would go). */
  q: number;
  r: number;
}

/** A ship on the map: a player's, or a non-player ship (Ancient, Guardian, Center Defense). */
export interface Ship {
  id: string;
  /** A player id, or an NPC kind. */
  owner: string | NpcKind;
  /** null for NPC ships. */
  type: ShipType | null;
  q: number;
  r: number;
  /** The move (state version) it came to this sector on, to tell who was there first. */
  since?: number;
}

export interface BattleShip {
  id: string;
  owner: string;
  /** 'interceptor', 'cruiser', 'dreadnought', or an NPC kind. */
  kind: string;
  hull: number;
  /** Damage it brought along from an earlier battle this phase. */
  damage?: number;
}

export type BattleEvent =
  | { kind: 'round'; n: number }
  /** Missiles go first, once. */
  | { kind: 'missiles' }
  /** Ships turned to run: they leave the next time they'd act, and can be shot until then. */
  | { kind: 'leaving'; owner: string; ships: string[] }
  /** Ships of `owner` pulled out to a neighbouring sector they control. */
  | { kind: 'retreat'; owner: string; ships: string[]; q: number; r: number }
  | {
      kind: 'shot';
      shooter: string;
      target: string | null;
      roll: number;
      damage: number;
      hit: boolean;
      destroyed: boolean;
      /** Which die of the volley this was. */
      die?: number;
    };

export interface BattleReport {
  round: number;
  q: number;
  r: number;
  /** The two sides, with their ships as they entered the battle. */
  sides: { owner: string; ships: BattleShip[] }[];
  events: BattleEvent[];
  /** Owner left standing, or null if nobody could hurt anyone. */
  winner: string | null;
  /** Still being fought. */
  live?: true;
  /** Reputation tiles each player drew (values stay secret). */
  reputationDraws: Record<string, number>;
}

/** One die (or one point of a split one), waiting for a target. */
export interface BattleDie {
  shooter: string;
  /** Number of the die in this volley; split dice share it. */
  die: number;
  roll: number;
  damage: number;
}

/** A contested sector in the combat phase, and where its current battle stands. */
export interface Fight {
  q: number;
  r: number;
  defender: string;
  attacker: string;
  /** Index of the current battle's report in `battles`. */
  report: number;
  /** Engagement round; 0 while missiles fly. */
  round: number;
  /** Ship types in the order they act this round, and whose turn it is. */
  order: { owner: string; kind: string }[];
  at: number;
  /** The decision the battle is waiting for. */
  waiting: { playerId: string; step: 'activate'; kind: string } | { playerId: string; step: 'assign'; kind: string; dice: BattleDie[] } | null;
  /** Ship types on their way out ("owner|kind"), and where to. */
  retreating: Record<string, Hex>;
  /** Damage taken by ship. It stays for the whole combat phase. */
  damage: Record<string, number>;
  kills: Record<string, number>;
  /** Sides whose last ships ran away. */
  fled: string[];
  /** Ships each side started with. */
  start: Record<string, number>;
  /** Reputation tiles to draw once the fighting is over. */
  draws: Record<string, number>;
  /** Players who left this battle to their standing orders. */
  auto: string[];
  done: boolean;
}

/** Something to decide after the battles. */
export type CombatChoice =
  /** Pick which cubes your hits destroy. */
  | { kind: 'bombard'; q: number; r: number; playerId: string; hits: number }
  /** Take the sector, or not. */
  | { kind: 'claim'; q: number; r: number; playerId: string };

export interface CombatState {
  stage: 'battles' | 'bombard' | 'claim';
  fights: Fight[];
  choices: CombatChoice[];
  /** Sectors whose population came under attack, with the cubes they had. */
  bombed: { q: number; r: number; playerId: string; cubes: number }[];
  /** Everyone on their orders: nobody is asked anything. */
  auto?: boolean;
}

export type ActionKind = 'explore' | 'influence' | 'research' | 'upgrade' | 'build' | 'move';

export interface Planet {
  /** 'wild' takes a cube of any type; 'orbital' (from an Orbital structure) takes money or science. */
  type: Resource | 'wild' | 'orbital';
  /** Advanced planets need the matching Advanced tech before they can be colonized. */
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
  /** Legacy flag; NPC ships now guard sectors. Always false. */
  guarded: boolean;
  /** A face-down discovery tile is waiting here. */
  discovery: boolean;
  structures: StructureKind[];
}

export interface PendingExplore {
  playerId: string;
  q: number;
  r: number;
  ring: Ring;
  tileId: string;
  /** Rotations that connect a wormhole to one of the explorer's sectors. Empty: must discard. */
  rotations: number[];
  /** The other sector turned over, for species that pick one of two. */
  other?: { tileId: string; rotations: number[] } | null;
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
  schemaVersion: 12;
  /** Which numbers and tiles this game uses: 1 = started before the rules matched Second Dawn. */
  edition: 1 | 2;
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
  /** People the host removed from the lobby. They can't come back in unless the host lets them. */
  kicked?: { id: string; name: string }[];
  players: Player[];
  round: number;
  activeSeat: number;
  /** Seat of the first player to pass this round; they start the next round. */
  firstPasserSeat: number | null;
  sectors: Sector[];
  /** An explored tile waiting for its explorer to place or discard it. */
  pending: PendingExplore | null;
  /** Someone exploring more than once per action, between two sectors. */
  exploring?: { playerId: string; left: number } | null;
  /** SECRET: face-down sector tiles per ring. */
  stacks: Record<Ring, string[]>;
  /** Discarded tiles per ring, face up; shuffled back in when a stack runs out. */
  discards: Record<Ring, string[]>;
  ships: Ship[];
  nextShipId: number;
  /** Techs anyone can research now. */
  techMarket: string[];
  /** SECRET: techs still in the bag. */
  techBag: string[];
  /** SECRET: reputation tiles still in the bag (their VP values). */
  reputationBag: number[];
  /** SECRET: the discovery tile under each sector that has one, by "q,r". */
  discoveryTiles: Record<string, string>;
  /** SECRET: discovery tiles not yet placed. */
  discoveryBag: string[];
  /** Battles fought in the last combat phase, for replays. */
  battles: BattleReport[];
  /** The combat phase in progress. */
  combat: CombatState | null;
  /** Diplomacy: chosen by the host in the lobby (null = the default, on with 4 players). */
  diplomacy: boolean | null;
  proposals: DiplomacyProposal[];
  /** Who broke diplomatic relations last: -2 VP and no new relations. */
  traitor: string | null;
  /**
   * Everyone's score at the end of each round, for the end-of-game chart. Hidden until
   * the game ends, because it includes secret reputation tiles. Missing in older saves.
   */
  scoreHistory?: Record<string, number>[];
  /** SECRET: seed for the deterministic random number generator. */
  rngSeed: number;
  log: LogEntry[];
  winnerIds: string[];
}

/** What one player is allowed to see. */
export type PlayerView = Omit<GameState, 'stacks' | 'rngSeed' | 'techBag' | 'reputationBag' | 'discoveryTiles' | 'discoveryBag'> & {
  stackCounts: Record<Ring, number>;
  techBagCount: number;
  /** The id of the player this view was made for, or null for a spectator. */
  you: string | null;
  /** The host removed this viewer from the lobby. */
  removed?: true;
};

export interface InfluenceStep {
  /** 'track' or a sector you control. */
  from: 'track' | { q: number; r: number };
  /** 'track' or an uncontrolled sector connected to one of yours. */
  to: 'track' | { q: number; r: number };
}

export type Move =
  | { type: 'join'; name: string }
  | { type: 'chooseSpecies'; species: LobbySpeciesId }
  | { type: 'setDiplomacy'; on: boolean }
  | { type: 'addBot' }
  /** The old name for kicking a bot, still sent by pages opened before `kick` existed. */
  | { type: 'removeBot'; playerId: string }
  /** Host, in the lobby: remove a player or bot. A person can't rejoin until `unkick`. */
  | { type: 'kick'; playerId: string }
  | { type: 'unkick'; playerId: string }
  /** Give up your seat in the lobby. */
  | { type: 'leave' }
  | { type: 'setAutopilot'; on: boolean }
  | { type: 'setOrders'; orders: CombatOrders }
  | { type: 'proposeDiplomacy'; to: string; cube: Resource }
  | { type: 'answerDiplomacy'; from: string; accept: boolean; cube?: Resource }
  | { type: 'start' }
  | { type: 'explore'; q: number; r: number }
  | { type: 'placeSector'; rotation: number; takeControl: boolean }
  | { type: 'discardSector' }
  /** Look at the other sector turned over instead. */
  | { type: 'swapSector' }
  /** Stop exploring with activations left. */
  | { type: 'endExplore' }
  | { type: 'claimRelic'; resource: Resource }
  | { type: 'influence'; steps: InfluenceStep[] }
  | { type: 'colonize'; q: number; r: number; planet: number; cube: Resource }
  | { type: 'trade'; from: Resource; to: Resource; amount: number }
  | { type: 'abandonSector'; q: number; r: number }
  | { type: 'research'; tech: string; /** A second tech, for species that research two at once. */ also?: string; /** Where to put rare techs; missing: the longest track with room. */ tracks?: Record<string, 'military' | 'grid' | 'nano'> }
  | { type: 'upgrade'; changes: { ship: ShipType; slot: number; part: string | null }[] }
  | { type: 'build'; builds: { ship: ShipType | StructureKind; q: number; r: number }[] }
  | { type: 'resolveDiscovery'; index: number; keep: boolean }
  | { type: 'move'; moves: { shipId: string; path: { q: number; r: number }[] }[] }
  /** Your ship type's turn in a battle: fire everything it has. */
  | { type: 'battleAttack'; q: number; r: number }
  /** Or start pulling that type out to a sector of yours. */
  | { type: 'battleRetreat'; q: number; r: number; to: Hex }
  /** A target for every die you rolled; null for a die that can't hit anything. */
  | { type: 'battleAssign'; q: number; r: number; targets: (string | null)[] }
  /** Leave the rest of one battle to your orders. */
  | { type: 'battleAuto'; q: number; r: number }
  | { type: 'bombard'; q: number; r: number; planets: number[] }
  | { type: 'claimSector'; q: number; r: number; take: boolean }
  | { type: 'pass'; reactions?: boolean }
  /** A passed player's reaction turn: do nothing now (and, with `rest`, for the rest of the round). */
  | { type: 'skipReaction'; rest?: boolean };

export type MoveResult = { ok: true; state: GameState } | { ok: false; error: string };
