import type { Blueprint, ShipType } from './ships.js';
import type { Resources } from './types.js';

export const SPECIES_IDS = ['terran', 'vael', 'hydrel', 'sylvan', 'draco', 'mechanon', 'kharr'] as const;
/** A species that can be picked in the lobby. */
export type LobbySpeciesId = (typeof SPECIES_IDS)[number];
export type ClassicSpeciesId = `classic-${LobbySpeciesId}`;
export type SpeciesId = LobbySpeciesId | ClassicSpeciesId;

export interface Activations {
  explore: number;
  influence: number;
  research: number;
  upgrade: number;
  build: number;
  move: number;
}

/** What a species changes about one ship class. */
export interface HullChange {
  slots?: number;
  initiative?: number;
  energy?: number;
  computer?: number;
  /** The starting design, when it isn't the standard one. */
  blueprint?: Blueprint;
}

export interface SpeciesDef {
  id: SpeciesId;
  /** Which set of numbers the game was started with. */
  edition: 1 | 2;
  name: string;
  /** One line on how they play. */
  tagline: string;
  /** What is different, for players. */
  traits: string[];
  /** Influence discs; fewer discs means higher upkeep and running out of actions sooner. */
  discs: number;
  colonyShips: number;
  /** Give this many of one resource for 1 of another. */
  tradeRate: number;
  storage: Resources;
  /** Techs owned from the start (they count on the tech tracks). */
  startTechs: string[];
  /** Ships waiting in the home sector at the start. */
  startShips: ShipType[];
  activations: Activations;
  /** Materials off the cost of every ship. */
  shipDiscount: number;
  /** Spaces for reputation tiles; ambassadors can use them too. */
  reputationSlots: number;
  /** Extra reputation tiles drawn after every battle fought. */
  reputationBonus: number;
  /** Settle advanced planets without the matching tech. */
  advancedWithoutTech: boolean;
  /** Ancients don't fight you, pin you or keep you out. */
  ancientAllies: boolean;
  /** The home sector's tile. */
  homeTile: string;
  /** Spaces only an ambassador can use. */
  ambassadorSlots: number;
  /** Reputation tiles drawn at the start. */
  startReputation: number;
  /** An advanced planet at home that starts settled. */
  startAdvanced: 'money' | 'science' | 'materials' | null;
  /** Sectors turned over per Explore activation, to pick one. */
  exploreChoices: number;
  /** VP at the end for every sector controlled. */
  vpPerSector: number;
  /** VP at the end for every Ancient still on the map. */
  vpPerAncient: number;
  /** Enemy ships left alone in your sector wipe out its population without rolling. */
  fragile: boolean;
  /** Own prices for structures. */
  structureCosts: { orbital: number; monolith: number };
  hulls: Partial<Record<ShipType, HullChange>>;
}

/** No special rules. */
export const PLAIN = {
  ambassadorSlots: 0,
  startReputation: 0,
  startAdvanced: null,
  exploreChoices: 1,
  vpPerSector: 0,
  vpPerAncient: 0,
  fragile: false,
  structureCosts: { orbital: 4, monolith: 10 },
  hulls: {},
};
