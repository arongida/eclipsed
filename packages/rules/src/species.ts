/**
 * Species: each player leads one, with its own starting position and a couple of rule
 * changes. In the spirit of Eclipse's alien species, but our own names and numbers.
 * Everything a species changes is a field here, so the rules read it in one place.
 */
import type { ShipType } from './ships.js';
import type { Resources } from './types.js';

export const SPECIES_IDS = ['terran', 'vael', 'hydrel', 'sylvan', 'draco', 'mechanon', 'kharr'] as const;
export type SpeciesId = (typeof SPECIES_IDS)[number];

export interface Activations {
  influence: number;
  research: number;
  upgrade: number;
  build: number;
  move: number;
}

export interface SpeciesDef {
  id: SpeciesId;
  name: string;
  /** One line on how they play. */
  tagline: string;
  /** What is different, for players. */
  traits: string[];
  /** Influence discs; fewer discs means running out of actions sooner. */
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
  reputationSlots: number;
  /** Extra reputation tiles drawn after every battle fought. */
  reputationBonus: number;
  /** Settle advanced planets without the matching tech. */
  advancedWithoutTech: boolean;
  /** Ancients don't fight you, pin you or keep you out. */
  ancientAllies: boolean;
}

const BASE: Omit<SpeciesDef, 'id' | 'name' | 'tagline' | 'traits'> = {
  discs: 13,
  colonyShips: 3,
  tradeRate: 3,
  storage: { money: 2, science: 3, materials: 3 },
  startTechs: [],
  startShips: [],
  activations: { influence: 2, research: 1, upgrade: 2, build: 2, move: 3 },
  shipDiscount: 0,
  reputationSlots: 4,
  reputationBonus: 0,
  advancedWithoutTech: false,
  ancientAllies: false,
};

const S = (d: Pick<SpeciesDef, 'id' | 'name' | 'tagline' | 'traits'> & Partial<SpeciesDef>): SpeciesDef => ({
  ...BASE,
  ...d,
  activations: { ...BASE.activations, ...d.activations },
});

export const SPECIES: Record<SpeciesId, SpeciesDef> = {
  terran: S({
    id: 'terran',
    name: 'Terran Union',
    tagline: 'Steady and flexible: no tricks, no weaknesses.',
    traits: ['The standard rules: a good first pick.'],
  }),
  vael: S({
    id: 'vael',
    name: 'Vael Concord',
    tagline: 'Rich merchants who buy what they need.',
    traits: ['Trade 2:1 instead of 3:1.', 'Start with 14 money.', 'Only 11 influence discs.'],
    tradeRate: 2,
    storage: { money: 14, science: 3, materials: 3 },
    discs: 11,
  }),
  hydrel: S({
    id: 'hydrel',
    name: 'Hydrel Archive',
    tagline: 'Scholars racing up the tech tracks.',
    traits: ['Research takes up to 2 techs per action.', 'Start with 8 science and Advanced Labs.', 'Start with 1 material.'],
    activations: { influence: 2, research: 2, upgrade: 2, build: 2, move: 3 },
    storage: { money: 2, science: 8, materials: 1 },
    startTechs: ['advanced-labs'],
  }),
  sylvan: S({
    id: 'sylvan',
    name: 'Sylvan Bloom',
    tagline: 'Growers who fill every world they touch.',
    traits: ['4 colony ships.', 'Settle advanced planets without the tech.', 'Trade 4:1.'],
    colonyShips: 4,
    advancedWithoutTech: true,
    tradeRate: 4,
  }),
  draco: S({
    id: 'draco',
    name: 'Draco Remnant',
    tagline: 'Heirs of the Ancients, welcome where others must fight.',
    traits: ['Ancients are your allies: they never fight you, pin you or keep you out, so you can take their sectors and discoveries.', 'Only 3 reputation slots.'],
    ancientAllies: true,
    reputationSlots: 3,
  }),
  mechanon: S({
    id: 'mechanon',
    name: 'Mechanon Forge',
    tagline: 'Machine shipwrights with fleets on demand.',
    traits: ['Upgrade places 3 parts and Build makes 3 things.', 'Ships cost 1 material less.', 'Start with no money.'],
    activations: { influence: 2, research: 1, upgrade: 3, build: 3, move: 3 },
    shipDiscount: 1,
    storage: { money: 0, science: 3, materials: 3 },
  }),
  kharr: S({
    id: 'kharr',
    name: 'Kharr Dominion',
    tagline: 'A warrior caste that lives for glory.',
    traits: ['Start with a Cruiser too, and Deflector researched.', 'Draw 1 extra reputation tile after every battle.', 'Start with no science.'],
    startShips: ['cruiser'],
    startTechs: ['deflector'],
    reputationBonus: 1,
    storage: { money: 2, science: 0, materials: 3 },
  }),
};

export function speciesOf(p: { species?: SpeciesId } | undefined): SpeciesDef {
  return SPECIES[p?.species ?? 'terran'] ?? SPECIES.terran;
}

export function isSpecies(x: unknown): x is SpeciesId {
  return typeof x === 'string' && (SPECIES_IDS as readonly string[]).includes(x);
}
